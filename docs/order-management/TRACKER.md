# OMS ClickPost replica — phase tracker

Source: `D2C-OS-Spec-1-OMS-Orders-and-Shipping.pdf` (Build Spec 1, 7 Dec 2026). Phases 1–8 = ClickPost replica; 9–10 complete the spec.
Status: `[ ]` to do · `[~]` in progress · `[x]` done. Tick tasks here as they merge.

| Phase | Name                                           | Spec §                       | Est. days | Target end  | Status                                     |
| ----- | ---------------------------------------------- | ---------------------------- | --------: | ----------- | ------------------------------------------ |
| P1    | Foundation, order spine and all module screens | §3–5, §9, §12                |        20 | 5 Jan 2027  | Built 10 Dec 2026 (19/19), awaiting review |
| P2    | Couriers, rate cards, serviceability           | §8.4–8.6                     |        11 | 20 Jan 2027 | Built 10 Dec 2026 (10/10), awaiting review |
| P3    | Shipping core and Delhivery                    | §6.2–6.4, §13                |      11.5 | 5 Feb 2027  | Built 11 Dec 2026, awaiting review         |
| P4    | Tracking and notifications                     | §6.5                         |       6.5 | 16 Feb 2027 | Built 11 Dec 2026, awaiting review         |
| P5    | Allocation and SLA                             | §6.1, §8.7, §10              |         9 | 1 Mar 2027  | Built 14 Dec 2026 (C1 + unit tests open)   |
| P6    | NDR management                                 | §7.1                         |       6.5 | 10 Mar 2027 | Built 14 Dec 2026, awaiting review         |
| P7    | Returns, RTO, refunds, customers               | §7.2–7.5                     |       9.5 | 24 Mar 2027 | Built 18 Dec 2026, merged (PR #38, #39)    |
| P8    | All couriers and aggregators                   | §13                          |       9.5 | 7 Apr 2027  | Built 18 Dec 2026 (live runs need sandboxes) |
| P9    | Risk, expected values, invoicing, settings     | §6.6, §8.8, §10              |        10 | 21 Apr 2027 | Built 23 Dec 2026, awaiting review         |
| P10   | Channels, dashboard, reports, API, sign-off    | §7.6, §8.1–8.3, §11, §14–§17 |      27.5 | 31 May 2027 | Built 24 Dec 2026 (sign-off items open)    |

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

## Phase 5 tasks (started 13 Dec 2026)

Design note and API contract: `06-phase-5-allocation-sla.md`.

- [x] P5-01 Design note + migrations `1765410000000-Allocation`, `1765410100000-SlaAndOrderSettings` (up → down → up)
- [x] P5-02 Domain: rule matching, balanced scoring with lane prior, location ranking, chargeable weight, SLA clock (business hours, holidays, cut-offs)
- [x] P5-03 WMS stand-in: `InventoryPort` + stub stock/reservations
- [x] P5-04 Allocation API: options panel, allocate (override reason), deallocate, assign courier, split, decision log, bulk, auto-allocate on confirm
- [x] P5-05 Allocation rules: CRUD, reorder, versions, simulation (last 30 days, cost difference)
- [x] P5-06 Courier performance by courier / lane
- [x] P5-07 Settings persistence (allocation + SLA sections), SLA definitions, location calendars and cut-offs
- [x] P5-08 SLA stamping (process_by, ship_by, promise), 5-minute breach job, breaches desk + resolve, summary; orders list SLA filter/sort
- [x] P5-09 Web: allocation panel + dialogs + decision log + SLA strip, list SLA column/filter/bulk allocate, rules + simulate, performance, settings, SLA desk, dashboard cards, stock stand-in
- [~] P5-11 Spec cross-check additions A1–A13 + ClickPost C1–C3 (bulk allocate/assign, change ship-from, cancel releases stock, address re-check, channel rules by state/SKU, courier value/dimension limits, courier at pack, short-pick, scorecard metrics, SLA grouping/ageing/at-risk, label-failure fallback, weighted split, breach event) — see design note addendum
- [~] P5-10 Seeds (`seed:allocation`, `seed:sla`), tests, tenant-leak check, live end-to-end

Verified 14 Dec: migrations `1765410000000` down → up on local Postgres; backend 433 tests (69 suites), oms-domain 336, web 67; typecheck + lint clean; tenant-leak 44 endpoints, 0 leaks; live: bulk allocate 5/5, deallocate releases stock, override without reason → 400, cancel of an allocated order releases stock, simulation over 30 days (109 orders, 59 changed, −₹1,554). `seed:sla` folded into `seed:allocation`.

Open in Phase 5: C1 label-failure fallback (`labelFailureNext` / `recordLabelFallback` exist, not called from the label path); no unit specs for `allocation.service.ts` / `allocation-rules.service.ts`; allocation panel and dialogs not yet clicked through in a browser; orders allocated before Phase 5 (via shipment creation) have no `allocations` row, so deallocate refuses them (409).

## Phase 10 tasks (started 23 Dec 2026)

Design note: `11-phase-10-channels-dashboard-reports-api.md`.

- [x] P10-01 Design note + task list
- [x] P10-02 Channels backend: connections, `ChannelAdapter`, Shopify / Amazon / Flipkart / file-portal / sandbox adapters + fixtures, webhook ingest with signature + replay check, diff updates, write-back
- [x] P10-03 Listings + mapping (suggestions, bulk CSV map, unmapped exceptions release) and inventory push (buffer, cap, debounce, hourly, FBA/FBF skip, push log)
- [x] P10-04 Operations dashboard endpoint (§7.6 cards with filter links)
- [x] P10-05 Reports (§15, 16 reports + invoice register) with group-by, filters, comparison, CSV export
- [x] P10-06 Public API keys + `/v1/public/*`, outbound webhooks (signed, retried, delivery log)
- [x] P10-07 Permissions (§14 codes, guard, scopes, role templates) behind `OMS_PERMISSIONS=enforce`
- [x] P10-08 Web: channels, listings, inventory sync, dashboard, reports, API keys + webhooks, roles
- [x] P10-09 Seed: channel connections, listings, push log, report-ready history
- [~] P10-10 Acceptance e2e (§16, fixture-runnable scenarios), tenant-leak, parity checklist status

Verified 24 Dec (localhost, fixtures + sandbox channel; no live channel calls): backend 1,037 tests / 96 suites, oms-domain 417, web 347; lint + typecheck clean; tenant-leak 105 checks 0 leaks. Shopify fixture webhook with real HMAC → one order (repeat = duplicate, bad signature 401, stale 409); update webhook applied as a diff; unmapped SKU held then released by bulk map; inventory push (available − buffer, capped) logged; Myntra CSV upload; all 17 reports run with previous-period comparison + CSV; dashboard 9 cards with links; API key → `POST /v1/public/orders` (idempotent), webhook delivered signed from the outbox. `seed:p10` adds 2 sandbox connections, 10 channel orders, 59 listings (3 unmapped), an API key and a paused webhook.

Open: live Shopify / Amazon SP-API / Flipkart runs need the client's apps and keys (roadmap step 4); `OMS_PERMISSIONS=enforce` not yet exercised live (needs auth-service to issue `perms` / `role` / scope claims; unit-tested); scopes applied to the orders list only (shipments, invoices, dashboard, exports still to do); confirm / cancel write-back to channels not wired (ship + AWB is); an unmapped channel order that auto-confirmed is held with reason `other` (cleaner hook in order create pending); §16 acceptance scenarios not yet automated as an e2e suite; 50,000-orders/day performance test and pilot-brand parity sign-off are staging / client steps; report PDF / Excel export and email scheduling belong to the shared report viewer.

## Phase 9 tasks (started 23 Dec 2026)

Design note: `10-phase-9-risk-expected-values-invoicing-settings.md`. Branch `gaurav-p9-backend`.

- [x] P9-01 Design note + task list
- [x] P9-02 Migration: `risk_evaluations`, `invoice_series`, `invoices`, `invoice_lines`, `box_presets`, `channel_fee_rules`; line `expected_*` columns; order `invoice_id`, pincode `tier`
- [x] P9-03 `@oms/oms-domain`: risk scoring + address quality (0–1), GST split + round-off, expected values (pure, exhaustive tests)
- [x] P9-04 Settings: all twelve §8.8 sections editable with typed DTOs; hold / cancel reason catalogues; box presets CRUD
- [x] P9-05 Risk backend: evaluate on create / edit, bands → auto-confirm / WhatsApp confirm / call desk, COD limits, confirmation reply, timeouts in the 5-min job, `GET /orders/:id/risk`
- [x] P9-06 Expected values backend (`pricing/`): per line + order, recompute on change, `GET /orders/:id/expected-values`
- [x] P9-07 Invoicing backend: gapless series, issue at dispatch / confirmation, GST local, A4 PDF (immutable), label gets the number, B2B / e-invoice / e-way flags, events
- [x] P9-08 Seed: demo GSTINs + series, box presets, fee rules, risk-spread demo orders (low / medium / high), invoiced shipments
- [x] P9-09 Web: settings screens for every group, risk badge + reasons + confirm desk, expected values block, invoices list + record tab + PDF, box presets
- [x] P9-10 Tests: domain specs, service specs, tenant-leak, localhost checks

Verified 23 Dec (localhost): oms-domain 417 tests; P9 backend suites 138; web 335; tenant-leak 82 checks 0 leaks; `seed:p9` creates every risk outcome (auto-confirm 0/15, desk review 35, WhatsApp confirm 50/60, call desk 75, COD-limit hold) and invoices `WH/26-27/0000x`; WhatsApp reply confirms an order live.

Open: WhatsApp BSP not connected (prompts queued, notification-service logs only); GST / IRN / e-way bill computed or flagged locally until Books is interlinked (step 3); fee rules are an OMS stand-in until Recon; invoice and order totals tax charges at 0% (matches order totals today); margin visibility is not role-gated until P10 permissions.

## Phase 8 tasks (started 18 Dec 2026)

Design note: `09-phase-8-couriers-aggregators.md`. Branch `gaurav-feat`.

- [x] P8-01 Design note + task list
- [x] P8-02 Shared adapter HTTP layer (timeouts, retries, redaction, `CourierApiError`), registry picks the live adapter for any provider with credentials, connection health + `platform.connection.health_changed`
- [x] P8-03 Delhivery extras: bulk waybill pre-fetch (AWB pool table + top-up job), e-way bill fields, reverse pickup payload
- [x] P8-04 Xpressbees adapter (B2C / B2B tokens, create, label, track, webhook, NDR) + status map + fixtures
- [x] P8-05 Ecom Express adapter (AWB pool per mode, manifest, label, track, NDR) + status map + fixtures
- [x] P8-06 Bluedart adapter (waybill, strict address format, push / pull tracking, email NDR) + status map + fixtures
- [x] P8-07 DTDC adapter (consignment booking, their label PDF, pull tracking, email NDR) + status map + fixtures
- [x] P8-08 Shadowfax adapter (order create, label, webhook, NDR) + status map + fixtures
- [x] P8-09 Shiprocket aggregator (token login, order, AWB assign with sub-courier, label, pickup, manifest, webhook, NDR) + status map + fixtures
- [x] P8-10 ClickPost aggregator (order create, label, webhook, NDR) + status map + fixtures
- [x] P8-11 Web: credential forms per provider, connection test + health on courier accounts, sub-courier on shipments
- [x] P8-12 Tests: parser / payload specs per courier from fixtures, tenant-leak, live runs where the client gives sandbox accounts

Verified 18 Dec (fixtures, no live courier calls): backend 899 tests (adapters + status maps 196+), lint + typecheck clean, tenant-leak 71 checks 0 leaks; Shiprocket webhook sample parsed on localhost in sandbox mode.

Open before go-live: live runs need each courier's staging / sandbox account (none yet). Code tables most at risk: Xpressbees and Ecom Express status / NDR codes (docs not reachable — from memory), Bluedart numeric scan codes; endpoints to confirm are listed in each adapter's header. ClickPost NDR endpoint unverified; ClickPost cancel / track need child accounts (`cp_id:account_code`). Shiprocket docs not reachable — endpoints from published examples.

## Phase 7 tasks (started 18 Dec 2026)

Design note and API contract: `08-phase-7-returns-rto-refunds-customers.md`. Branch `gaurav-feat`.

- [x] P7-01 Design note + migration `1765430000000-ReturnsRtoRefundsCustomers` (returns, return_items, return_events, refunds, refund_approvals, refund_events, rto_cases, customer credit ledger, merge requests, customer events; shipments `direction` + `return_id`; customers blocklist/consent/credit)
- [x] P7-02 `@oms/oms-domain`: return policy check + refund proposal (pure, exhaustive tests), refund machine, return reasons
- [x] P7-03 Returns backend: create (customer / desk / marketplace), policy-check endpoint, list with tabs + facets, record, approve / reject / close / note, timeline, events
- [x] P7-04 Reverse pickups: shipment `direction`, reverse allocation (reverse-capable couriers, reverse rate), schedule / cancel pickup, reverse tracking → return machine, reverse shipments skip order sync / NDR / SLA
- [x] P7-05 Receipt + QC (WMS stand-ins): mark received, grade per item, `qty_returned`, order `returned` when fully returned, claim for missing / damaged
- [x] P7-06 Refunds backend: records, approval chain by amount (refund_approvals), execute per source (sandbox gateway adapter, bank-transfer export + mark paid, store credit ledger, marketplace), retry, bulk approve; return → refund_pending → refunded
- [x] P7-07 RTO: rto_cases from shipment transitions, expected arrival from courier RTO TAT, receive with disposition, lost-in-RTO claim draft job, RTO list + summary
- [x] P7-08 Customers v2: blocklist (COD / all) + order hold hook, consent, notes, tags, reveal (audited), addresses with quality + serviceability, orders / returns / RTO tabs, credit ledger, merge with maker-checker
- [x] P7-09 Hooks + settings: prepaid cancellation refund, editable `returns` / `refunds` / `rto` settings sections
- [x] P7-10 Web: returns list + record + create return, RTO list + record, refunds queue + record, customers list v2 + record, settings pages, order record actions and tabs, dashboard cards
- [x] P7-11 Seeds `seed:returns`, unit tests, tenant-leak for new endpoints, live acceptance 1–11 from the design note

## Phase 6 tasks (built 14 Dec 2026)

Design note and API contract: `07-phase-6-ndr.md`.

- [x] P6-01 Design note + migration `1765420000000-NdrManagement` (`ndr_cases`, `ndr_contacts`, `ndr_case_events`; down → up verified)
- [x] P6-02 Cases from tracking: open on failed attempt, attempts counted on the open case, closed on delivered / RTO / lost; `oms.shipment.ndr_raised`; backfill for shipments already in NDR
- [x] P6-03 Customer contact: WhatsApp prompt with buttons + context id, inbound replies (`POST /ndr/inbound`), call log with outcomes, marketplace orders never messaged (§7.5)
- [x] P6-04 Courier side: `CourierAdapter.submitNdrAction` (Delhivery NDR API `RE-ATTEMPT` / `DEFER_DLV` / `EDIT_DETAILS`; sandbox acks), NDR-desk email fallback, courier ack, `oms.shipment.ndr_actioned`
- [x] P6-05 Desk actions: re-attempt (date, instructions, slot), update address (order address updated + audited), RTO, mark fake (dispute + re-attempt), assign, note, close, bulk (prompt / re-attempt / RTO / assign)
- [x] P6-06 Automation: prompt on raise, reply → action, no reply in N h → desk, M attempts / K days → RTO, refused → RTO rule; 5-minute job (`NDR_JOB`); NDR settings section
- [x] P6-07 Reports: `/ndr/summary` (tabs, age buckets, reasons, couriers, attempts, response rate, time to action, NDR → delivered, RTO saved, fake-attempt rate)
- [x] P6-08 Web: workbench (tiles, 8 tabs, filters, bulk), NDR record (actions, attempts, contact log, timeline, simulate reply in dev), NDR settings, shipment record NDR tab, dashboard card
- [x] P6-09 Seeds `seed:ndr`, rules unit tests, tenant-leak (46 endpoints), live acceptance §16.7 and §16.8

Verified 14 Dec: typecheck + lint clean; oms-domain 336, backend 441, web 69 tests; live: prompt → "Deliver tomorrow" → re-attempt accepted → delivered → `delivered_after_ndr`; no reply 5 h → desk → re-attempt → second failure → auto RTO (limit 2) → RTO delivered; call log with new address updates the order; mark fake; 409 on final cases; 404 for another brand.

Gaps left open: WhatsApp BSP not connected (prompts queued to notification-service, which only logs; replies via `/ndr/inbound` or "Simulate reply"); Delhivery NDR API untested live (public docs shapes); RTO at Delhivery goes by desk email; courier NDR desk emails not configured (`settings.ndr.courierNdrEmails`); no unit specs for `NdrService` (rules covered, flows verified live); self-serve NDR page on the tracking page, IVR, courier escalation matrix and automatic fake-attempt detection are backlog (ClickPost-only / spec Phase 2); permission guard `oms.ndr.*` waits for auth (P10).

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

COD-to-prepaid conversion and pre-dispatch COD confirmation calls; customer self-service order edit before dispatch; preferred delivery location from the tracking page; middle-mile hub scans; partial delivery and partial RTO; exchange-first returns; WhatsApp opt-in per shipment; POD PDF and manual POD upload; pre-assigned AWB upload; async report exports; audit log of daily shipment counts; courier daily capacity cap per pickup location; EDD API for storefront/checkout; courier holiday calendar in delivery promise.
