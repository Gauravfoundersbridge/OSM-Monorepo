# Order Management spec — Part 2: end-to-end flow

Task: **G-P3** · Module: Order Management (`order-management-service`) · Reference: Clickpost · Status: draft for client sign-off

This part walks one order from intake to its final state (delivered or returned). Entities and status names come from Part 1 (`01-entities-and-statuses.md`).

## Overview

```
 Intake ──► Validate ──► Ready to ship ──► Courier allocation ──► AWB + label
                │                                                     │
             On hold                                                  ▼
                                                        Manifest + pickup booked
                                                                      │
                                                                      ▼
                                                     Picked up ─► In transit ─► Out for delivery
                                                                                    │
                                                         ┌──────────────────────────┤
                                                         ▼                          ▼
                                                   Delivery failed              Delivered ✔
                                                     (NDR case)
                                              ┌──────────┼───────────┐
                                              ▼          ▼           ▼
                                         Re-attempt  Fix address   RTO ─► RTO in transit ─► RTO delivered ✔
                                       (back to OFD)  (re-attempt)
```

## Stage 1 — Intake

| Source   | How it arrives                                           |
| -------- | -------------------------------------------------------- |
| Manual   | Seller creates the order in platform-web `/orders`       |
| CSV      | Bulk upload; each row validated, errors returned per row |
| API      | `POST /orders` from the seller's own system              |
| Channels | Shopify / Amazon / Flipkart sync (roadmap step 4)        |

- The raw payload is saved as `channel_payload`; mapped fields fill the order and line items.
- Duplicate check: (`organisation_id`, `channel`, `channel_order_id`) must be unique — a repeat is ignored and the existing order returned.
- Result: order in **`new`**. An audit record goes to log-tracer.

## Stage 2 — Validation and hold

Automatic checks on every new order:

1. Required fields present; line totals and order total add up.
2. Delivery pincode is serviceable by at least one active courier (N-P3 table), for the payment mode (COD/prepaid).
3. COD amount within the seller's COD limit.
4. Phone number is a valid 10-digit Indian mobile.

Pass → **`ready_to_ship`** (or stays `new` if the seller requires manual approval).
Fail → **`on_hold`** with a hold reason; the seller fixes and releases it back to `new`.

## Stage 3 — Courier allocation

Rules from **S-P3** rank the eligible couriers for the order:

- Filter: courier active, pincode serviceable, supports payment mode and weight.
- Rank by the seller's rule order: cost, delivery SLA (TAT), zone, courier priority, COD support.
- The top courier is chosen; if its API fails, fall back to the next one.

A shipment is created (`created`), linked to the courier, and the order moves to **`courier_assigned`** once the AWB is back.

## Stage 4 — AWB, label, manifest, pickup

1. Call the courier API to book the shipment → AWB number and label (PDF). Shipment → **`awb_assigned`**.
2. Seller packs and prints the label.
3. Shipments for the same courier + pickup location are grouped into a **manifest**; pickup is booked. Shipment and order → **`pickup_scheduled`**.
4. Cancelling is allowed up to this point; it cancels the AWB with the courier and sets both records to `cancelled`.

## Stage 5 — Tracking

- Updates arrive by courier **webhook** or by **polling** through cron-scheduler for couriers without webhooks.
- Every update is stored as a `tracking_event`, then the courier's status code is mapped to the standard status (S-P2 mapping table).
- Shipment status moves `picked_up → in_transit → out_for_delivery`. The order becomes **`shipped`** at first pickup.
- Each key change (shipped, out for delivery, delivered, NDR, RTO) queues a customer notification through notification-service (SMS / email / WhatsApp).
- The customer tracking page (S-P4) reads the shipment timeline by AWB or order number.

## Stage 6 — Delivery or NDR

**Delivered:** shipment → `delivered`; order → `delivered` (or `partially_delivered` if other shipments are pending). COD amount is flagged for remittance tracking (handed to accounting/reconciliation in step 3).

**Delivery failed:** shipment → `ndr`, an **NDR case** opens with the courier's reason (N-P4 reasons and actions).

| Action                 | Who               | Effect                                                                              |
| ---------------------- | ----------------- | ----------------------------------------------------------------------------------- |
| Re-attempt             | Seller / customer | Courier asked to try again; shipment back to `out_for_delivery` on the next attempt |
| Change address / phone | Seller / customer | Updated details sent to courier, then re-attempt                                    |
| Reschedule             | Customer          | New delivery date sent to courier                                                   |
| RTO                    | Seller / system   | Return to origin starts                                                             |

- No action before `action_deadline_at` → system triggers RTO.
- After the courier's maximum attempts (typically 3) the case moves to RTO automatically.

## Stage 7 — RTO (return to origin)

Shipment → `rto_initiated` → `rto_in_transit` → `rto_delivered`. The order → **`rto`**. The seller can re-ship (new shipment with `parent_shipment_id`) or close the order. Stock return is handed to warehouse-management in step 3.

## Exceptions

| Case                 | Handling                                                    |
| -------------------- | ----------------------------------------------------------- |
| Lost / damaged       | Shipment terminal `lost` / `damaged`; seller raises a claim |
| Courier API down     | Retry with back-off; fall back to the next ranked courier   |
| Duplicate webhook    | Ignored by the tracking-event unique key                    |
| Unknown courier code | Stored raw, flagged for mapping; shipment status unchanged  |

## What the client signs off

1. The stages and statuses above match how they ship today.
2. Allocation inputs and their priority order.
3. NDR actions offered to the seller vs. to the end customer, and the auto-RTO deadline.
4. Which notifications go to customers at which stages.
5. The open questions in Part 1.
