# Phase 3 + 4 — Shipping core, Delhivery, tracking and notifications

Build Spec 1 §6.2–6.5, §9 (shipments … pickups, tracking events), §11 (shipment APIs), §12 (events), §13 (Delhivery). ClickPost parity reference: shipment list/record, manifests, pickups, tracking timeline, branded tracking page, customer notifications, shipping analytics dashboard.

Built 11 Dec 2026 together (Gaurav asked for P3 and P4 at once).

## Tables (migration `1765390000000-ShippingCoreAndTracking`)

`shipments`, `shipment_packages`, `shipment_items`, `shipment_status_history`, `shipping_files` (label PDF/ZPL, bulk label PDF, manifest PDF, POD — bytes in Postgres until object storage), `manifests`, `manifest_items`, `pickups`, `shipment_tracking_events`, `shipment_notifications`, `tracking_page_settings`. Entities in `src/shipments/entities/`. Sequences `shipment_no_seq` (SHP-100001…) and `manifest_no_seq` (MF-5001…).

Deviations: tracking events not partitioned by month (v1); `shipping_files` stands in for the platform file store; `tracking_page_settings` (slug, brand, colours, support contacts, notification policy, stuck threshold) is ours — Spec 0 tenant slug is not available yet.

## Status rules

- Shipment machine: `@oms/oms-domain` `shipmentMachine`. All changes via `src/shipments/shipment-status.ts` `transitionShipment` (status + history + `oms.shipment.<status>` outbox event in one transaction) which then calls `syncOrderFromShipment`: created → order `allocated`; manifested → `packed`; picked_up/in transit → `shipped`; delivered → `delivered`; rto_delivered → `rto`. WMS reservation/packing and invoice guards are stubbed as met (WMS and invoicing land later).
- List tabs (§6.2): `all`, `label_pending`=created, `pickup_pending`=label_generated, `manifested`, `in_transit`=picked_up+in_transit, `out_for_delivery`, `delivered`, `ndr`, `rto_in_transit`=rto_initiated+rto_in_transit, `rto_delivered`, `lost_damaged`=lost+damaged, `cancelled`.
- Derived (§6.5): `expected_delivery_date` = promised (pickup/creation date + rate-card TAT) until the courier sends one; `is_delayed` = not terminal and today > expected; `is_stuck` = moving and no scan for `stuck_after_hours` (default 48); `attempts` = count of NDR + delivered-attempt events; first delivered event stores `pod`.

## Courier adapter

`src/shipping/adapters/courier-adapter.ts` interface: `createShipment`, `cancelShipment`, `createManifest`, `requestPickup`, `track(awbs)`, `parseWebhook(body)`. `DelhiveryAdapter` implements Delhivery's real API shapes (`/api/cmu/create.json` format=json&data=…, `/api/p/edit` cancel, `/fm/request/new/` pickup, `/api/v1/packages/json/?waybill=` tracking, `/waybill/api/bulk/json/` AWB fetch; Scan types UD/PP/DL/RT + `StatusCode`/`Instructions` mapping) with `DELHIVERY_BASE_URL` (staging `https://staging-express.delhivery.com`). When the account has no credentials or `COURIER_SANDBOX=true` (default in development) it runs a **sandbox** that issues AWBs from a local series and answers like the API, so the whole flow is demoable without a Delhivery account. Other couriers use the same sandbox until P8.

Labels: own 4×6 platform label as PDF (hand-written PDF writer, Code 128 barcode for AWB and order no, routing code, ship-to/from, COD amount, invoice no, SKU lines, return address) and ZPL. No new dependency.

## API (all under `/v1`, money in paise, header `x-organisation-id`)

### Shipments (`src/shipments`)

| Method | Path                              | Notes                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/shipments`                      | Filters: `tab`, `status`, `courierAccountId`, `mode`, `locationId`, `paymentMode` (cod/prepaid), `destinationState`, `delayed=true`, `stuck=true`, `weightVariance=true`, `channel`, `dateField` (created/picked_up/delivered) + `from`/`to`, `q` (AWB, shipment no, order no), `sort`, `cursor`, `limit`. Returns `{ items: ShipmentListItem[], nextCursor, total, facets: { tabs: Record<tab, number> } }` |
| GET    | `/shipments/export`               | CSV of the same filters                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | `/shipments/:id`                  | `ShipmentRecord`                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | `/shipments`                      | `{ orderId, courierAccountId, mode, packages: [{ lengthMm, widthMm, heightMm, declaredWeightG, contents? }], items?: [{ orderLineId, qty }], generateLabel?: boolean }` → `ShipmentRecord`. Expected charges from the rate calculator.                                                                                                                                                                       |
| POST   | `/shipments/:id/label`            | Generate/regenerate → `{ awb, labelFileId, labelZplFileId }`                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/shipments/bulk`                 | `{ action: 'generate_labels' \| 'print_labels' \| 'add_to_manifest' \| 'request_pickup' \| 'cancel' \| 'refresh_tracking', ids: string[], reason? }` → `{ results: [{ id, ok, error? }], fileId? }` (merged label PDF for print)                                                                                                                                                                             |
| POST   | `/shipments/:id/cancel`           | `{ reason }` (before pickup)                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/shipments/:id/change-courier`   | `{ courierAccountId, mode }` — voids old, creates replacement                                                                                                                                                                                                                                                                                                                                                |
| PUT    | `/shipments/:id/packages`         | `{ packages: [...] }` (WMS at pack); flags weight variance > 10 %                                                                                                                                                                                                                                                                                                                                            |
| POST   | `/shipments/:id/mark-delivered`   | `{ receiverName, note? }`; `/mark-lost` `{ note }`; `/convert-rto` `{ note }`; `/reattempt` `{ note? }`                                                                                                                                                                                                                                                                                                      |
| GET    | `/shipments/:id/events`           | Tracking events (P4)                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | `/shipments/:id/refresh-tracking` | Force poll (P4)                                                                                                                                                                                                                                                                                                                                                                                              |
| GET    | `/shipping/files/:id`             | Stream a stored file (PDF/ZPL) with filename                                                                                                                                                                                                                                                                                                                                                                 |

`ShipmentListItem`: `id, shipmentNo, awb, orderId, orderNo, channel, courierAccountId, courierCode, courierLabel, subCourier, mode, shipFromLocationId, shipFromName, destinationCity, destinationState, destinationPincode, packageCount, declaredWeightG, packedWeightG, chargeableWeightG, paymentMode, codAmountPaise, status, lastEventStatus, lastEventLocation, lastEventAt, statusChangedAt, promisedDeliveryDate, expectedDeliveryDate, attempts, manifestId, manifestNo, expectedTotalPaise, isDelayed, isStuck, weightVarianceFlag, createdAt, pickedUpAt, deliveredAt`.

`ShipmentRecord` = list item fields + `shipToAddress, routingCode, invoiceNo, labelFileId, labelZplFileId, labelError, pod, rtoInitiatedAt, rtoDeliveredAt, cancelReason, zone, tatDays, version, packages[], items[] { id, orderLineId, sku, title, qty, packageId }, charges { freightPaise, codFeePaise, fuelPaise, gstPaise, rtoPaise, totalPaise, rateCardVersionId, zone, chargeableWeightG }, documents [{ id, kind, filename, url }], events: TrackingEvent[], history [{ fromStatus, toStatus, action, source, note, changedBy, changedAt }], notifications: NotificationRow[], actions: [{ action, label, enabled, reason? }], order { id, orderNo, status, channel, customerName }, courier { accountId, label, provider, providerName }, trackingUrl`.

### Manifests and pickups

| Method | Path                                         | Notes                                                                                                                                                                                                                              |
| ------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/shipments/manifests`                       | `tab` open/closed/picked_up/all; rows `{ id, manifestNo, locationId, locationName, courierAccountId, courierLabel, pickupDate, status, shipmentCount, closedAt, closedBy, pickupId, documentFileId, overdue }` + `facets.tabs`     |
| POST   | `/shipments/manifests`                       | `{ locationId, courierAccountId, pickupDate }` (returns the open one if it exists)                                                                                                                                                 |
| GET    | `/shipments/manifests/:id`                   | Row + `shipments: ShipmentListItem[]`                                                                                                                                                                                              |
| POST   | `/shipments/manifests/:id/items`             | `{ shipmentIds }` (shipments must be `label_generated`, same location + courier)                                                                                                                                                   |
| DELETE | `/shipments/manifests/:id/items/:shipmentId` |                                                                                                                                                                                                                                    |
| POST   | `/shipments/manifests/:id/close`             | Courier manifest via adapter, manifest PDF stored, shipments → `manifested`                                                                                                                                                        |
| GET    | `/shipments/manifests/:id/document`          | Manifest PDF                                                                                                                                                                                                                       |
| GET    | `/shipments/pickups`                         | `tab` upcoming/today/completed/missed/all; rows `{ id, locationId, locationName, courierAccountId, courierLabel, pickupDate, slot, expectedCount, pickedCount, courierPickupId, status, requestedAt, completedAt, failureReason }` |
| POST   | `/shipments/pickups`                         | `{ locationId, courierAccountId, pickupDate, slot? }` → adapter `requestPickup`                                                                                                                                                    |
| POST   | `/shipments/pickups/:id/cancel`              |                                                                                                                                                                                                                                    |

### Tracking, notifications, public page, dashboard (P4)

| Method  | Path                                                       | Notes                                                                                                                                                                                                                                                                                                                   |
| ------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST    | `/webhooks/in/:courier/:connectionId`                      | Courier webhook (Delhivery push format). Public; token check via `x-webhook-token` when the account has one                                                                                                                                                                                                             |
| GET     | `/tracking`                                                | Ops tracking board: tabs `active`, `delayed`, `stuck`, `ofd`, `ndr`, `delivered_today`; same row shape as `ShipmentListItem`                                                                                                                                                                                            |
| GET     | `/tracking/notifications`                                  | Notification log `{ id, shipmentId, awb, orderNo, trigger, channel, recipientMasked, template, status, skipReason, createdAt, sentAt }`                                                                                                                                                                                 |
| GET/PUT | `/settings/tracking-page`                                  | `TrackingPageSettings`                                                                                                                                                                                                                                                                                                  |
| POST    | `/tracking/simulate/:shipmentId`                           | Dev only (`NODE_ENV!=production`): `{ to: ShipmentStatus }` plays the courier scans needed to reach a status                                                                                                                                                                                                            |
| GET     | `/public/track/:slug/:ref`                                 | No login, rate-limited (60/min/IP), no PII beyond city: `{ brand { name, logoUrl, primaryColor, supportEmail, supportPhone, helpUrl }, shipment { awb, orderNo, courierName, status, statusLabel, steps[{key,label,done,at}], expectedDeliveryDate, deliveredAt, destinationCity, events[{ at, status, location }] } }` |
| GET     | `/shipping/dashboard?from&to&courierAccountId&paymentMode` | ClickPost-style analytics, see below                                                                                                                                                                                                                                                                                    |

`TrackingEvent`: `{ id, eventAt, receivedAt, courierStatusCode, courierStatusText, mappedStatus, clickpostStatusCode, ndrReason, location, source }`.

Dashboard response:

```ts
{
  range: { from, to },
  totals: { shipments, pickupPending, inTransit, outForDelivery, delivered, ndr, rto, lostDamaged, cancelled, codPaise, prepaidCount, codCount },
  rates: { deliveredPct, rtoPct, ndrPct, firstAttemptDeliveryPct, onTimeDeliveryPct, avgDeliveryDays, pickupSlaPct },
  daily: [{ date, created, pickedUp, delivered, ndr, rto }],
  byCourier: [{ courierAccountId, courierLabel, shipments, delivered, deliveredPct, rtoPct, ndrPct, firstAttemptPct, onTimePct, avgDeliveryDays, inTransit, stuck }],
  byZone: [{ zone, shipments, deliveredPct, rtoPct, avgDeliveryDays }],
  byState: [{ state, shipments, deliveredPct, rtoPct }],
  byPaymentMode: [{ paymentMode, shipments, deliveredPct, rtoPct }],
  ndrReasons: [{ reason, count }],
  pickupAging: [{ bucket: '0-24h'|'24-48h'|'48-72h'|'72h+', count }],
  exceptions: { stuck, delayed, labelFailures, pickupsMissed, overdueManifests },
  ordersFunnel: { received, confirmed, allocated, packed, shipped, delivered }
}
```

## Notifications

Triggers `shipped` (picked up), `out_for_delivery`, `delivered`, `ndr`, `rto` (rto_initiated). Channels WhatsApp + email (SMS off by default) per `tracking_page_settings`; marketplace orders (channel ≠ website/manual/shopify) are `skipped` with reason "Marketplace policy". Sent through notification-service's queue when reachable; locally recorded as `sent` with a provider id from the dev transport. One row per shipment × trigger × channel (unique), so replays never double-send.

## Demo data

`npm run seed:shipments -w order-management-service`: tracking page settings (slug `demo`), shipments for seeded orders across all couriers and statuses with realistic Delhivery scans over the last 30 days, manifests, pickups, notifications. Re-run safe.

## P3 implementation notes (backend, 11 Dec 2026)

- Record `actions[].action` names match the routes the web posts to: `generate_label` (→ `/label`), `cancel`, `change_courier`, `mark_delivered`, `mark_lost`, `convert_rto`, `reattempt`, `request_pickup` / `add_to_manifest` (→ `/shipments/bulk` with one id), `refresh_tracking` (→ `/refresh-tracking`). `mark_damaged` is not offered (no route).
- Added `GET /v1/orders/:id/shipments` (summaries for the order record). `GET /v1/shipments` also takes `orderId`; `q` matches AWB, shipment no, order no and channel order no.
- List facets: `facets.tabs` (per tab) and `facets.status` (per status). Manifests and pickups also return `facets.tabs`; pickups tabs are `all, today, upcoming, completed, missed, cancelled` (open pickups from past days with nothing picked are marked `missed` on read).
- Bulk `refresh_tracking` resolves a provider registered under the token `SHIPMENT_TRACKING_REFRESHER` (`{ refresh(organisationId, shipmentId) }`, exported from `src/shipments/shipments.service.ts`); the tracking module must provide it, otherwise each row answers "Tracking refresh is not available yet."
- `CourierAdapterRegistry.forAccount(account)` (exported by `ShippingModule`) returns the Delhivery adapter only for `provider = delhivery` with stored credentials and `COURIER_SANDBOX=false`; everything else uses the sandbox. Delhivery scan codes are `"<ScanType>:<StatusCode or Status>"` (see `delhivery.adapter.ts`).
- Order sync stubs: shipment created → order allocated; manifested → packed; cancelling the last live shipment deallocates an allocated order. Gap: cancelling after manifest leaves the order `packed` (the order machine needs an unpack step) and the closed manifest's count is not reduced.
- Invoice number is a placeholder `INV-<order no>` until invoicing (P9).
