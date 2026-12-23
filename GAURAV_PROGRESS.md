# Gaurav — progress

Personal work log for Gaurav Shukla. Task IDs match the live tracker (https://claude.ai/artifact/4YnzG8Fbf2KzbbWazCCLb8). Team-wide status stays in `PROGRESS.md`.

Last updated: 2026-12-14 · **Status: Phases 1–6 built and committed on `gaurav-feat` (not pushed); Phases 5 + 6 validated on localhost 14 Dec (24/24 live checks pass); client UI redesign (shell + orders list) done 14 Dec; all pushed to `origin/gaurav-feat` 14 Dec · next Phase 7 (returns, RTO, refunds)** · Branch: `gaurav-feat` · Rule: backend and frontend go in separate PRs

> **24 Dec 2026:** Phases 1–10 built. P9 (risk + COD verification, expected values, GST invoicing, all §8.8 settings) and P10 (channels, listings, inventory sync, ops dashboard, 17 reports, public API keys, webhooks out, permissions) are on `gaurav-p9-backend`, uncommitted. Modules 11–16 below now have backend + screens. Open: live channel / courier / BSP accounts, permissions enforcement with real token claims, acceptance e2e, pilot sign-off. Details: `docs/order-management/TRACKER.md`.

## ClickPost parity — core modules vs. what we have (checked 14 Dec 2026)

Source: spec §1 parity checklist (Build Spec 1 p.1–3) + ClickPost's public product (courier integrations, allocation, tracking, NDR, returns, COD, analytics). Legend: ✅ built · 🔨 building today · 🖥️ screen only (sample rows, no backend) · ⬜ not started.

| #   | ClickPost core module                                       | Spec §        | Our phase  | Status today                                                                                                                                     |
| --- | ----------------------------------------------------------- | ------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Order intake: one list, manual / CSV / API orders           | §5, §9        | P1         | ✅ create, list, cancel, CSV import, stats · ✅ status tabs + counts, bulk actions, saved views, import v2 with mapping                          |
| 2   | Order status machine + timeline + audit                     | §4, §9, §12   | P1         | ✅ 12-state machine, history + outbox (P1-03) · ✅ timeline, notes, tags, holds, edits, event dispatcher                                         |
| 3   | Master data: pickup locations, SKUs, pincodes, customers    | §7.5, §9, §13 | P1         | ✅ locations, SKUs, pincode master (169 seeded), customers with masked PII                                                                       |
| 4   | Courier integrations (Delhivery, Bluedart, Xpressbees…)     | §8.4, §13     | P2, P3, P8 | ✅ courier accounts, encrypted credentials, aggregators + sub-couriers · ⬜ live connectors (P3 Delhivery, P8 rest)                              |
| 5   | Rate cards + rate calculator                                | §8.5          | P2         | ✅ versioned rate cards, slab grid, CSV import, rate calculator (hand-verified)                                                                  |
| 6   | Serviceability by pincode / payment mode / weight           | §8.6          | P2         | ✅ coverage per courier/mode, CSV import, lookup, block/prefer overrides, coverage report                                                        |
| 7   | Courier allocation rules engine (cost, SLA, performance)    | §6.1, §8.7    | P5         | ✅ warehouse + courier allocation, rule engine (priority list / strategy / 60-40 split), simulation, decision log, scorecard (14 Dec)            |
| 8   | Shipment creation: AWB, label, pickup, manifest             | §6.2–6.4      | P3         | ✅ shipments, AWB (Delhivery sandbox), 4×6 PDF/ZPL labels, manifests, pickups, bulk actions (11 Dec)                                             |
| 9   | Unified tracking + branded tracking page + notifications    | §6.5          | P4         | ✅ webhook + poll + status maps, branded public page, notification log (WhatsApp/SES not connected) (11 Dec)                                     |
| 10  | NDR management (17 ClickPost buckets, WhatsApp, re-attempt) | §7.1          | P6         | ✅ NDR cases from tracking, WhatsApp prompt + replies, courier action push + ack, auto-RTO rules, workbench + record (14 Dec; BSP not connected) |
| 11  | Returns + reverse pickup + QC + refunds                     | §7.2, §7.4    | P7         | 🖥️ screens · ⬜ backend (return status machine ✅)                                                                                               |
| 12  | RTO handling                                                | §7.3          | P7         | 🖥️ screen · ⬜ backend                                                                                                                           |
| 13  | COD visibility per AWB, courier invoice data                | §1, §6.6      | P9         | ⬜                                                                                                                                               |
| 14  | SLA tracking (processing, pickup, delivery, NDR response)   | §10           | P5         | ✅ process-by / ship-by / promise stamping, 5-min breach job, breaches desk, cut-offs, dashboard cards (14 Dec)                                  |
| 15  | Analytics: courier performance, ops dashboard, reports      | §7.6, §15     | P10        | ✅ ClickPost-style shipping control tower + courier scorecard (11 Dec) · ⬜ reports                                                              |
| 16  | Channels (Shopify, Amazon, Flipkart…) + inventory sync      | §8.1–8.3, §13 | P10        | 🖥️ screens · ⬜ connectors                                                                                                                       |

**Coverage on 14 Dec (after Phases 1–6):** 11 of 16 ClickPost modules have working backend + screens (adds shipments, tracking + notifications, allocation, NDR, SLA); returns/RTO (P7), COD visibility (P9), channels (P10) and reports remain. Replica effort done ≈ 77% (P1–P6 64.5 of 83.5 estimated days for P1–P8).

**Coverage on 10 Dec (after Phase 2):** 6 of 16 ClickPost modules have working backend + screens (order intake, status spine, master data/customers, courier accounts, rate cards + calculator, serviceability); 9 are screens with sample data only; analytics has the basic dashboard. Replica effort done ≈ 37% (P1 20 + P2 11 of 83.5 estimated days).

> **9 Dec update:** the M0–M13 milestones below were replaced by a **10-phase plan** that covers the whole spec (P1–P8 = ClickPost replica, P9–P10 = rest). Live phase/task tracker: `docs/order-management/TRACKER.md` · sheet https://claude.ai/artifact/1YZgrZCU5rs183qjrpn9tU · phase plan doc https://claude.ai/artifact/Dc53H7wmfWvhDWeGodZxVL. Sections 0–7 stay as background.

---

# MASTER PLAN — OMS: Orders and Shipping (ClickPost replica)

Source: `D2C-OS-Spec-1-OMS-Orders-and-Shipping.pdf` (Suraj, 7 Dec 2026, 50 pages), called **"the spec"** below, with section numbers (§).
Owner: Gaurav (whole Orders + Shipping module). Other developers own the other two modules (WMS and Accounting). The pending two (Reconciliation, Analytics) are picked up later.
**No code until this plan is reviewed.** Each milestone below becomes tracker tasks (G-P11 onwards).

## 0. What we are building, in one paragraph

Every order from every channel lands in one list in one shape (§1). It is risk-checked, confirmed, allocated to a warehouse and a courier by rules, invoiced, labelled, manifested and picked up. It is then tracked across couriers to delivery, NDR, RTO or return, and the customer is notified at each step. ClickPost is the parity reference for everything from **courier onwards**: courier accounts, rate cards, serviceability, allocation, labels/AWB, manifests, pickups, unified tracking, public tracking page, NDR, returns, RTO, COD visibility and courier performance. Unicommerce is the reference for channels, the order desk, invoicing and inventory push. Per the client's instruction **ClickPost parity comes first**. The Unicommerce-side items stay in the plan, but they are scheduled after the shipping core.

## 1. Where we are vs. the spec (gap analysis)

| Area                | Today (repo)                                                                                                               | Spec requires                                                                                                                                                               | Action                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Order statuses      | `new, on_hold, ready_to_ship, courier_assigned, pickup_scheduled, shipped, partially_delivered, delivered, rto, cancelled` | 12-state machine: `received, pending_confirmation, confirmed, on_hold, allocated, packed, shipped, delivered, rto, returned, completed, cancelled` (§4) + line-level status | Migration to the spec's states; status computed by a pure, fully unit-tested function                       |
| Money               | `numeric` amount columns                                                                                                   | `_paise bigint` everywhere (§9)                                                                                                                                             | Migration to paise (convert existing 28 demo orders)                                                        |
| Tenancy             | `organisation_id`                                                                                                          | `tenant_id` + scopes (location, channel, entity) in every query (§14)                                                                                                       | **Keep `organisation_id` as our tenant column** (rename = churn); add scope filters to every repository     |
| Customer            | Name/phone/email inline on order                                                                                           | Customer party + channel identities, masked PII, hashes (§7.5, §14)                                                                                                         | New `customers` area; order keeps snapshot + `customer_party_id`                                            |
| Dedupe              | `(org, channel, order_number)`                                                                                             | `(tenant, channel_id, channel_order_id)`; repeats are diffs (§10)                                                                                                           | Change unique index when channel connections land                                                           |
| History/audit       | none                                                                                                                       | `<table>_status_history` for every status table; audit events (§9, §14)                                                                                                     | Status-machine helper writes history + event on every transition                                            |
| Shipping            | nothing yet                                                                                                                | Everything in §6–§8                                                                                                                                                         | Milestones M2–M7                                                                                            |
| "Spec 0" foundation | **Not in repo, and we do not have the Spec 0 document**                                                                    | Status-machine engine, list engine, event envelope, masters (SKU, location, entity/GSTIN), integration framework, files, settings                                           | **Ask client for Spec 0.** Until then we build minimal versions (see §4 of this plan) so we are not blocked |
| API prefix          | `/orders`                                                                                                                  | `/v1/...` (§11)                                                                                                                                                             | Add global `/v1` prefix in M1 (web client updated in the same milestone)                                    |

What we keep: NestJS service, TypeORM, migrations, CSV import, orders list/record/create screens. These get extended rather than rewritten.

## 2. Code layout inside `order-management-service` (approved pattern: one area = one folder under `src/`)

Mirrors the spec's sub-modules (§3), all inside the existing service. No new services.

```
src/
  orders/        order aggregate, status machine, edits, holds, notes, timeline, import (exists)
  customers/     parties, identities, addresses, blocklist, PII masking
  pricing/       expected values (shipping cost, fees, margin)
  risk/          risk rules, bands, confirmation flow
  allocation/    warehouse + courier allocation, rules, simulation, decision log
  couriers/      courier accounts, rate cards, zones, serviceability, status maps, performance
    adapters/    one folder per courier: delhivery/, xpressbees/, bluedart/, ecom/, dtdc/, shadowfax/, shiprocket/, clickpost/
  shipping/      shipments, packages, labels (PDF/ZPL), manifests, pickups
  tracking/      webhook intake, polling job, event mapping, public tracking page API
  ndr/           NDR cases, contacts, actions, automation
  returns/       returns, reverse pickup, RTO
  refunds/       refund records, approval chain, execution
  invoicing/     numbering series, GST (local until Accounting lands), PDF
  channels/      connections, listings, inventory push, adapters (shopify/, amazon/, flipkart/, file/)
  reports/       report queries for §15
  events/        outbox, publisher, consumers, idempotency
  ports/         interfaces to other modules + stub implementations (WMS, Accounting, Recon)
```

Shared, framework-free logic (status functions, zone/weight/rate math) goes in a new library `app/packages/oms-domain` (libraries only, no server, so this fits the rules). It is unit-tested exhaustively, mirroring the spec's `packages/domain/oms/status.ts`.

## 3. How services talk to each other and keep relations (the "relation" question)

### 3.1 Ownership: who owns which data

| Data                                                                                               | Owner (source of truth)           | Others hold                                               |
| -------------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------- |
| Orders, lines, customers, shipments, tracking, NDR, returns, refunds, rate cards, courier accounts | **order-management-service (us)** | IDs + event snapshots                                     |
| SKUs, locations, stock, reservations, pick/pack, packed weight/photos                              | warehouse-management-service      | OMS stores `sku_id`, `location_id`, `reservation_id` only |
| GST computation, journals, credit notes, IRN/e-way bill                                            | accounting-service                | OMS stores `books_journal_id`, IRN fields                 |
| Fee rules, settlement/COD/courier-invoice matching                                                 | reconciliation-service (later)    | OMS creates `fee_rule_sets` first, hands over (§17)       |
| Users, roles, tokens                                                                               | auth-service                      | every service verifies tokens                             |
| Message delivery (WhatsApp/email/SMS)                                                              | notification-service              | OMS sends "notify" jobs                                   |

**Rule (already in CLAUDE.md): no service reads another service's tables.** Cross-module relations are **ID references (uuid) + a snapshot** of the few fields we display (e.g. SKU title on the order line, `title_snapshot`). They are never foreign keys across databases. Integrity is kept by:

1. **Validate at write time** through a sync call (e.g. "does SKU X exist / is location Y sellable?" → WMS `InventoryQuery`).
2. **Events keep copies fresh** (e.g. `wms.package.packed` updates our package weight).
3. **Reconcile jobs** (hourly) catch drift. Example: an order is allocated but WMS has no reservation → an exception lands in the queue.

### 3.2 Two channels, used for different things

| When                                                             | Channel                                          | Example                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Need an answer **now** to continue the request                   | **Sync HTTP** via typed clients (`src/clients/`) | `InventoryQuery.available`, `InventoryCommand.reserve`, `TaxService.computeGst`, `FeeRulesQuery`      |
| Tell others **something happened**; they react in their own time | **Async events** over Redis/Bull                 | `oms.order.allocated` → WMS creates outbound task; `oms.shipment.delivered` → Books posts COD revenue |

Event design (spec §12, adapted to our approved Redis/Bull stack, so no new tooling):

- **Transactional outbox.** The `oms.outbox_events` table is written **in the same DB transaction** as the state change, so an order can never change without its event. A dispatcher job then publishes rows to Redis and marks them sent. This prevents "DB saved but event lost".
- **Fan-out.** Bull queues are point-to-point, so the publisher pushes each event to one queue **per subscribing service** (`wms.events`, `accounting.events`, `recon.events`, `notification.events`). A routing table in `@oms/shared-types` says which event goes to which service.
- **Envelope** (shared-types): `{ event_id, type, version, occurred_at, organisation_id, aggregate_id, aggregate_version, request_id, data }`.
- **Consumers are idempotent** (`processed_events(event_id)` table per service). They also tolerate out-of-order delivery by comparing `aggregate_version`/timestamps, as §12 requires (`delivered` before `picked_up` still applies).
- Retries with backoff, then a **dead-letter queue**, shown on an admin screen.

### 3.3 Contracts so three developers don't block each other

1. Every cross-module interface is written **first** in `@oms/shared-types`: `InventoryQuery`, `InventoryCommand`, `TaxService`, `FeeRulesQuery`, all event payload types, and `CourierAdapter` / `ChannelAdapter`.
2. OMS codes against the interface (`src/ports/`). It ships with a **stub implementation** (§17 of the spec says exactly this: a simple stock table + "Mark packed" button until WMS lands; local GST until Books lands).
3. **Contract tests** in shared-types run against both the stub and the real client, so the real one drops in by flipping an env flag (`WMS_ADAPTER=stub|http`).
4. A 30-minute weekly contract sync with the WMS and Accounting owners. Any change to a shared type goes in its own PR that all three review.

### 3.4 HTTPS / secure transport

| Hop                                  | Today                                   | Plan                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser → platform/API (north-south) | Ingress has **no TLS block**, HTTP only | Add `tls:` to qa/prod ingress + **cert-manager** (Let's Encrypt) issuer; HTTP→HTTPS redirect, HSTS. Add ingress paths `/api/oms` → order-management-service so the browser never calls service ports directly                                                                                                                      |
| Service → service (east-west)        | plain HTTP inside cluster               | **Option A (recommended): Linkerd mesh, automatic mTLS** between every pod, no app code change, cert rotation handled. **Option B:** app-level HTTPS (Nest `httpsOptions` + axios `https.Agent` with internal CA from cert-manager), more code to maintain in 9 services. _Both add tooling → needs sign-off (CLAUDE.md rule 10)._ |
| Service identity                     | user's `Authorization` header forwarded | Add **service tokens** (client-credentials from auth-service, short-lived). Event consumers, cron jobs and webhooks have no user token, so they need their own identity. `ServiceAuthGuard` accepts user or service tokens, with scopes                                                                                            |
| Services → PostgreSQL                | no SSL                                  | `sslmode=require` in qa, `verify-full` in prod (managed DB CA)                                                                                                                                                                                                                                                                     |
| Services → Redis                     | `REDIS_ENABLE_SSL=false`                | `true` in qa/prod (flag already exists)                                                                                                                                                                                                                                                                                            |
| Couriers/channels → our webhooks     | n/a                                     | HTTPS only via ingress; HMAC/signature verification + replay window per provider (§14); IP allow-list where courier offers it                                                                                                                                                                                                      |
| Us → couriers/channels               | n/a                                     | HTTPS only; credentials in a secrets store, never returned by any API (§14)                                                                                                                                                                                                                                                        |
| Local dev                            | HTTP on localhost                       | Stays HTTP (simplest). Optional `mkcert` profile to test HTTPS locally                                                                                                                                                                                                                                                             |

## 4. Foundation we must build ourselves (because Spec 0 is not available)

Kept minimal, and replaceable when Spec 0 arrives:

1. **Status-machine helper:** declare states/transitions/guards. Every transition writes `<x>_status_history`, writes the outbox event and refuses when a guard fails. Used by order, line, shipment, return, NDR and refund.
2. **List query helper:** filters, sort, cursor pagination, facets (status tab counts), and search (pg_trgm).
3. **Event envelope + outbox** (§3.2 above).
4. **Masters stubs:** locations (with address, GSTIN, pincode), SKUs (weight, dims, HSN, cost), and entities/GSTINs. These are owned by WMS/Accounting long-term; OMS has a read-only stub table until their APIs exist.
5. **India pincode master** (state, district, city, lat/lng) from the public dataset, used for zones, distance and address checks.
6. **File storage** (S3/MinIO is already in `.env.example`) for labels, invoices, manifests and return photos.
7. **Settings store**: typed per-organisation settings (§8.8).

## 5. Milestones (order = spec §17, re-ordered for ClickPost-first)

Each milestone ends **usable on staging + demoed**, with backend and frontend in separate PRs. Estimates are in working days for agentic development (Claude does most of the coding, Gaurav reviews and tests). They are realistic, not best-case.

| #       | Milestone                                                                                                                                                                                                     | Spec §               | Depends on                              |              Est. days | Acceptance (spec §16)        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------------------------- | ---------------------: | ---------------------------- |
| **M0**  | Foundation: status-machine helper, outbox + event fan-out, list helper, `/v1`, service tokens, masters stubs, pincode master, file storage, shared-types contracts                                            | §4, §9, §12          | —                                       |                    5–6 | unit + contract tests        |
| **M1**  | Order spine v2: migrate to the 12 states + paise; line statuses; holds, notes, tags, timeline, audit; bulk actions; customers (masked PII); orders list tabs/facets per §5.1; record tabs per §5.2            | §4, §5, §7.5, §9     | M0                                      |                    6–8 | #15 (perms), #16 (leak)      |
| **M2**  | Couriers: accounts, **rate cards** (zones, slabs, COD/fuel/RTO, versioning, Excel import, **rate calculator**), **serviceability** (import, overrides, lookup), status maps seed                              | §8.4–8.6, §9, §10    | M0                                      |                    6–7 | #12 (rate calc part)         |
| **M3**  | Shipping core + **Delhivery adapter** (sandbox): shipments, packages, chargeable/volumetric weight, label PDF+ZPL (courier + uniform 4×6), pickups, manifests, cancel/change courier                          | §6.2–6.4, §13        | M2, Delhivery sandbox creds             |                    7–9 | part of #1                   |
| **M4**  | Tracking: webhook intake (signature, replay), polling job, mapping, POD, delayed/stuck flags, **public tracking page** `/track/...`, customer notifications via notification-service                          | §6.5, §13            | M3                                      |                    5–6 | #14 (idempotent events), #18 |
| **M5**  | Allocation: warehouse allocation via `InventoryCommand.reserve` (stub), **courier allocation rules engine** (conditions → courier/strategy, balanced score), simulation, decision log; expected shipping cost | §6.1, §8.7, §10      | M2, M3                                  |                    6–7 | #5 (split), #6, #12          |
| **M6**  | **NDR workbench** + automation (WhatsApp prompt, auto-action, auto-RTO), `submitNdrAction`, email fallback to courier desk                                                                                    | §7.1, §10            | M4, WhatsApp BSP                        |                    5–6 | #7, #8                       |
| **M7**  | Returns (policy check, reverse pickup by rules in reverse mode, QC from WMS), **RTO**, refunds (approval chain, execution stub), claims to Recon                                                              | §7.2–7.4, §10        | M4, M5                                  |                    7–8 | #9, #10, #17                 |
| **M8**  | Remaining couriers: Xpressbees, Bluedart, Ecom Express, DTDC, Shadowfax + **Shiprocket and ClickPost as aggregators** (sub-couriers)                                                                          | §13                  | M3 adapter interface; creds per courier | 8–10 (parallel agents) | fixture tests per courier    |
| **M9**  | Risk + confirmation (rules, bands, WhatsApp Confirm/Cancel, timeouts), expected values (fees, margin)                                                                                                         | §10                  | M1, M2                                  |                    5–6 | #2 (partially)               |
| **M10** | Invoicing: gapless series, local GST (CGST/SGST vs IGST), PDF template, IRN/e-way hooks → Accounting                                                                                                          | §6.6, §10            | M1, Accounting contract                 |                    5–6 | #1 invoice, #11              |
| **M11** | Channels: Shopify end-to-end (OAuth, webhooks HMAC, dedupe/diff, listing mapping, exceptions, write-back), then Amazon SP-API, Flipkart, file-based portals                                                   | §8.1–8.2, §13        | M1, store/seller access                 |                  12–15 | #1, #2, #3, #4, #14          |
| **M12** | Inventory push to channels, channel settings, **ops dashboard** §7.6, **reports** §15, webhooks out + public API scopes                                                                                       | §7.6, §8.3, §11, §15 | M11, WMS `stock.changed`                |                   8–10 | #13                          |
| **M13** | Acceptance suite (all 18 scenarios in `tests/e2e/oms`), perf test 50k orders/day, runbooks, parity walk-through with client                                                                                   | §16, §17             | all                                     |                    5–7 | sign-off                     |

**ClickPost replica = M0 → M8** (about **55–67 working days ≈ 11–13 weeks**).
**Full spec parity (adds Unicommerce side M9–M13)** comes to about **90–110 working days ≈ 18–22 weeks** for one developer with agents.
The biggest risk to dates is **external access, not coding**: courier sandbox accounts, Shopify dev store, Amazon SP-API app approval (can take weeks), Flipkart seller API, WhatsApp BSP template approval and GSP access. **Request all of these in week 1.**

## 6. How we finish this with agentic development

### 6.1 Loop for every milestone

1. **Spec slice → design note**: `docs/order-management/NN-<milestone>.md` with tables, endpoints, state transitions and acceptance tests copied from the spec. Claude drafts it and Gaurav approves it (no code yet).
2. **Plan**: a Plan agent produces the file-by-file task list. Gaurav approves.
3. **Build in parallel worktrees**: backend agent (`gaurav-feat-mX-api`), frontend agent (`gaurav-feat-mX-web`), and one agent per courier adapter in M8. Each follows `.claude/skills/*` (development, schema, test, react).
4. **Test**: unit tests for pure logic (status, rate math, zones, allocation scoring) with every combination, fixture tests for every courier/channel payload (`tests/fixtures/couriers/<courier>/`, no live calls), e2e against local Postgres/Redis, and a headless-browser check of screens.
5. **Review**: `/code-review` on the diff, fix, then human review by Gaurav.
6. **PR → `development`**, demo on staging, tick tracker + this file + `PROGRESS.md`.

### 6.2 What agents can do vs. what needs a human

| Agents can do fully (≈80–85% of the work)                                                                                                              | Agents can do with human input                                                                                                                      | Humans only                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migrations, entities, APIs, validation, status machines, rules engines, rate math, adapters against fixtures, label/invoice PDFs, screens, tests, docs | Courier/channel adapters against **live sandboxes** (needs creds), Excel rate-card mapping from real courier files, WhatsApp templates, perf tuning | Getting credentials/accounts, client decisions, GST/legal correctness sign-off, merges to `main`, parity walk-through with the client's ops head |

Honest assessment: **the whole spec is buildable this way.** The parts that cannot be finished by agents alone are the third-party access steps and client sign-offs. Those are the critical path, so they start on day 1.

## 7. Decisions needed before / during M0

- [ ] **Spec 0 (Platform Foundation) document**: do we get it? If not, approve our minimal foundation (§4 above).
- [ ] East-west HTTPS: **Linkerd mTLS (recommended)** vs app-level HTTPS. Plus cert-manager for ingress TLS. Both are new tooling → sign-off.
- [ ] Confirm ClickPost-first order (M2–M8 before channels/invoicing).
- [ ] Confirm the other two developers' modules are WMS and Accounting, and agree on the contract owners for `InventoryQuery/Command` and `TaxService`.
- [ ] Courier sandbox accounts: Delhivery first, then Xpressbees, Bluedart, Ecom, DTDC, Shadowfax, Shiprocket, ClickPost.
- [ ] WhatsApp BSP provider + email (SES) for notifications.
- [ ] OK to migrate existing order statuses/money columns (28 demo orders get converted).
- [ ] Old open decisions below (split shipments → spec says yes; auto-RTO → spec makes it configurable per brand).

## 8. Next step (once this plan is approved)

Superseded: Phase 1 design note is `docs/order-management/03-phase-1-foundation-and-order-spine.md` (done 9 Dec). Next: P1-03 status history + outbox.

---

## Done

### Foundation (1–4 Dec)

| ID    | Task                                         | Completed  | Where                                             |
| ----- | -------------------------------------------- | ---------- | ------------------------------------------------- |
| G-D1  | Monorepo foundation and tooling              | 2026-12-01 | root workspace, Turborepo, TS/Prettier/ESLint     |
| G-D2  | CI/CD pipeline and security gates            | 2026-12-01 | `.github/workflows/`, `docs/runbooks/ci-gates.md` |
| G-D3  | Infrastructure: local stack and Kubernetes   | 2026-12-01 | `infra/docker`, `infra/base`, `infra/overlays`    |
| G-D4  | Shared platform services                     | 2026-12-01 | auth, notification, cron-scheduler, log-tracer    |
| G-D5  | Shared libraries and mobile app skeleton     | 2026-12-01 | `app/packages/*`, Flutter skeleton                |
| G-D6  | Git branching and team workflow              | 2026-12-04 | `development` + personal branches                 |
| G-D7  | Architecture restructure into 5 core modules | 2026-12-04 | PR #1                                             |
| G-D8  | Unified web application (platform-web)       | 2026-12-04 | `app/frontend/platform-web`                       |
| G-D9  | Service start-up fixes and E2E verification  | 2026-12-04 | all 9 services boot and answer `/health`          |
| G-D10 | Container security hardening                 | 2026-12-04 | k8s securityContext, unprivileged nginx           |
| G-D11 | Project documentation and roadmap            | 2026-12-04 | `CLAUDE.md`, `PROGRESS.md`, `TASKS.md`            |

### Sprint 1 (4–6 Dec)

| ID   | Task                                         | Completed  | Where                                                                                      |
| ---- | -------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------ |
| G-P1 | Merge PR #1 into main and sync team branches | 2026-12-04 | `main`, `development`, `gaurav-feat` re-synced to `551812b` on 2026-12-06                  |
| G-P2 | OMS spec part 1: entities and statuses       | 2026-12-06 | `docs/order-management/01-entities-and-statuses.md`                                        |
| G-P3 | OMS spec part 2: end-to-end flow             | 2026-12-06 | `docs/order-management/02-end-to-end-flow.md`                                              |
| G-P4 | Order and line-item database tables          | 2026-12-06 | `order-management-service/src/orders/entities/`, `src/database/migrations/1765008000000-*` |
| G-P5 | Login and roles design note                  | 2026-12-06 | `docs/platform/login-and-roles.md`                                                         |

### Sprint 2 (7–9 Dec)

| ID    | Task                                                    | Completed  | Where                                                                                         |
| ----- | ------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| G-P6  | Order intake API: create, list, view, cancel (backend)  | 2026-12-06 | `order-management-service/src/orders/` — PR #3 (merged)                                       |
| G-P8  | Create order and order detail screens (frontend)        | 2026-12-06 | `platform-web/src/orders/` — PR #4 (merged)                                                   |
| G-P7  | Bulk order import from CSV + order stats API (backend)  | 2026-12-06 | `order-management-service/src/orders/import/`, `GET /orders/stats` — PR #5 (merged)           |
| G-P9  | CSV order upload screen (frontend)                      | 2026-12-06 | `platform-web/src/orders/ImportOrdersPage.tsx` — PR #6 (open, on hold)                        |
| G-P10 | Orders dashboard, app shell, all-orders page (frontend) | 2026-12-06 | `platform-web/src/layout/`, `DashboardPage.tsx`, `OrdersListPage.tsx` — PR #6 (open, on hold) |

G-P4 verified: build, typecheck, lint, unit tests pass; migration runs, reverts and re-runs against local PostgreSQL.

### Phase 1 — foundation, order spine, all module screens (from 9 Dec)

| ID    | Task                                                         | Completed  | Where                                                                                                             |
| ----- | ------------------------------------------------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| P1-01 | Phase 1 design note                                          | 2026-12-09 | `docs/order-management/03-phase-1-foundation-and-order-spine.md`                                                  |
| P1-02 | Status machine library (order 12, shipment 14, return 12)    | 2026-12-09 | `app/packages/oms-domain` (209 tests; ClickPost status codes on shipments)                                        |
| P1-05 | Migration to the spec order model (statuses, paise, qty\_\*) | 2026-12-09 | `order-management-service/src/database/migrations/1765280000000-OrderSpineV2.ts`; service, import and web updated |
| P1-12 | Web navigation for the full OMS module map                   | 2026-12-09 | `platform-web/src/layout/AppShell.tsx` (routes stay `/orders`)                                                    |
| P1-18 | All 18 module screens with spec layout + sample rows         | 2026-12-09 | `platform-web/src/oms/` (`VITE_SAMPLE_DATA` toggles sample rows)                                                  |
| —     | `prestart:dev` startup fix in all 9 backend services         | 2026-12-09 | each `app/backend/*/package.json`                                                                                 |
| —     | Demo order seed (60 orders, re-run safe)                     | 2026-12-09 | `npm run seed:demo -w order-management-service` → 89 orders locally                                               |

Not committed yet (about 50 files). Suggested commits: startup fix · oms-domain + design note · backend migration · web changes.

### Phase 1 — 10 Dec (all 19 tasks built)

| Task     | What                                                                                                  | Where                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| P1-03    | Status change + history row + outbox event in one transaction                                         | `src/orders/status/order-status.ts`, migration `1765366400000`            |
| P1-04    | Event envelope, outbox dispatcher → Bull queues per consumer, retries, dead letter                    | `@oms/shared-types` `events.ts`, `src/outbox/`, migration `1765370300000` |
| P1-06    | `/v1` prefix, list helper (cursor, sort, status-tab facets), trigram search                           | `src/common/list/`, migration `1765370000000`                             |
| P1-07    | Confirm / hold / release / cancel / complete + bulk (≤ 1,000), holds table                            | `orders.controller.ts`, `src/orders/holds/`, migration `1765370100000`    |
| P1-08    | Notes, tags, merged timeline                                                                          | `src/orders/record/`, migration `1765370200000`                           |
| P1-09    | Locations, SKUs, pincode master (169 seeded)                                                          | `src/master-data/`, migration `1765370400000`, `npm run seed:master`      |
| P1-10    | Customers with hashed + masked phone/email, linked on order create                                    | `src/customers/`, migration `1765370500000`                               |
| P1-11    | Import v2: column mapping (Shopify/Amazon/Unicommerce), preview, job, errors file                     | `src/orders/import/`, migration `1765370600000`                           |
| P1-13–15 | Orders list v2, order record v2 (9 tabs, action bar), create v2, import wizard, exceptions, customers | `platform-web/src/orders/`                                                |
| P1-16    | Tenant leak check (20 endpoints, 0 leaks), status combination tests                                   | `npm run check:tenant-leak -w order-management-service`                   |
| P1-17    | 16 sub-module folders with list endpoints                                                             | `src/shipments/`, `src/ndr/`, … `src/oms-modules.module.ts`               |
| P1-19    | Edit header / lines / shipping address with version check; exceptions queue                           | `src/orders/record/`                                                      |

Demo data: `npm run seed:lifecycle -w order-management-service` moves demo orders through confirm / hold / cancel / notes / exceptions via the real API (now 32 received, 26 confirmed, 14 on hold, 20 cancelled, 7 exceptions).
Found and fixed during live testing: Shopify "Payment Method = Shopify Payments" was rejected by import v2; now read as prepaid.
Open items and spec gaps: see "Phase 1 notes" in `docs/order-management/TRACKER.md`.

### Phase 2 — couriers, rate cards, serviceability (started 10 Dec)

Design note `docs/order-management/04-phase-2-couriers-rates-serviceability.md` (P2-01 done); tasks P2-01…P2-10 in `TRACKER.md`. Built in parallel: zone engine + rate calculator in `@oms/oms-domain` (P2-02/03), courier accounts with encrypted credentials + rate cards + `/v1/shipping/rates` (P2-04/05/06), serviceability with overrides and coverage (P2-07), web courier screens + calculator + courier options on the order record (P2-08), demo couriers seed (P2-09).
Also fixed the Phase 1 gap: orders list now returns `lineCount` / `unitCount` (Items column).

**Phase 2 result (10 Dec):** all 10 tasks built and verified — see "Phase 2 tasks" in `TRACKER.md` for checks and open gaps. Try it: Courier accounts, Rate cards, Rate calculator, Serviceability in the sidebar; "Courier options" on any order. Live quote check: Delhi→Mumbai 1.2 kg COD ₹1,500 on Delhivery = ₹211.79, same as by hand. Fixed during integration: aggregator parent (Shiprocket) was quoted with "no coverage" (now only its child couriers quote); service now refuses to start in production without `COURIER_CREDENTIALS_KEY`.

### Phases 3–6 (11–14 Dec)

- **P3 + P4 (11 Dec):** shipments, Delhivery adapter + sandbox, labels, manifests, pickups, tracking ingest/webhook/poller, notifications, public tracking page, control tower. Design note `05-phase-3-4-shipping-tracking.md`.
- **P5 (13–14 Dec):** allocation + SLA. The 13 Dec VS Code session wrote most of it and hung before wiring; 14 Dec: allocation module + controllers, rules service (CRUD, versions, simulation), courier performance, stock stand-in, hooks (cancel releases stock, auto-allocate on confirm, address re-check, shipment creation allocates through the engine), web contract fixes (SLA summary, rule outcomes). Design note `06-phase-5-allocation-sla.md`. Open: C1 label-failure fallback, unit specs for the allocation services.
- **P6 (14 Dec):** NDR management — `ndr_cases` / `ndr_contacts` / `ndr_case_events`, cases opened and closed from tracking, WhatsApp prompt with buttons + inbound replies, desk actions (call log, re-attempt, update address, RTO, mark fake, courier ack, assign, note, close, bulk), courier push via `CourierAdapter.submitNdrAction` (Delhivery NDR API + sandbox; email to the courier NDR desk otherwise), automation (no reply → desk, M attempts / K days → RTO, refused rule), NDR analysis, NDR settings, workbench + record + settings screens, shipment record NDR tab, dashboard card. Design note `07-phase-6-ndr.md`. Acceptance §16.7 and §16.8 (to RTO delivered) run live.
- Checks 14 Dec: typecheck 16/16, lint 13/13; tests oms-domain 336, backend 441, web 69; tenant-leak 46 endpoints, 0 leaks. **Nothing committed** — Gaurav validates on localhost first.

### Phase 7 (18 Dec)

- **P7 returns, RTO, refunds, customers (ClickPost parity).** Design note `08-phase-7-returns-rto-refunds-customers.md`; migration `1765430000000-ReturnsRtoRefundsCustomers` (run → revert → run verified).
- Domain: return policy check + refund proposal (window per channel, non-returnable SKUs, allowed reasons, reverse-shipping deduction for customer-side reasons, restocking %, order discount pro-rated, capped at refundable) and refund machine + approval chain (0 / 1 / 2 approvers by amount). oms-domain 357 tests.
- Returns: create (customer / desk / marketplace; policy 422 or desk override with note), list with tabs, record, approve (editable proposal) / reject / close / note / claim; reverse pickup = `direction = 'reverse'` shipment (ClickPost RVP) booked through the courier adapters, cheapest reverse-capable courier first; reverse scans drive the return (picked up → in transit → received) and never the order; receipt updates line `qty_returned` (order → `returned` only when everything is back); QC per item (restock / refurbish / scrap). WMS stand-ins: mark received, grade.
- Refunds: gateway (sandbox adapter until the client picks a gateway), bank transfer (CSV for the Books payment run + mark paid with UTR), store credit (customer ledger), marketplace (recorded); maker-checker approvals (`x-user-id` until login); return refund never runs before receipt unless refund-on-pickup for `trusted` customers; prepaid cancellation creates a refund automatically.
- RTO tracker: case per RTO shipment with expected arrival (courier RTO TAT), receive with disposition, lost-in-RTO claim draft after expected + 7 days (hourly job), backfill for older RTOs.
- Customers v2: blocklist (COD / all → new orders held `customer_blocklisted`), consent, notes, tags, audited reveal, addresses with quality score + serviceability, orders / returns / RTO tabs, store-credit ledger, maker-checker merge.
- Reverse shipments excluded from the shipments list, control tower, SLA, NDR and courier performance.
- Checks: backend 444 tests, lint + typecheck clean (16/16), tenant-leak 71 checks 0 leaks; live acceptance 1 (return → pickup → receive → QC → refund → refunded → closed), 2 (override), 3 (two approvers), 6 (cancel refund), 7 (RTO), 8 (blocklist hold), 9 (merge) run on localhost.
- Seed: `npm run seed:returns -w order-management-service` (service running).

### Phase 8 (18 Dec)

- **P8 all couriers and aggregators.** Design note `09-phase-8-couriers-aggregators.md`; migration `1765440000000-CourierHealthAndAwbPool` (run → revert → run).
- Shared layer: courier HTTP (timeouts, safe retries, secret redaction), registry picks the live adapter for any provider with credentials (aggregator children use the parent's), connection health (ok / degraded / down → `platform.connection.health_changed`), `POST /courier-accounts/:id/test-connection`, AWB pool, status maps by scan-code prefix.
- Connectors: Delhivery (waybill pre-fetch, e-way bill), Xpressbees, Ecom Express (AWB pool per PPD/COD/REV), Bluedart (30-char address lines), DTDC (their label PDF), Shadowfax, Shiprocket (token cache, sub-courier from child), ClickPost (CP unified codes). Forward + reverse, cancel, track, webhook, NDR where the courier has an API (email desk otherwise).
- Fixes: aggregator webhooks reach child-account shipments; webhooks use the courier's real parser even in sandbox; NDR case reason is always our bucket (raw courier reason kept); date-only courier timestamps; ClickPost "order placed / AWB registered / pickup pending" no longer step back.
- Web: courier accounts "Test connection" (live) + health badge.
- Checks: backend 899 tests, web 325, lint + typecheck clean, tenant-leak 71 / 0. **No live courier calls yet** — needs the client's sandbox accounts; code tables for Xpressbees / Ecom / Bluedart are the main risk.

### Start here next session

1. Start: `brew services start postgresql@18 redis`, `npm run start:dev -w order-management-service`, `npm run dev -w platform-web`. Web http://localhost:3000.
2. ✅ Phases 5 + 6 validated on localhost 14 Dec (live run: allocate / deallocate / simulate / cancel-releases-stock / SLA, shipment → NDR → WhatsApp reply → desk actions → RTO → automation; results in the OMS Feature Map sheet https://claude.ai/artifact/2KbEuH1nybgqM7XL94h3LL, tab "P5-P6 Test"). Next: push `gaurav-feat` and raise the PRs into `development` (backend / frontend separately).
3. New DB: `migration:run`, `seed:master`, `seed:demo`, `backfill:customers`, `seed:lifecycle`, `seed:couriers`, then with the service running `seed:shipments`, `seed:allocation`, `seed:ndr`, `seed:returns`.
4. Phases 7 + 8 built 18 Dec (see above). Next: Phase 9 — risk, expected values, invoicing, settings (§6.6, §8.8, §10).
5. Still needed from the client: WhatsApp BSP + SES, Delhivery staging token, courier NDR desk emails per courier, production secrets, first pilot brand.

## Tested (2026-12-06)

Everything below was run locally against PostgreSQL 18 + Redis with all 10 apps up.

| Area                                                                                       | How it was tested                                                                                                                              | Result |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Orders API (create, list/search/filter, view, cancel)                                      | 14 unit tests + live requests: create 201, repeat channel id 200, invalid 400 with field errors, other organisation 404, cancel, re-cancel 409 | Pass   |
| CSV import API + template                                                                  | 6 unit tests + live: template import 2 created, re-import 2 duplicates, bad rows per-line errors, bad header 400                               | Pass   |
| Stats API (dashboard figures)                                                              | Live against seeded data (28 orders, 14 days)                                                                                                  | Pass   |
| Database migration                                                                         | run → revert → run on local Postgres                                                                                                           | Pass   |
| Web: dashboard, all orders, create order, order detail + cancel, import CSV, system health | 23 Vitest tests + every page checked in headless Chrome at 1366 px and 1920 px                                                                 | Pass   |
| Create order with phone typed as `+91 98765 43210` / `098765-43210`                        | Found failing (400) during manual testing; fixed in the form (normalised to 10 digits, plain-language errors, scroll to errors)                | Fixed  |
| Dashboard empty space on wide screens                                                      | Found in review; content now full-width, redesigned KPIs, chart toggle, quick actions                                                          | Fixed  |

Backend totals: 20 tests. Frontend totals: 23 tests. typecheck, lint, build and prettier clean.

## On hold — client review first

- **Do not push or merge** further changes until the client has seen the demo. Decision to push/merge comes after.
- Already on GitHub: PR #6 (frontend) is **open, not merged**; its last commit `eed6c53` (phone fix + dashboard redesign) was pushed just before the hold. Leave PR #6 unmerged until the decision.
- Not pushed: this progress-file update (local only).
- 9 Dec, end of day: all app services stopped. Demo data (89 orders, migrated to the spec model) is kept in the local database.

### Re-run for the demo (when asked)

1. `cd ~/oms-management && npm run dev` — starts all 9 services and the web app.
2. Wait ~30 s, open http://localhost:3000 → Orders dashboard (28 demo orders already in the database).
3. Demo flow: Dashboard → All orders (search/filter, open an order) → Create order (live totals, then cancel it) → Import CSV (`~/Desktop/osm-demo/` valid file, re-upload for duplicates, error file) → System health.
4. `order-management-service/.env` (local, git-ignored) keeps `AUTH_DISABLED=true` so no login is needed locally.

## Pending

### Waiting on others

- [ ] Client sign-off on OMS spec parts 1–2 (send `docs/order-management/`).
- [ ] Align the shipment status table in spec part 1 with Satyam's final list (S-P1) and status mapping (S-P2).
- [ ] Check Nisha's courier partner model (N-P1) and NDR reasons (N-P4) against spec part 1 sections 5 and 7.
- [x] PR #2 (Sprint 1 docs + tables) and PR #3 (order intake API) merged into `development`.
- [x] PR #4 (orders screens) merged.
- [x] PR #5 (CSV import + stats, backend) merged.
- [ ] PR #6 (dashboard + import screens, frontend) — **on hold** until client review.
- [ ] Align the all-orders page (`/orders/all`) with Nisha's N-P5 list layout.
- [ ] Restyle the orders screens to the new design when it is shared.

### Open decisions (from the spec docs)

- [ ] Split shipments in Step 1, or one shipment per order?
- [ ] `on_hold` reasons: fixed list or free text?
- [ ] Auto-RTO deadline for NDR cases (proposed 48 h).
- [ ] Retention period for raw channel payloads.
- [ ] SSO (Google Workspace) needed? Mandatory 2FA for Owner/Admin? PIN login for warehouse staff?
- [ ] Trivy KSV-0056 deployer RBAC exception (carried over from PR #1).

### Next work (backlog, not yet assigned in the tracker)

- [ ] Rest of B-1: channel order sync (Shopify/Amazon — roadmap step 4).
- [ ] B-14 Real authentication and roles build — from the G-P5 design.
- [ ] Shipment, tracking-event and NDR tables (spec part 1 sections 3, 4, 6, 7) once the spec is signed off.
- [ ] Assign owners and dates for the next sprint; add the Design section to the tracker.

### Demo (local)

- Web: http://localhost:3000 → Orders dashboard (start with `npm run dev` first). 28 demo orders seeded for the dev organisation over the last 14 days (2 cancelled).
- Demo CSVs: `~/Desktop/osm-demo/demo-orders-valid.csv` (3 orders) and `demo-orders-with-errors.csv` (1 valid, 2 with errors).
