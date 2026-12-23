# Phase 9 — Risk, expected values, invoicing, settings

Build Spec 1 §6.6 (invoicing at dispatch), §8.8 (order settings, every group), §10 (risk scoring, expected values, invoicing rules, COD, cancellation timeouts), §9 (`risk_evaluations`, `invoices`, `invoice_lines`, `box_presets`, line `expected_*` columns, order `invoice_id`), §11 (`GET /orders/{id}/risk`, invoice endpoints, `/settings`), §5.1 / §5.2 (risk, expected margin and invoice columns on the list; expected values block and Invoices tab on the record).

ClickPost parity reference: ClickPost's **COD verification / order confirmation** flow and **RTO risk score**. Every COD order is scored. Low risk ships, medium risk gets a WhatsApp "Confirm / Cancel" prompt with auto-action on timeout, and high risk goes to a call desk. Reasons are shown on the order, and the scoring features are stored for the later model. Invoicing, expected values and the full settings screen are not ClickPost modules. They come from the spec (Unicommerce side) and close out the Spec 1 rules that P1–P8 left as defaults.

Started 23 Dec 2026. Branch `gaurav-p9-backend` (from `gaurav-feat`); web work on a separate branch / PR, as for P7 and P8.

## Decisions

### Settings (§8.8)

- Every §8.8 group becomes editable through the existing `PATCH /v1/settings/:section`: `confirmationAndRisk`, `holds`, `cancellation`, `invoicing`, `packaging`, `notifications` join the six sections already editable (`allocation`, `sla`, `ndr`, `returns`, `refunds`, `rto`). Stored per organisation in `order_settings`, merged over the defaults (same service as today). Each section keeps a typed interface and a validating DTO.
- **Confirmation and risk**: auto-confirm prepaid; auto-confirm COD below amount; COD limit per order and per pincode class; the eight risk rules from §10, each with on/off, threshold and weight; band thresholds (medium ≥ 40, high ≥ 70); medium-band timeout (hours) and action (`confirm` | `cancel`); high-band auto-cancel after M hours (null = never).
- **Holds**: hold reasons catalogue (code, label, auto-release rule); auto-hold switches (stock short, invalid address, payment pending, fraud flag = high risk band).
- **Cancellation**: customer self-cancel window; reasons catalogue; auto-cancel unconfirmed COD after N hours (default off).
- **Invoicing**: invoice at `dispatch` (default) or `confirmation` (prepaid only, per spec); one series per entity + GSTIN; B2C high-value inter-state threshold (₹50,000); e-invoice and e-way bill thresholds are read-only here (owned by Books, shown as "set in Accounting"); declared value rule for labels (`invoice_total` | `taxable`).
- **Packaging**: box presets move to their own table `box_presets` (name, L × W × H mm, tare g, cost paise, is_default), with a CRUD API. They are used for volumetric estimates and expected packaging cost.
- **Notifications**: per event × channel (WhatsApp, email, SMS) on/off. Templates stay in notification-service.
- Defaults stay conservative: risk scoring is on, but nothing auto-cancels unless the brand switches it on.

### Risk scoring (§10, ClickPost COD verification)

- A pure function `scoreRisk(features, rules)` in `@oms/oms-domain/risk`, fully unit-tested. Score 0–100 = sum of the weights of the rules that fire, capped at 100. Rules (default weight): COD and order value above X (20); pincode RTO rate above 25% (20); new customer (no delivered order) with COD (15); address quality below 0.6 (15); phone invalid or blocklisted (25); repeat RTO customer, 2 or more RTOs in 90 days (25); duplicate order within 24 h, same phone and same SKUs (15); billing and shipping state differ on a high-value order (10).
- **Address quality** moves to `@oms/oms-domain` as `addressQuality()` returning 0–1, following the spec's own checks: missing house number, landmark only, pincode not matching city/state in the pincode master, line shorter than 15 characters. The customers screen keeps using it (×100 for display).
- **Pincode RTO rate**: own history first (shipments to the pincode in the last 180 days, at least 20). Otherwise a platform default by pincode class (metro 8%, tier-2 15%, rest 22%; settings may override). The class comes from the pincode master (`tier` column added if missing).
- **When it runs**: at order creation (after the customer link), and again on an address, line or payment-mode edit, while the order is `received` or `pending_confirmation`. Every evaluation writes one `risk_evaluations` row (score, band, features jsonb, rules_fired jsonb, rule_version, outcome). The order keeps `risk_score`, `risk_band`, `risk_reasons`.
- **Outcome by band** (prepaid skips the COD-only rules, so it mostly lands low):
  - low → auto-confirm when the payment rule allows it (prepaid always if `autoConfirmPrepaid`; COD below `autoConfirmCodBelowPaise`). Otherwise the order stays `received` for the desk.
  - medium → `pending_confirmation`, `confirmation_status = 'awaiting_customer'`. A WhatsApp confirm prompt with Confirm / Cancel buttons is queued to notification-service (logged until a BSP is connected, as in P6). The reply endpoint `POST /v1/orders/:id/confirmation-reply` reuses the P6 inbound-reply pattern. On timeout, the job applies `confirmationTimeoutAction`.
  - high → `pending_confirmation`, `confirmation_status = 'desk_call'`, and onto the "Verify by call" desk queue. Auto-cancel after M hours only if set. When the fraud-flag auto-hold is on, the order is held with reason `risk_high` instead.
- **COD limits**: an order above `codLimitPerOrderPaise`, or above the pincode-class limit, is held with reason `cod_limit`. The order is not refused, so the desk can convert it to prepaid or release it.
- Timeouts run in the existing 5-minute SLA job tick (no new scheduler).

### Expected values (§10 table, §9 line columns)

- `pricing/` area. A pure `computeExpectedValues()` in `@oms/oms-domain/pricing` computes every line's expected platform fee, gateway fee, shipping, packaging, return cost, tax and COGS, plus margin. The order total is the sum of its lines. Each line stores the values with `expected_rule_version`.
- Inputs available now: shipping from the rate card of the allocated courier, or the cheapest serviceable courier before allocation, at the chargeable weight max(SKU weights, volumetric of the default box preset), plus COD fee and fuel surcharge (the P2 rate calculator). Packaging from the box preset cost. COGS from the SKU master default cost. Tax from the GST split below.
- Stand-ins until their owners exist (all stored so Recon can compare later):
  - Platform fee: website orders 0. Marketplace orders use a local `channel_fee_rules` stand-in (commission % by category, fixed fee by price band, GST 18%). This is the shape of Recon's `FeeRulesQuery`, so the switch is wiring only.
  - Gateway fee: MDR by method from settings (UPI 0, cards 2%, wallets 2%, net banking 1.8%, plus 18% GST); COD 0.
  - Return cost: return probability per channel (setting, default 5%; replaced by history once 100+ delivered orders exist) × (reverse shipping from the rate card + handling setting).
- Computed when the order is received, and recomputed on line, address or allocation changes. Shown on the record to the roles allowed to see margin. Role guards arrive with auth in P10; until then everyone can see them.

### Invoicing (§6.6, §10)

- `invoicing/` area. Tables: `invoice_series` (entity / GSTIN, prefix, financial year, next_no; gapless through `SELECT … FOR UPDATE` inside the issuing transaction), `invoices` and `invoice_lines` with the §9 columns.
- **GST split** is a pure function in `@oms/oms-domain/tax`: place of supply = shipping state; intra-state (CGST + SGST) when it equals the GSTIN state, else IGST; rounding to the nearest rupee at invoice level into `round_off_paise`. Per spec it is `TaxService.computeGst`, which Books owns (`POST /books/gst/compute` exists). Calling Books is roadmap step 3 (interlinking), so this phase computes locally with the same rules. The local result is checked against the channel's tax: a difference above ₹1 per line flags the order (`tax_mismatch`) and nothing is silently overwritten.
- **Entity / GSTIN**: until Books entities are wired, `invoicing` settings hold the brand's GSTIN per pickup location (state code is taken from the GSTIN's first two digits). An order without a GSTIN for its ship-from location cannot be invoiced; it gets the exception `no_gstin` and dispatch is not blocked.
- **When**: at shipment creation (label) by default; at confirmation for prepaid orders when set. The label already prints `invoiceNo` / `invoiceDate` (P3 placeholder), and it now gets the real number.
- **PDF**: 4×6 is not used. A4 PDF with pdfkit (already a dependency, used for labels): entity, GSTIN, logo, buyer, place of supply, HSN lines with tax split, totals and round-off, signature line, terms. It prints merged with the label (`/shipments/:id/print?docs=label,invoice`). Issued invoices are immutable: the PDF is rendered once, and the bytes are stored.
- **B2B / e-invoice / e-way bill**: B2B when the buyer GSTIN is present. IRN and e-way bill come from Books' GSP connection, which does not exist yet. Invoices therefore carry `einvoice_status = 'not_applicable' | 'pending'`, with `eway_bill_no` null and an exception when the threshold is crossed. Wiring is step 3.
- **Cancellation after invoicing**: the invoice goes to `cancelled` only by a credit note from Books (`books.credit_note.posted`, consumer from P7). OMS publishes `oms.invoice.issued` and keeps publishing `oms.order.cancelled` / `oms.return.received`.
- Events: `oms.invoice.issued`, `oms.invoice.cancelled`.

### API (§11)

- `GET /v1/orders/:id/risk` (latest evaluation plus history), `POST /v1/orders/:id/risk/evaluate`, `POST /v1/orders/:id/confirmation-reply`.
- `GET /v1/orders/:id/expected-values`.
- `GET /v1/invoices` (list, filters), `GET /v1/invoices/:id`, `GET /v1/invoices/:id/pdf`, `POST /v1/orders/:id/invoice` (issue now, idempotent), `GET /v1/invoice-series`, `POST /v1/invoice-series`.
- `GET/POST/PATCH/DELETE /v1/box-presets`.
- `GET /v1/settings`, `PATCH /v1/settings/:section` (all twelve sections).

## Not in this phase

- Calling Books for GST, IRN or e-way bill, and Recon for fee rules (roadmap step 3, interlinking). Local stand-ins use the same contract.
- ML risk model (spec Phase 4). Features are stored for it.
- Role-based visibility of margin (P10 with auth).
- Real WhatsApp BSP (pending from the client).

## Tasks

See `TRACKER.md` → "Phase 9 tasks".
