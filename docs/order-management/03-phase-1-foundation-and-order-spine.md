# Phase 1 design note — foundation, order spine and all module screens

Task: **P1-01** · Source: Build Spec 1 (`D2C-OS-Spec-1-OMS-Orders-and-Shipping.pdf`, 7 Dec 2026), sections cited as §. Product parity reference: ClickPost (courier side) and Unicommerce (order desk side). Tracker: `TRACKER.md`.

Phase 1 replaces the Sprint 1–2 order model (`01-entities-and-statuses.md`) with the spec's model. Where this note and the older docs differ, this note wins.

## 1. Decisions taken

| Topic                | Decision                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web routes           | Keep `/orders/<section>` (approved in CLAUDE.md, confirmed 9 Dec 2026). The spec's `/oms/<section>` maps 1:1 onto it.                              |
| Tenant column        | Keep `organisation_id` (the spec's `tenant_id`). Scopes (location, channel, entity) arrive with real auth in P10-10.                               |
| Money                | `_paise bigint` on every amount column (§9). API returns paise as integers; the web formats them.                                                  |
| Status logic         | Pure, framework-free library `@oms/oms-domain` (library only, no server, per CLAUDE.md). Spec's `packages/domain/oms/status.ts` lives here.        |
| Events               | Transactional outbox in the OMS database + dispatcher onto Redis/Bull queues per subscribing service (§12). No new tooling.                        |
| Spec 0 (foundation)  | Not received. Phase 1 builds the minimal parts it needs: status-machine helper, list helper, outbox, master-data stubs, settings.                  |
| Unified courier code | Shipment statuses keep the spec's names (§4). Each status also carries a ClickPost-compatible numeric code so aggregator payloads map 1:1 (P4-04). |

## 2. Status machines (§4) — P1-02, P1-03

Three machines, declared once in `@oms/oms-domain`. Every transition is an **action** with allowed `from` states, a `to` state and optional guards. A refused transition returns the reason in words, which the order record shows on the disabled button (§5.2).

### Order (12 states)

`received → pending_confirmation | confirmed → (on_hold ↔ confirmed) → allocated → packed → shipped → delivered | rto → returned | completed`, plus `cancelled`.

| Action         | From                                                                  | To                   | Guard (refusal when it fails)                                         |
| -------------- | --------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------- |
| `evaluate`     | received                                                              | pending_confirmation | risk rules ask for confirmation                                       |
| `auto_confirm` | received                                                              | confirmed            | risk rules pass and auto-confirm is on                                |
| `confirm`      | pending_confirmation, received                                        | confirmed            | —                                                                     |
| `hold`         | confirmed, received, pending_confirmation                             | on_hold              | reason code required                                                  |
| `release`      | on_hold                                                               | confirmed            | —                                                                     |
| `allocate`     | confirmed                                                             | allocated            | a stock reservation exists for every line                             |
| `deallocate`   | allocated                                                             | confirmed            | —                                                                     |
| `packed`       | allocated                                                             | packed               | every open line packed                                                |
| `shipped`      | packed                                                                | shipped              | label, invoice and manifest exist                                     |
| `delivered`    | shipped                                                               | delivered            | proof of delivery recorded                                            |
| `rto`          | shipped                                                               | rto                  | —                                                                     |
| `returned`     | delivered                                                             | returned             | —                                                                     |
| `complete`     | delivered                                                             | completed            | return window closed                                                  |
| `cancel`       | received, pending_confirmation, confirmed, on_hold, allocated, packed | cancelled            | reason code required; from `packed` only once WMS confirms the unpack |

Hold from `received`/`pending_confirmation` is allowed because the system auto-holds on invalid address or fraud flag before confirmation (§8.8 Holds). After `shipped`, cancellation is an RTO request, never a `cancel` (§10).

### Order lines (7 states)

`open, allocated, packed, shipped, delivered, cancelled, returned`, **derived** from the line quantities: effective qty = ordered − cancelled; a line reaches a state only when the whole effective qty has. The order status after allocation is derived from its lines and shipments (`deriveOrderStatus`): two shipments → Delivered only when both are; a partial return keeps the order Delivered.

### Shipment (14 states) and return (12 states)

Declared now so the order record's Shipments and Returns tabs share one vocabulary; used from P3 and P7. ClickPost codes in brackets.

- Shipment: `created` [1, 28] → `label_generated` → `manifested` [2] → `picked_up` [4] → `in_transit` [5] → `out_for_delivery` [6] → `delivered` [8]; side states `ndr` [9] (back to `in_transit` on re-attempt), `rto_initiated` [11, 12] → `rto_in_transit` [21] → `rto_delivered` [14], `lost` [16], `damaged` [17], `cancelled` [10] (before pickup only).
- Return: `requested` [101] → `approved` [1007] | `rejected` [102] → `pickup_scheduled` → `picked_up` → `in_transit` → `received` → `qc_passed` | `qc_failed` → `refund_pending` → `refunded` → `closed`.

## 3. Data model changes (§9) — P1-05

One reversible migration on `orders`/`order_lines` + new tables. Demo orders are converted (status map below, amounts × 100).

| Old status          | New status |
| ------------------- | ---------- |
| new                 | received   |
| on_hold             | on_hold    |
| ready_to_ship       | confirmed  |
| courier_assigned    | allocated  |
| pickup_scheduled    | packed     |
| shipped             | shipped    |
| partially_delivered | shipped    |
| delivered           | delivered  |
| rto                 | rto        |
| cancelled           | cancelled  |

New on `orders`: `order_no` (renamed), `channel_order_no`, `source`, `payment_status`, `*_paise` (subtotal, discount, shipping_charged, cod_charge, giftwrap, tax, total, paid, cod_to_collect), `ship_from_location_id` (renamed), `fulfilment_type`, `priority`, `is_b2b`, `po_number`, `po_date`, `payment_terms_days`, `promise_date`, `process_by`, `ship_by`, `risk_score`, `risk_band`, `risk_reasons`, `confirmation_status`, `hold_reason_code`, `cancel_reason_code`, `cancelled_by`, `parent_order_id`, `tags text[]`, `customer_note`, `channel_raw`, `is_gift`, `weight_estimate_g`, `customer_party_id`, `version`, `created_by`, `updated_by`, `exceptions text[]`.

New on `order_lines`: `sku_id`, `channel_sku`, `title_snapshot` (renamed from name), `qty_ordered` (renamed), `qty_cancelled`, `qty_allocated`, `qty_packed`, `qty_shipped`, `qty_delivered`, `qty_returned`, `unit_price_paise`, `discount_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `cess_paise`, `line_total_paise`, `status`.

New tables: `order_status_history`, `order_line_status_history` (from, to, at, by, reason, source), `order_holds`, `order_notes`, `outbox_events`, `processed_events`, stub masters `locations`, `skus`, `pincodes`, and `customers` + `customer_identities` (P1-10). Partitioning by month is P10-13.

## 4. APIs in Phase 1 (§11)

All under `/v1` (global prefix). Lists use cursor pagination and return `facets` (status-tab counts).

`GET /v1/orders` · `GET /v1/orders/{id}` · `POST /v1/orders` · `PATCH /v1/orders/{id}` (If-Match version) · `PUT /v1/orders/{id}/lines` · `PUT /v1/orders/{id}/shipping-address` · `POST /v1/orders/{id}/{confirm|hold|release|cancel|complete}` · `POST /v1/orders/bulk/{action}` (≤ 1,000 ids, per-item results) · `POST|DELETE /v1/orders/{id}/tags` · `GET|POST /v1/orders/{id}/notes` · `GET /v1/orders/{id}/timeline` · `GET /v1/orders/exceptions` · `POST /v1/orders/import` · `GET /v1/orders/stats` (kept until P10-08).

## 5. Acceptance for Phase 1

1. Unit tests cover every (state, action) pair of every machine and every line-quantity combination used by `deriveOrderStatus`.
2. A transition and its history row and outbox event commit together or not at all.
3. A second organisation sees nothing of the first's orders in list, record, search, counts or export (§16 #16).
4. The demo walks through every module screen; orders list shows status tabs with live counts.
