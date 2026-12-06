# Order Management spec — Part 1: entities and statuses

Task: **G-P2** · Module: Order Management (`order-management-service`) · Reference: Clickpost · Status: draft for sign-off

This part lists the core records the module stores and the status lists for orders and shipments. Part 2 (`02-end-to-end-flow.md`) describes how records move through those statuses.

## Conventions

- One PostgreSQL schema owned by `order-management-service`; no other service reads these tables.
- Primary keys are UUIDs. Every table has `created_at` and `updated_at` (`timestamptz`).
- Money is `numeric(12,2)` with an ISO 4217 `currency` column (default `INR`).
- Weights are grams (`integer`), dimensions are centimetres (`numeric(8,2)`).
- Every business row carries `organisation_id` (tenant; see the login and roles note) so one deployment serves many sellers.
- Channel payloads (Shopify, Amazon, …) are kept as received in a `jsonb` column on the order; the module never forces one portal shape onto another (roadmap step 4).

## Entities

### 1. Order (`orders`)

One customer order received from a channel or created manually.

| Field                                               | Type          | Notes                                                                             |
| --------------------------------------------------- | ------------- | --------------------------------------------------------------------------------- |
| `id`                                                | uuid          | PK                                                                                |
| `organisation_id`                                   | uuid          | Tenant                                                                            |
| `order_number`                                      | varchar(64)   | Seller-facing number; unique per organisation + channel                           |
| `channel`                                           | varchar(32)   | `manual`, `csv`, `api`, `shopify`, `amazon`, `flipkart`, …                        |
| `channel_order_id`                                  | varchar(128)  | ID in the source channel, nullable for manual orders                              |
| `status`                                            | enum          | Order status (below)                                                              |
| `payment_mode`                                      | enum          | `prepaid`, `cod`                                                                  |
| `currency`                                          | char(3)       | Default `INR`                                                                     |
| `subtotal_amount`                                   | numeric(12,2) | Sum of line totals                                                                |
| `shipping_amount`                                   | numeric(12,2) |                                                                                   |
| `discount_amount`                                   | numeric(12,2) |                                                                                   |
| `tax_amount`                                        | numeric(12,2) |                                                                                   |
| `total_amount`                                      | numeric(12,2) | subtotal + shipping + tax − discount                                              |
| `cod_amount`                                        | numeric(12,2) | Amount to collect; 0 when prepaid                                                 |
| `customer_name`, `customer_phone`, `customer_email` | varchar       | Buyer contact                                                                     |
| `shipping_address`                                  | jsonb         | `{ line1, line2, landmark, city, state, pincode, country }`                       |
| `billing_address`                                   | jsonb         | Same shape, nullable (defaults to shipping)                                       |
| `pickup_location_id`                                | uuid          | Warehouse / pickup point; resolved through warehouse-management-service, no DB FK |
| `ordered_at`                                        | timestamptz   | Time the buyer placed the order                                                   |
| `cancelled_at`, `cancellation_reason`               |               | Set when cancelled                                                                |
| `channel_payload`                                   | jsonb         | Raw source payload                                                                |
| `notes`                                             | text          | Internal notes                                                                    |

### 2. Order line item (`order_lines`)

One SKU on an order.

| Field             | Type          | Notes                                            |
| ----------------- | ------------- | ------------------------------------------------ |
| `id`              | uuid          | PK                                               |
| `order_id`        | uuid          | FK → `orders.id`, cascade delete                 |
| `line_number`     | integer       | 1-based order within the order; unique per order |
| `sku`             | varchar(64)   | Seller SKU                                       |
| `name`            | varchar(255)  | Product name at time of order                    |
| `hsn_code`        | varchar(16)   | GST HSN, nullable                                |
| `quantity`        | integer       | > 0                                              |
| `unit_price`      | numeric(12,2) |                                                  |
| `discount_amount` | numeric(12,2) |                                                  |
| `tax_rate`        | numeric(5,2)  | Percent, e.g. 18.00                              |
| `tax_amount`      | numeric(12,2) |                                                  |
| `line_total`      | numeric(12,2) | quantity × unit_price − discount + tax           |
| `weight_grams`    | integer       | Per unit, nullable                               |

### 3. Shipment (`shipments`)

One parcel handed to one courier. An order normally has one shipment; split orders and re-ships (after RTO) create more.

| Field                                                  | Type          | Notes                                            |
| ------------------------------------------------------ | ------------- | ------------------------------------------------ |
| `id`                                                   | uuid          | PK                                               |
| `organisation_id`                                      | uuid          |                                                  |
| `order_id`                                             | uuid          | FK → `orders.id`                                 |
| `courier_partner_id`                                   | uuid          | FK → `courier_partners.id`, null until allocated |
| `service_type`                                         | enum          | `surface`, `air`, `express`                      |
| `awb_number`                                           | varchar(64)   | Courier tracking number; unique per courier      |
| `status`                                               | enum          | Shipment status (below)                          |
| `courier_status_code`, `courier_status_text`           | varchar       | Latest raw courier status (mapped per S-P2)      |
| `weight_grams`, `length_cm`, `breadth_cm`, `height_cm` |               | Packed dimensions                                |
| `shipping_charge`                                      | numeric(12,2) | Courier charge quoted at allocation              |
| `label_url`, `manifest_id`                             |               | Label document and pickup manifest               |
| `pickup_scheduled_at`, `picked_up_at`                  | timestamptz   |                                                  |
| `expected_delivery_at`, `delivered_at`                 | timestamptz   | EDD from courier TAT; actual delivery time       |
| `delivery_attempts`                                    | integer       | Count of failed + successful attempts            |
| `is_return`                                            | boolean       | true for RTO / reverse shipments                 |
| `parent_shipment_id`                                   | uuid          | Original shipment for RTO / re-ship              |

### 4. Shipment line (`shipment_lines`)

Which order lines (and how many units) are in a shipment. Supports split shipments.

| Field           | Type    | Notes                     |
| --------------- | ------- | ------------------------- |
| `shipment_id`   | uuid    | FK → `shipments.id`       |
| `order_line_id` | uuid    | FK → `order_lines.id`     |
| `quantity`      | integer | ≤ remaining unshipped qty |

### 5. Courier partner (`courier_partners`)

Owned by **N-P1** (Nisha); listed here so the model is complete. Fields: `id`, `name`, `code` (unique, e.g. `delhivery`), `service_types[]`, `supports_cod`, `is_active`, `credentials_ref` (pointer to a runtime secret, never the secret itself), `priority`.

Related tables owned by others: pincode serviceability (**N-P3**), courier status mapping (**S-P2**), allocation rules (**S-P3**).

### 6. Tracking event (`tracking_events`)

Append-only history of every status update received for a shipment.

| Field                                        | Type        | Notes                                  |
| -------------------------------------------- | ----------- | -------------------------------------- |
| `id`                                         | uuid        | PK                                     |
| `shipment_id`                                | uuid        | FK → `shipments.id`                    |
| `status`                                     | enum        | Standard shipment status after mapping |
| `courier_status_code`, `courier_status_text` | varchar     | As sent by courier                     |
| `location`                                   | varchar     | City / hub                             |
| `remarks`                                    | text        |                                        |
| `event_at`                                   | timestamptz | When it happened at the courier        |
| `source`                                     | enum        | `webhook`, `poll`, `manual`            |
| `raw_payload`                                | jsonb       | As received                            |

Unique on (`shipment_id`, `courier_status_code`, `event_at`) so repeated webhooks are ignored.

### 7. NDR case (`ndr_cases`)

Opened when a delivery attempt fails. Reasons and actions are detailed in **N-P4**.

| Field                      | Type        | Notes                                                                                             |
| -------------------------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `id`                       | uuid        | PK                                                                                                |
| `shipment_id`              | uuid        | FK → `shipments.id`                                                                               |
| `attempt_number`           | integer     | Which delivery attempt failed                                                                     |
| `reason_code`              | varchar(32) | e.g. `customer_unavailable`, `address_incomplete`, `refused`, `cod_not_ready`                     |
| `courier_remarks`          | text        |                                                                                                   |
| `status`                   | enum        | `open`, `action_requested`, `reattempt_scheduled`, `resolved_delivered`, `resolved_rto`, `closed` |
| `action`                   | enum        | `reattempt`, `change_address`, `change_phone`, `reschedule`, `rto`; nullable until chosen         |
| `action_payload`           | jsonb       | New address / phone / date                                                                        |
| `action_by`                | enum        | `seller`, `customer`, `system`                                                                    |
| `action_deadline_at`       | timestamptz | Auto-RTO if no action by this time                                                                |
| `opened_at`, `resolved_at` | timestamptz |                                                                                                   |

## Order status

| Status                | Meaning                                                     |
| --------------------- | ----------------------------------------------------------- |
| `new`                 | Received and validated; not yet ready to ship               |
| `on_hold`             | Held (address check, COD verification, stock); needs action |
| `ready_to_ship`       | Packed / approved, waiting for courier allocation           |
| `courier_assigned`    | Courier and AWB allocated, label generated                  |
| `pickup_scheduled`    | Added to a manifest and pickup booked                       |
| `shipped`             | Courier has picked up (at least one shipment in transit)    |
| `partially_delivered` | Some shipments of a split order delivered                   |
| `delivered`           | All shipments delivered                                     |
| `rto`                 | Returned to origin after failed delivery                    |
| `cancelled`           | Cancelled before pickup                                     |

Allowed transitions:

```
new → on_hold ↔ new
new | on_hold → ready_to_ship → courier_assigned → pickup_scheduled → shipped
shipped → partially_delivered → delivered
shipped → delivered
shipped → rto
new | on_hold | ready_to_ship | courier_assigned | pickup_scheduled → cancelled
```

The order status is **derived** from its shipments once shipped; it is never set directly after `pickup_scheduled`.

## Shipment status (standard)

Draft aligned with **S-P1** (Satyam owns the final list and meanings; this table will follow it).

| Status             | Meaning                                  | Terminal |
| ------------------ | ---------------------------------------- | :------: |
| `created`          | Shipment record created, no AWB yet      |          |
| `awb_assigned`     | AWB and label generated with the courier |          |
| `pickup_scheduled` | On a manifest, pickup booked             |          |
| `picked_up`        | Courier collected the parcel             |          |
| `in_transit`       | Moving between hubs                      |          |
| `out_for_delivery` | With the delivery agent                  |          |
| `delivered`        | Delivered to the customer                |    ✔     |
| `ndr`              | Delivery attempt failed; NDR case open   |          |
| `rto_initiated`    | Return to origin started                 |          |
| `rto_in_transit`   | Moving back to origin                    |          |
| `rto_delivered`    | Returned to the seller                   |    ✔     |
| `lost`             | Declared lost by courier                 |    ✔     |
| `damaged`          | Declared damaged by courier              |    ✔     |
| `cancelled`        | Cancelled before pickup                  |    ✔     |

## Open questions for sign-off

1. Are split shipments (one order, many parcels) needed in Step 1, or one shipment per order only?
2. Should `on_hold` reasons be a fixed list (address, COD verification, stock) or free text?
3. Default NDR action deadline before auto-RTO (proposed: 48 hours)?
4. Do we keep raw channel payloads indefinitely or purge after N days?
