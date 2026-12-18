# Phase 7 — Returns, RTO, refunds, customers

Build Spec 1 §7.2 (returns workbench + record), §7.3 (RTO), §7.4 (refunds), §7.5 (customers), §4 (return status machine, line `qty_returned`), §9 (`returns`, `return_items`, `refunds`), §10 (returns and refunds rules; prepaid cancellation creates a refund), §11 (`/returns*`, `/returns/policy-check`, `/refunds*`, `/customers*`), §12 (`oms.return.*`, `oms.refund.*`, `oms.customer.*`; consumed `wms.return.received`, `wms.return.graded`, `wms.rto.received`, `books.credit_note.posted`), §14 (`oms.returns.*`, `oms.refunds.*` with amount limit, customer reveal audited), §7.6 (dashboard "returns pending approval / pending receipt, refunds pending").

ClickPost parity reference: returns portal with reason + photos, policy-driven auto-approval, reverse pickup booked through the same courier integrations (reverse allocation), reverse tracking, QC at the warehouse, refund trigger after QC, RTO tracker with expected arrival and "lost in RTO" escalation.

Started 18 Dec 2026. Branch `gaurav-feat`.

## Decisions taken for this phase

- **Reverse pickups are shipments.** `shipments` gains `direction` (`forward` | `reverse`, default `forward`) and `return_id`. A reverse shipment uses the same shipment machine, label, pickup and tracking code; `delivered` on a reverse shipment means "delivered back to our warehouse". Reverse shipments **never sync the order status** (`syncOrderFromShipment` is skipped for `direction = 'reverse'`), are excluded from the forward shipment list, SLA, NDR and the control-tower counts by default, and drive the return machine instead: `picked_up` → return `pick_up`, `in_transit` → return `in_transit`, `delivered` → return `receive` (until WMS sends `wms.return.received`).
- **Reverse allocation.** Courier for the reverse pickup comes from the existing engine in reverse mode: only accounts whose provider services include `reverse` and that serve both pincodes (customer → return location); quotes use the rate card's reverse charge. No rule changes; the engine's ranking is reused. The desk can override the courier.
- **WMS stand-ins.** WMS does not publish `wms.return.*` / `wms.rto.received` yet (Satyam's module). Until it does, OMS exposes the same steps as endpoints the desk can use: `POST /returns/{id}/mark-received`, `POST /returns/{id}/grade` (per item: `restock` | `refurbish` | `scrap`, notes, photo ids) and `POST /rto/{id}/receive` (disposition `restock` | `scrap` | `missing`). The handlers are the ones the event consumers will call later, so switching to WMS events is wiring only.
- **QC result.** All items `restock` or `refurbish` → `qc_passed`; any `scrap` → `qc_failed`. Grade per item stored on `return_items` (`qc_grade`, `disposition`).
- **Policy check is a pure function** in `@oms/oms-domain` (`returns/policy.ts`), fully unit tested: window from the line's delivery date (`returns.returnWindowDays`, per-channel override `returns.windowByChannel`), SKU not in `returns.nonReturnableSkus`, reason in `returns.allowedReasons`, qty ≤ delivered − already returned/in return. Refund proposal per §10: line value paid (unit price × qty − pro-rated line discount − pro-rated order discount by line value, tax included) − reverse shipping deduction (`returns.reverseShippingDeductionPaise`, once per return, only when the reason is customer-side: `size`, `changed_mind`) − restocking fee (`returns.restockingFeePercent`), floored at 0, never above what was paid for those lines. Marketplace returns skip the decision: amounts come from the platform and are recorded as given.
- **Return reasons** (§7.2): `size`, `damaged`, `wrong_item`, `not_as_described`, `changed_mind`, `quality`, plus `other`.
- **Approval.** `returns.autoApprove` (existing setting) approves a customer/desk return at creation when the policy check passes and the proposal is within `returns.autoApproveMaxPaise`. Otherwise it waits in "Requested". Approve may change the refund proposal (full / partial / deduct reverse shipping); the chosen amount is stored on the return (`refund_proposal_paise`) and carried to the refund.
- **Marketplace returns** enter at `approved` with the platform's return id and reverse AWB (`source = 'marketplace'`, no pickup booking by us). Brand actions: receive, grade, raise claim. Channel sync arrives in P10; this phase accepts them through `POST /returns` with `source = 'marketplace'`.
- **Refunds are their own records** with their own machine: `pending_approval` → `approved` → `processing` → `completed` | `failed` (`failed` → `retry` → `processing`), plus `rejected` from `pending_approval`. Return status follows: refund created → return `refund_pending`; refund completed → return `refunded`, then `close`.
- **When a refund is created.** (1) A return reaches `qc_passed` (or `received` when the brand skips QC, `returns.requireQc = false`): refund created for the approved proposal. `qc_failed` creates no refund automatically; the desk can still issue a partial one. (2) A prepaid order is cancelled after payment (§10): full refund of `paid_paise`. COD orders: none. (3) Manual: "Issue refund" on the order record (desk, goodwill or partial). `returns.refundOnPickup` (default off) creates the refund at `picked_up` for customers tagged `trusted`.
- **Refund source / method.** Website prepaid → `gateway` (refund to source); COD → `bank_transfer` (needs the customer's bank details on the refund) or `store_credit`; marketplace → `marketplace` (recorded only, completed when the platform reports it — manual "Mark completed" until P10). Default from `returns.refundMethodDefault`.
- **Approval chain by amount** (no auth/roles yet, P10): `refunds.autoApproveUpToPaise` approve on creation; above that one approval; above `refunds.secondApprovalAbovePaise` two approvals by different users. Approvals stored as rows (`refund_approvals`) so the role check can be added later without a migration. Bulk approve only for refunds needing one approval.
- **Execution.** `gateway`: new `PaymentGatewayAdapter.initiateRefund` registry with a `sandbox` adapter (completes at once with a fake gateway refund id) — no real gateway exists in the platform yet (Razorpay/Cashfree is a client decision). `bank_transfer`: goes to `processing` and appears in `GET /refunds/bank-transfer-export` (CSV for the payment run in Books); "Mark paid" with UTR completes it. `store_credit`: credits the customer's balance (`customer_credit_entries`, ledger) and completes at once. `marketplace`: recorded; manual completion.
- **Credit notes.** OMS does not raise credit notes; it publishes `oms.return.received` / `oms.refund.completed` and stores `books_credit_note_id` when `books.credit_note.posted` arrives (consumer endpoint ready, Books wiring in roadmap step 3).
- **RTO cases.** One `rto_cases` row per shipment when it enters `rto_initiated` (from tracking, NDR or the desk). Expected arrival = initiated date + the courier's RTO TAT (`couriers.rtoTatDays` per provider, default the forward TAT for the lane, else 7 days). `rto_delivered` sets `delivered_at`; receipt (WMS stand-in) sets `received_at` and disposition. Order stays as today: the order moves to `rto` on `rto_delivered` (WMS receipt is not wired yet; switching to receipt is a one-line change in `ORDER_STEPS` once WMS sends `wms.rto.received`). Daily job: not received by expected arrival + `rto.claimAfterDays` (7) → claim draft (`claim_status = 'draft'`, event `oms.claim.drafted` with reason `lost_in_rto` for Recon). Customer `rto_count` + 1 on `rto_delivered`.
- **Customers v2.** Add blocklist (`blocked`, `block_scope` `cod` | `all`, `block_reason`, `blocked_at`, `blocked_by`), consent (`whatsapp_consent`, `email_consent`, `consent_updated_at`), `returns_count`, `credit_balance_paise`, notes and tags editing, phone/email reveal (audited event, unmasked value returned once), addresses from the customer's orders with the address quality score and serviceability, orders / returns / RTO tabs, merge with maker-checker (`customer_merge_requests`: one user proposes, a different user approves; identities, orders' `customer_id`, counters and credit move to the surviving customer). Marketplace customers: record shows masked platform data only; reveal and outbound messages disabled. Order creation and confirmation check the blocklist: `all` → order goes `on_hold` with reason `customer_blocklisted`; `cod` → COD orders held the same way.
- **Events** (outbox, §12): `oms.return.requested|approved|rejected|pickup_scheduled|picked_up|received|graded|closed`, `oms.refund.requested|approved|rejected|completed|failed`, `oms.rto.initiated|delivered|received`, `oms.claim.drafted`, `oms.customer.created|updated|blocked|merged`.
- **Settings.** `returns` becomes editable (window, per-channel window, auto-approve + max, allowed reasons, non-returnable SKUs, reverse shipping deduction, restocking %, require QC, refund on pickup, default refund method, return location). New editable `refunds` section (auto-approve up to, second approval above) and `rto` section (claim after days, RTO TAT per courier provider).
- Not in this phase: customer self-serve return page on the public tracking page (P10 with the tracking page v2; the API is ready for it), exchanges (spec: modelled as return + new order, Phase 2), real payment gateway adapter (needs the client's gateway), Books/WMS/Recon event wiring (roadmap step 3), permission guards (P10 with auth), photo upload storage (photo ids accepted; file service comes with WMS photos).

## Tables (migration `1765430000000-ReturnsRtoRefundsCustomers`)

- `shipments` + `direction varchar(8) default 'forward'`, `return_id uuid null`; index (organisation_id, direction, status).
- `returns` — id, organisation_id, return_no varchar(32) (unique per org, `RET-` + 6 digits), order_id, channel varchar(32), channel_return_id null, source (`customer` | `marketplace` | `desk`), status varchar(20) (return machine), reason_code varchar(24), customer_comment text, photos uuid[], policy_result jsonb, refund_proposal_paise bigint, refund_method varchar(16), approved_by, approved_at, rejected_reason, reverse_shipment_id null, reverse_awb null, reverse_courier null (marketplace), pickup_address jsonb, return_location_id null, received_location_id null, received_at, qc_result varchar(10) null (`passed` | `failed`), qc_notes, refund_id null, claim_status null, books_credit_note_id null, closed_at, version, created_by, created_at, updated_at. Indexes: (organisation_id, status, created_at desc), (order_id), unique (organisation_id, channel, channel_return_id) where channel_return_id is not null.
- `return_items` — id, organisation_id, return_id, order_line_id, sku varchar(64), qty, reason_code, unit_refund_paise bigint, qc_grade varchar(10) null (`restock` | `refurbish` | `scrap`), disposition null, qc_photos uuid[].
- `return_events` — id, organisation_id, return_id, kind, summary, data jsonb, at, by. Record timeline.
- `refunds` — id, organisation_id, refund_no (`RFD-` + 6 digits), order_id, return_id null, source (`gateway` | `marketplace` | `bank_transfer` | `store_credit`), amount_paise bigint, reason varchar(32) (`return` | `cancellation` | `goodwill` | `partial` | `other`), note, requested_by, approvals_required int, status varchar(20), gateway varchar(32) null, gateway_refund_id null, bank_details jsonb null (masked in API), utr null, executed_at, failure_reason, attempts int, books_credit_note_id null, recon_settlement_ref null, customer_id null, version, created_at, updated_at. Indexes: (organisation_id, status, created_at desc), (order_id), (return_id).
- `refund_approvals` — id, organisation_id, refund_id, decision (`approved` | `rejected`), by, note, at. Unique (refund_id, by).
- `refund_events` — timeline like `return_events`.
- `rto_cases` — id, organisation_id, shipment_id unique, order_id, awb, courier_account_id, reason varchar(40) (NDR reason code, or `desk`, `cancelled_after_ship`), initiated_at, expected_arrival_date date, delivered_at, received_at, received_location_id, disposition null (`restock` | `scrap` | `missing`), disposition_notes, claim_status null (`draft` | `raised` | `settled` | `rejected`), claim_raised_at, expected_rto_paise bigint, version, created_at, updated_at. Index (organisation_id, received_at nulls first, initiated_at desc).
- `customers` + `blocked bool`, `block_scope varchar(8) null`, `block_reason`, `blocked_at`, `blocked_by`, `whatsapp_consent bool null`, `email_consent bool null`, `consent_updated_at`, `returns_count int default 0`, `credit_balance_paise bigint default 0`, `notes text`, `merged_into_id uuid null`.
- `customer_credit_entries` — id, organisation_id, customer_id, amount_paise (+ credit / − debit), kind (`refund` | `adjustment` | `used`), refund_id null, order_id null, note, at, by. Balance = sum, kept on `customers.credit_balance_paise` in the same transaction.
- `customer_merge_requests` — id, organisation_id, survivor_id, merged_id, reason, status (`pending` | `approved` | `rejected`), requested_by, decided_by, decided_at, created_at. Approver ≠ requester.
- `customer_events` — reveal (audited), block, unblock, note, tag, merge, consent.

## API (all under `/v1`, header `x-organisation-id`, money in paise)

Returns

- `GET /returns` — tabs = statuses + `all`, with counts; filters `channel`, `reason`, `status`, `courier`, `location`, `from`/`to`, `refundMethod`, `q` (return no, order no, AWB); cursor pagination. Row: return no, order no, channel, customer (masked), items/qty, reason, requested at, approval status, reverse AWB + courier, tracking status, received at, QC result, refund status + amount, age hours.
- `GET /returns/policy-check?orderId=&lines=<lineId>:<qty>,…&reason=` — eligibility per line and the refund proposal (breakdown: paid, discount share, reverse shipping deduction, restocking, proposal).
- `POST /returns` — `{ orderId, source, reasonCode, comment?, photos?, items: [{ orderLineId, qty, reasonCode? }], pickupAddress?, channelReturnId?, reverseAwb?, reverseCourier?, amountPaise? (marketplace) }`. 422 with per-line reasons when the policy fails (desk may pass `overridePolicy: true` with a note).
- `GET /returns/{id}` — record: items with photos, reason + comment, policy result, proposal breakdown, reverse shipment summary + tracking, receipt, QC per item, refund, timeline, available actions.
- `POST /returns/{id}/approve` `{ refundProposalPaise?, refundMethod?, note? }` · `/reject` `{ reason }` · `/schedule-pickup` `{ courierAccountId?, pickupDate? }` (creates the reverse shipment, books it through the courier adapter, AWB) · `/cancel-pickup` · `/mark-received` `{ locationId? }` · `/grade` `{ items: [{ itemId, grade, notes?, photos? }] }` · `/raise-claim` `{ note }` · `/close` · `/note`.
- `GET /orders/{id}/returns` — order record Returns tab.

RTO

- `GET /rto` — tabs `in_transit`, `delivered_not_received`, `received`, `overdue`, `claims`, `all`; filters courier, location, reason, date. Row: AWB, order no, courier, RTO reason, initiated at, expected arrival, delivered at, received at, disposition, claim status, age.
- `GET /rto/{id}` · `POST /rto/{id}/receive` `{ disposition, notes?, locationId? }` · `POST /rto/{id}/raise-claim` · `GET /rto/summary` (counts, RTO %, by reason, by courier, freight expected).

Refunds

- `GET /refunds` — tabs Pending approval, Approved, Processing, Completed, Failed (+ Rejected, All); filters source, reason, amount range, date. `GET /refunds/{id}`.
- `POST /refunds` `{ orderId, returnId?, source, amountPaise, reason, note?, bankDetails? }` — amount ≤ paid − already refunded (422 otherwise).
- `POST /refunds/{id}/approve` `{ note? }` · `/reject` `{ reason }` · `/execute` · `/retry` · `/mark-completed` `{ utr? | reference? }` · `POST /refunds/bulk/approve` `{ ids }`.
- `GET /refunds/bank-transfer-export` — CSV of processing bank transfers.

Customers

- `GET /customers` — columns per §7.5 (adds returns, RTO count, consent, blocklisted, credit balance); filters channel, city, state, orders min/max, last order from/to, RTO min, tag, blocklisted.
- `GET /customers/{id}` · `PATCH /customers/{id}` (name, tags, notes, consent; `If-Match`) · `POST /customers/{id}/block` `{ scope, reason }` · `/unblock` · `/reveal` `{ field: 'phone' | 'email', reason }` (audited) · `GET /customers/{id}/orders|returns|addresses|credit`.
- `POST /customers/{id}/merge-requests` `{ mergeId, reason }` · `GET /customers/merge-requests?status=` · `POST /customers/merge-requests/{id}/approve|reject`.
- `POST /customers/{id}/credit-adjustments` `{ amountPaise, note }`.

Settings: `PATCH /settings/returns`, `/settings/refunds`, `/settings/rto` (`If-Match`, like `ndr`).

## Hooks

- Tracking → shipment `rto_initiated` opens the RTO case (also NDR → RTO and desk RTO, all through `transitionShipment`); `rto_delivered` stamps it and bumps the customer's `rto_count`.
- Reverse shipment transitions → return machine (see Decisions); reverse shipments skip order sync, NDR and SLA.
- Order cancel (prepaid, paid > 0) → refund `cancellation` for `paid_paise − refunded`.
- Order create/confirm → blocklist hold.
- Return `received` → order lines `qty_returned` + qty; when every delivered unit is returned the order goes `returned` (order machine), partial keeps `delivered` (§4); customer `returns_count` + 1 at creation.

## Web (`platform-web`)

Returns list (tabs + filters + bulk approve), return record (items, policy, proposal, pickup booking with courier options, reverse tracking, receive + grade, refund, timeline), Create return (from the order record: pick lines + qty, live policy check and proposal), RTO list + record (receive with disposition, claim), Refunds queue (tabs, bulk approve) + record (approvals, execute, mark paid, retry), Customers list v2 + customer record (identity + consent, addresses, orders, returns, RTO, notes, tags, blocklist, merge requests, credit ledger, reveal), settings pages for returns / refunds / RTO, order record "Create return" + "Issue refund" actions and Returns/Refunds tabs, dashboard cards (returns pending approval / receipt, refunds pending).

## Seeds

`seed:returns` (with the service running): returns in every status on delivered demo orders, reverse shipments through the sandbox courier, refunds in every status, RTO cases (in transit, delivered not received, received, overdue → claim), blocklisted and merge-pending customers.

## Acceptance (this phase)

1. Delivered order → create return for 1 of 2 lines (reason `size`) → policy passes, proposal = line paid − reverse shipping deduction → approve → schedule pickup (sandbox courier, reverse AWB) → picked up → delivered to warehouse → return `received`, line `qty_returned` = 1, order stays `delivered` → grade `restock` → `qc_passed` → refund created at the proposal → approved (under limit) → executed via sandbox gateway → return `refunded` → close.
2. Return outside the window → 422 with the line reason; desk override with a note creates it.
3. Refund above the second-approval limit needs two different approvers; the same user approving twice → 409.
4. COD order return → refund `bank_transfer` → in the export CSV → mark paid with UTR → completed.
5. Store credit refund → customer credit balance increases by the amount, ledger entry linked.
6. Prepaid order cancelled before shipping → cancellation refund for `paid_paise` created; COD cancel → none.
7. Shipment → RTO initiated → RTO case with expected arrival → rto_delivered → order `rto`, customer RTO count + 1 → receive with `restock`. A second RTO not received by expected + 7 days → claim draft + `oms.claim.drafted`.
8. Customer blocklisted (`cod`) → new COD order goes `on_hold` with `customer_blocklisted`; prepaid order is not held.
9. Merge request by user A; approval by A → 409; approval by B → identities, orders and counters move to the survivor.
10. Marketplace return enters `approved` with the platform AWB; no pickup booking offered; reveal/messages disabled for the marketplace customer.
11. Tenant leak suite covers every new endpoint.
