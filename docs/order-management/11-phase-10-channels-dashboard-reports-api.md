# Phase 10 — Channels, dashboard, reports, API, sign-off

Build Spec 1 §7.6 (operations dashboard), §8.1–8.3 (channel connections, listings, inventory sync), §11 (APIs), §12 (webhooks out), §13 (channel integrations), §14 (permissions, scopes, PII, input hardening), §15 (reports and exports), §16 (acceptance scenarios), §17 step 10–11.

ClickPost parity reference: ClickPost's channel integrations (Shopify app, marketplace order pull, AWB write-back), its control-tower dashboard and analytics reports, its public REST API with API keys and outbound webhooks. Unicommerce parity for listings and inventory push.

Started 23 Dec 2026. Branch `gaurav-p9-backend` (continues; split into P10 PRs before review).

## Decisions

- **Channels are adapters**, the same pattern as couriers: `channels/adapters/<provider>.adapter.ts` implementing `ChannelAdapter` (verify, fetchOrders since, parseWebhook + verify signature, fetchListings, pushInventory, writeBack status/AWB/cancel). Providers this phase: Shopify (webhook + HMAC, OAuth token stored encrypted like courier credentials), Amazon SP-API (orders pull, MFN confirm shipment), Flipkart (orders pull, dispatch), file portals (Myntra, Nykaa, Meesho: CSV export upload with mapping, through the existing import engine). **Live runs need the client's apps and keys (roadmap step 4)**; until then adapters are verified against fixtures in `test/fixtures/channels/<provider>/`, and a `sandbox` provider generates orders for demos.
- **Ingestion** goes through `OrdersService.create` (dedupe on channel + channel order id). A repeat is applied as a diff (qty reduced, line cancelled, address changed) with a timeline entry; after Packed it only raises an exception. Unmapped lines → order stays Received with exception `unmapped_sku`; mapping the listing releases it.
- **Listings**: `channel_listings` (connection, channel SKU, listing id, title, master SKU, status, price, MRP, buffer, sync enabled, fulfilment type self/fba/fbf/ppmp, last pushed qty/time/error). Suggestions by exact code, barcode, trigram on title.
- **Inventory push** = max(0, available − buffer) capped at max push; available from a WMS stand-in (`inventory-sync` reads the P5 stock stub) until WMS `InventoryQuery` is wired (roadmap step 3); debounce 30 s per SKU per channel, full push hourly, paused connections and FBA/FBF listings never pushed; `inventory_push_log` keeps before/after and the channel response.
- **Dashboard** (`/oms`): one endpoint returns every §7.6 card with the filter link for each number.
- **Reports**: one `reports/` area, one query per §15 report with group-by, filters, period presets and previous-period comparison; CSV export for every report and the GST invoice register. PDF/Excel export and email scheduling are left for the shared report viewer (platform).
- **Public API and webhooks out**: brand API keys (hashed, scoped, rate-limited), `/v1/public/*` order create/read/track; outbound webhook subscriptions per event type, HMAC-signed, retried with backoff, delivery log.
- **Permissions**: §14 permission codes as a decorator + guard reading roles/permissions from the auth token, plus location/channel scopes in list queries. Default role templates seeded. Turned on behind `OMS_PERMISSIONS=enforce` so existing demos keep working until auth issues the claims.
- **Acceptance**: §16 scenarios that can run without live channel/courier accounts are automated as e2e tests against fixtures; the rest are listed with what they wait for.

## Not in this phase

Live channel/courier/BSP/gateway runs (client accounts), Books/WMS/Recon wiring (roadmap step 3), performance test at 50,000 orders/day on staging, parity sign-off on a pilot brand (client).

## Tasks

See `TRACKER.md` → "Phase 10 tasks".
