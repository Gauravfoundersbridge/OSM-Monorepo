# Phase 8 — All couriers and aggregators

Build Spec 1 §13 (courier and aggregator table, `courier_status_maps` seed per courier, payload fixtures in `tests/fixtures/couriers`), §8.4 (courier accounts, aggregator + sub-courier), §6.2–6.5 (label, manifest, pickup, tracking through `CourierAdapter`), §7.1 (`submitNdrAction`), §7.2 (reverse pickup), §12 (`platform.connection.health_changed`).

ClickPost parity reference: one integration layer over many couriers. Each courier is mapped to ClickPost's unified status codes and NDR buckets, with per-courier credentials, label, AWB, tracking by webhook and poll, NDR actions, and reverse pickup (RVP). Aggregators (Shiprocket, ClickPost) expose their partner couriers as sub-couriers.

Started 18 Dec 2026. Branch `gaurav-feat`.

## Scope (from §13)

| Provider                | Auth                                                | Label / AWB                                | Tracking            | NDR         | Notes from the spec                                                                                     |
| ----------------------- | --------------------------------------------------- | ------------------------------------------ | ------------------- | ----------- | ------------------------------------------------------------------------------------------------------- |
| Delhivery (P3, extend)  | API token, client name, registered pickup locations | create waybill, packing slip, pickup       | webhook + track API | NDR API     | **add**: bulk waybill pre-fetch, `seller_gst_tin` + invoice fields for e-way bill, B2B via separate API |
| Bluedart                | login id + licence keys, area + product codes       | waybill generation API                     | push + pull         | email desk  | strict address format (line length limits); pincode master download                                     |
| Xpressbees              | token                                               | shipment create, label                     | webhook + pull      | NDR API     | separate B2C and B2B tokens                                                                             |
| Ecom Express            | username + password                                 | fetch AWB, manifest, label                 | pull + webhook      | NDR API     | AWB pool per mode (pre-fetched AWB ranges)                                                              |
| DTDC                    | access token                                        | consignment booking                        | pull                | email desk  | label is theirs (store their PDF)                                                                       |
| Shadowfax               | token                                               | order create, label                        | webhook             | NDR API     | hyperlocal and standard                                                                                 |
| Shiprocket (aggregator) | email + password → token                            | order, AWB assign, label, pickup, manifest | webhook             | NDR actions | its courier ids map to our `sub_courier`                                                                |
| ClickPost (aggregator)  | API key                                             | order create, label                        | webhook             | NDR         | same pattern as Shiprocket                                                                              |

## Decisions

- **One adapter per provider** in `shipping/adapters/<provider>.adapter.ts`, all implementing `CourierAdapter` (create, cancel, manifest, pickup, track, parseWebhook, optional `submitNdrAction`, and `reverse` support in create). Shared HTTP plumbing (timeouts, retry on 5xx and 429, `CourierApiError` with `retryable`, request and response redaction in logs) moves to `shipping/adapters/http.ts`, so each adapter stays small.
- **Status maps per courier** in `tracking/status-maps/<provider>.ts`. Each maps the courier's codes to our shipment status, ClickPost unified status code and NDR bucket, like `delhivery.ts`. The tracking ingest picks the map by `shipment.courier_code`. For aggregators it picks by the aggregator's own status codes; the sub-courier is recorded for display only.
- **Fixtures, not live calls, in tests**: `test/fixtures/couriers/<provider>/` holds create, track and webhook payloads, from each courier's public API docs. Parsers and payload builders are unit-tested against them. Live calls only run in the connection test (`POST /courier-accounts/:id/test`) once the brand saves real credentials.
- **The registry picks the live adapter** whenever the account has credentials and `COURIER_SANDBOX` is off. This replaces today's "Delhivery only" rule. Without credentials, the sandbox adapter is used as now.
- **Credential fields per provider** stay in `couriers/providers.ts` (already listed). Additions: Bluedart area and product codes, Xpressbees B2B token, Ecom AWB pool settings.
- **AWB pools** (Ecom Express; Delhivery pre-fetch): table `courier_awb_pool` (account, mode, awb, status `free | used`, fetched_at). Pool top-up runs in a job when free AWBs fall below a threshold, and labels take an AWB from the pool inside the transaction.
- **Aggregators**:
  - Shiprocket and ClickPost accounts create the order at the aggregator.
  - The AWB is assigned with the chosen sub-courier: from our allocation, or the aggregator's recommendation when none is chosen.
  - `shipments.sub_courier` stores the partner courier's name and id.
  - Child courier accounts under an aggregator (already modelled in P2) map to the aggregator's courier ids.
- **NDR**:
  - Couriers with an NDR API (Xpressbees, Ecom, Shadowfax, Shiprocket, ClickPost) implement `submitNdrAction`.
  - Bluedart and DTDC have no NDR API, so they use the existing email-desk fallback (`courierNdrEmails`).
- **Connection health**: after each call, `courier_accounts.health` (`ok | degraded | down`, last error, last success) is updated, and `platform.connection.health_changed` is published on change. The courier accounts screen shows it.
- **Not in this phase**:
  - Live end-to-end runs against each courier. These need the client's sandbox or staging accounts for every courier; until then adapters are verified against the fixtures only.
  - Delhivery B2B heavy freight, if the client has no B2B contract.
  - Hyperlocal slot booking for Shadowfax beyond standard order create.

## Tasks

See `TRACKER.md` → "Phase 8 tasks".

## Needed from the client

Sandbox / staging credentials for each courier the brand uses (Delhivery token is already pending), plus the brand's contract type: direct with each courier, or through Shiprocket / ClickPost. This decides which adapters are verified live first.
