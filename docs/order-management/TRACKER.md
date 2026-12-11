# OMS ClickPost replica — phase tracker

Source: `D2C-OS-Spec-1-OMS-Orders-and-Shipping.pdf` (Build Spec 1, 7 Dec 2026). Phases 1–8 = ClickPost replica; 9–10 complete the spec.
Status: `[ ]` to do · `[~]` in progress · `[x]` done. Tick tasks here as they merge.

| Phase | Name                                           | Spec §                       | Est. days | Target end  | Status                                     |
| ----- | ---------------------------------------------- | ---------------------------- | --------: | ----------- | ------------------------------------------ |
| P1    | Foundation, order spine and all module screens | §3–5, §9, §12                |        20 | 5 Jan 2027  | Built 10 Dec 2026 (19/19), awaiting review |
| P2    | Couriers, rate cards, serviceability           | §8.4–8.6                     |        11 | 20 Jan 2027 | Built 10 Dec 2026 (10/10), awaiting review |
| P3    | Shipping core and Delhivery                    | §6.2–6.4, §13                |      11.5 | 5 Feb 2027  | Built 11 Dec 2026, awaiting review         |
| P4    | Tracking and notifications                     | §6.5                         |       6.5 | 16 Feb 2027 | Built 11 Dec 2026, awaiting review         |
| P5    | Allocation and SLA                             | §6.1, §8.7, §10              |         9 | 1 Mar 2027  | —                                          |
| P6    | NDR management                                 | §7.1                         |       6.5 | 10 Mar 2027 | —                                          |
| P7    | Returns, RTO, refunds, customers               | §7.2–7.5                     |       9.5 | 24 Mar 2027 | —                                          |
| P8    | All couriers and aggregators                   | §13                          |       9.5 | 7 Apr 2027  | —                                          |
| P9    | Risk, expected values, invoicing, settings     | §6.6, §8.8, §10              |        10 | 21 Apr 2027 | —                                          |
| P10   | Channels, dashboard, reports, API, sign-off    | §7.6, §8.1–8.3, §11, §14–§17 |      27.5 | 31 May 2027 | —                                          |

## Phase 1 tasks

Last updated 10 Dec 2026. All 19 built and verified locally (see Phase 1 notes below). Phases 2, 3 and 4 also built (below). Next: Gaurav validates P3 + P4, then Phase 5 (allocation and SLA).

Design note: `03-phase-1-foundation-and-order-spine.md`.

- [x] P1-01 Design note: tables, endpoints, transitions, acceptance tests (§4, §5, §9, §12)
- [x] P1-02 `@oms/oms-domain`: 12 order states, 7 line states, guarded transitions, derived order status, exhaustive tests (§4)
- [x] P1-03 Status-machine helper: history row + outbox event in one transaction (§4, §9)
- [x] P1-04 Event envelope in shared-types, outbox dispatcher to per-service Bull queues, idempotent consumers, DLQ (§12)
- [x] P1-05 Migration to spec order model: statuses, `_paise bigint`, line qty\_\* + status, tax split, flags, SLA fields, version; convert demo orders (§9)
- [x] P1-06 `/v1` prefix; list helper: filters, sort, cursor pagination, status-tab facets, trigram search (§5.1, §11)
- [x] P1-07 Transitions API: confirm, hold, release, cancel, complete; bulk up to 1,000 (§10, §11)
- [x] P1-08 Holds, notes, tags, merged timeline, audit (§5.2, §9)
- [x] P1-09 Master data stubs (locations, SKUs) + India pincode master (§13, §17)
- [x] P1-10 Customers v1: party, identities, masked PII, hashes (§7.5, §14)
- [x] P1-11 Import v2 backend: mappings, preview, job, errors file (§5.4) — Excel needs a dependency approval
- [x] P1-12 Web navigation for the full module map (§3)
- [x] P1-13 Orders list v2: status tabs with counts, spec columns, filters, bulk actions, saved views, shortcuts (§5.1)
- [x] P1-14 Order record v2: action bar from status machine, 9 tabs (§5.2)
- [x] P1-15 Create order v2 + import v2 screens (§5.3, §5.4)
- [x] P1-16 Tests: status combinations, tenant leak test, e2e (§16 #15, #16)
- [x] P1-17 Backend folder per sub-module with list endpoint (§3)
- [x] P1-18 Every module screen in the web app with spec layout (§3, §6–§8)
- [x] P1-19 Order edits: header, lines, shipping address; exceptions queue (§5.2, §11)

## Phase 2 tasks

Design note: `04-phase-2-couriers-rates-serviceability.md`. Started and built 10 Dec 2026.

Verified: backend 268 unit tests, oms-domain 280 (11 hand-computed rate cases), web 54; typecheck, lint clean; 2 migrations up → down → up; demo seed `npm run seed:couriers -w order-management-service` (Delhivery, Bluedart Air, Xpressbees, Shiprocket → Ekart; 4 active rate cards; 740 coverage rows; 1 block + 1 prefer override); live quote Delhi→Mumbai 1.2 kg COD ₹1,500 on Delhivery = ₹211.79, equal to the hand calculation (freight ₹129 + fuel ₹15.48 + COD ₹35 + GST ₹32.31); tenant leak check 24 endpoints, 0 leaks.

Phase 2 gaps left open: CSV only (xlsx approval); no live courier API test / serviceability sync until P3 (Delhivery) and P8; aggregator child accounts need their own pickup-location registration (seed registers only direct accounts); rate grid edits base + additional step only (extra middle slabs via CSV); serviceability coverage report ignores overrides; COD checkbox alignment on the serviceability lookup.

- [x] P2-01 Design note: tables, calculation rules, APIs, acceptance (§8.4–8.6, §9, §10, §11)
- [x] P2-02 Zone engine: standard scheme A–E, custom zone rules, pincode-prefix fallback (§8.5)
- [x] P2-03 Rate calculator: volumetric/chargeable weight, slabs, COD fee, fuel, GST, RTO, reverse; hand-computed tests (§8.5, §10, §16 #12)
- [x] P2-04 Courier provider catalogue + courier accounts: modes, services, encrypted credentials, test, pickup location registration (§8.4)
- [x] P2-05 Rate cards: versioned, slabs + zone rules, activate/clone, CSV import (§8.5) — Excel needs approval
- [x] P2-06 `POST /v1/shipping/rates` comparing every serviceable courier (§8.5, §11)
- [x] P2-07 Serviceability: coverage per account/mode, CSV import, lookup, overrides (block/prefer), coverage report (§8.6)
- [x] P2-08 Web: courier accounts + add wizard, rate cards + grid + calculator, serviceability lookup/overrides/coverage, courier options on order record
- [x] P2-09 Demo data: courier accounts, realistic rate cards, serviceability for seeded pincodes
- [x] P2-10 Tests: calculator acceptance, single active card, overrides, tenant leak for new endpoints

## Phase 3 + 4 tasks (built together 11 Dec 2026)

Design note and API contract: `05-phase-3-4-shipping-tracking.md` (with P3/P4 implementation notes).

- [x] P3-01 Design note, migration `1765390000000-ShippingCoreAndTracking` (11 tables, up → down → up verified), entities, shipment status helper (history + outbox + order sync)
- [x] P3-02 Courier adapter contract, Delhivery adapter (real API shapes), sandbox adapter (default outside production)
- [x] P3-03 4×6 platform label PDF (Code 128) + ZPL, bulk merged PDF, manifest PDF — no new dependency
- [x] P3-04 Shipments API: list (12 spec tabs, all §6.2 filters, cursor, CSV export), record, create with expected charges + serviceability check, label, bulk actions, cancel, change courier, packages, mark delivered / lost, convert RTO, re-attempt
- [x] P3-05 Manifests (one open per location + courier + day, add/remove, close via adapter) and pickups (request, cancel, tabs)
- [x] P3-06 Web: shipments list, shipment record (stepper, 8 tabs, action dialogs), ship from order record, manifests, pickups
- [x] P4-01 Delhivery + generic status maps → our status + ClickPost code + 17 NDR buckets; webhook `/v1/webhooks/in/:courier/:connectionId`
- [x] P4-02 Tracking ingestion (dedupe, ordered transitions, forward-fill, POD, attempts, EDD, delayed/stuck), hourly poller, refresh-tracking, dev simulator
- [x] P4-03 Customer notifications (WhatsApp/email/SMS policy, marketplace skip, one per trigger) + log
- [x] P4-04 Public branded tracking page `/track/:slug/:ref` (no PII beyond city, 60/min/IP) + tracking page settings
- [x] P4-05 ClickPost-style shipping dashboard (`GET /v1/shipping/dashboard` + `/orders` control tower): status tiles, delivered/RTO/NDR/first-attempt/on-time %, daily milestones, courier scorecard, zone/state/payment splits, NDR reasons, pickup aging, exceptions, orders funnel
- [x] P4-06 Web: tracking board, notifications log, tracking page settings, public tracking page
- [x] P4-07 Demo data `npm run seed:shipments -w order-management-service` (117 shipments over 30 days)

Verified 11 Dec: backend 388 tests (61 suites), oms-domain 280, web 60; typecheck + lint clean; tenant-leak check 32 endpoints, 0 leaks (P4 endpoints not yet in the script); live end to end on local Postgres (create → label → manifest → close → pickup → scans → delivered/RTO, webhook replay deduped); screens checked in headless Chrome.

Gaps left open: live Delhivery untested (no staging account; NSL codes from public docs); one shared `COURIER_WEBHOOK_TOKEN`; notifications are queued to notification-service which only logs (no WhatsApp BSP / SES yet); no `delayed` notification trigger; invoice no is a placeholder until P9; package update flags weight variance but does not re-label/re-quote; cancel after manifest close leaves order packed and manifest count unchanged; courier's own label ignored (platform label always); tracking events not partitioned; rate limiter per process.

Later phases' tasks: see the live tracker sheet (https://claude.ai/artifact/1YZgrZCU5rs183qjrpn9tU) and the phase plan doc (https://claude.ai/artifact/Dc53H7wmfWvhDWeGodZxVL).

## Phase 1 notes (10 Dec 2026)

Verified: backend 201 unit tests, oms-domain 209, web 42; typecheck, lint, prettier clean; 7 new migrations run → revert → run on local Postgres; live smoke of every endpoint; tenant leak check `npm run check:tenant-leak -w order-management-service` (20 endpoints, 0 leaks); outbox dispatcher publishes to Bull queues.

Spec / ClickPost gaps left open on purpose (picked up in the named phase):

- Excel import needs an xlsx dependency approval (P1-11 is CSV only; reader registry ready).
- Full India Post pincode master (~19k rows) needs a data source; 169 hand-compiled pincodes seeded.
- `CUSTOMER_HASH_PEPPER` must be set for production before real data (changing it later breaks customer matching).
- Return window fixed at 7 days until order settings (P9). Locations are an OMS stub until WMS owns them.
- Not built yet: phone reveal, @mentions, customer merge/blocklist, channel write-back of edits, auto-holds from risk (P9), timeline sources for courier/WMS/notifications (P3–P4), queue consumers and dead-letter replay screen.
- ~~Orders list does not return a line count yet (Items column shows —).~~ Fixed 10 Dec: list returns `lineCount` / `unitCount`.

## Decisions

- Web routes stay `/orders/...` (decided 9 Dec 2026).
- ClickPost parity: shipment statuses carry ClickPost unified status codes; NDR reasons follow ClickPost's 17 NDR buckets (P6-02).

### Client answers (Suraj Palled, 11 Dec 2026)

1. Excel (.xlsx) upload for order import and rate cards: **approved**. Library choice still to pick (new dependency).
2. Pincode master: **use India Post's public list**.
3. Rate cards differ per company: each brand keeps its own rate card per courier partner, updated separately (fits our per-tenant, per-courier-account versioned rate cards; needs Excel upload).
4. Courier test login: client did not understand the ask — re-explained (Delhivery API token + client name from the brand's Delhivery account manager or panel).
5. Pickup locations: each brand gives its own registered warehouse addresses.

Implication: the platform serves several brands; each brand = one organisation (tenant) with its own courier accounts, rate cards and pickup locations.

### Still open

- Excel parsing library (approved by client 11 Dec; pick the package).
- Spec 0 document; Delhivery sandbox; WhatsApp BSP + SES; Shopify dev store; Amazon SP-API app; WMS and Accounting contracts.

## ClickPost features found outside the spec (backlog, decide later)

COD-to-prepaid conversion and pre-dispatch COD confirmation calls; customer self-service order edit before dispatch; preferred delivery location from the tracking page; middle-mile hub scans; partial delivery and partial RTO; exchange-first returns; WhatsApp opt-in per shipment; POD PDF and manual POD upload; pre-assigned AWB upload; async report exports; audit log of daily shipment counts.
