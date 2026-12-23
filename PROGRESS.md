# Progress

Session handoff file. **Read this after `CLAUDE.md` at the start of every session; update it at the end.**

## Where we are

- **Current step:** Step 1 (build like reference), **Order Management (Clickpost-style)** first.
- **Current state (24 Dec 2026):** Order Management Phases 1–10 built. P1–P8 merged into `development`; **P9 (risk, expected values, invoicing, settings) and P10 (channels, listings, inventory sync, dashboard, reports, public API, webhooks, permissions) built on `gaurav-p9-backend`, not committed yet**. Courier and channel connectors are verified against fixtures / sandbox only.
- **Current plan:** ClickPost replica in 10 phases — `docs/order-management/TRACKER.md` (all 10 built; P10 sign-off items open). Design notes `10-phase-9-…md`, `11-phase-10-…md`.
- **Next action:** review P9 + P10, split into backend and web commits / PRs into `development`; then the open items in TRACKER (P10-10 acceptance e2e, scopes beyond the orders list, channel confirm/cancel write-back). Pending from client: sandbox / staging logins for each courier (Delhivery, Xpressbees, Ecom, Bluedart, DTDC, Shadowfax, Shiprocket, ClickPost), payment gateway choice, WhatsApp BSP + SES, production secrets, first pilot brand.

## Session log — 23–24 Dec 2026 (Gaurav, OMS P9 + P10)

- Branch `gaurav-p9-backend` from `gaurav-feat`. Built in parallel (domain + risk + settings by hand; invoicing, pricing, channels, dashboard/reports, public API/permissions and both web passes by agents in the same tree).
- New migrations: `1765450000000-RiskPricingInvoicing`, `1765460000000-ChannelsListingsInventory`, `1765470000000-ApiKeysWebhooksRoles` (all run locally). New seeds: `seed:p9`, `seed:p10` (both in `npm run dev` first-run list; re-run safe).
- Checks: backend 1,037 tests, oms-domain 417, web 347, lint + typecheck clean, tenant-leak 105 / 0.
- Open questions for the client: Shopify / Amazon / Flipkart app credentials; WhatsApp BSP; whether invoices should tax shipping / COD charges (today 0%, matching order totals); who issues `perms` / scope claims in the auth token.

## Module status

| Module                             | Owner  | Branch        | Plan                                                          | Current phase    | Status                                                                                       |
| ---------------------------------- | ------ | ------------- | ------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------- |
| Order Management (Clickpost)       | Gaurav | `gaurav-feat` | `docs/order-management/`, `GAURAV_PROGRESS.md`                | Step 1 build     | In progress (see session log)                                                                |
| Warehouse Management (Unicommerce) | Nisha  | `nisha-feat`  | `task.md` (10 phases), session handoff in `nisha-progress.md` | P8 — Outbound II | P1–P6 done (P6-D5 sign-off open); P7 done 18 Dec, P8 done 19 Dec (both uncommitted); next P9 |
| Accounting (Zoho Books)            | —      | —             | —                                                             | —                | Started by the team; details to be added                                                     |

### Warehouse Management — 10 phases (spec: D2C OS Spec 2 — WMS, 7 Dec 2026)

| #   | Phase                                                                                                           | Status                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Foundation and module shell (DB wiring, schema `wms`, guards, `/warehouse` layout)                              | Done (2026-12-10; PR #23)                                                                                                                     |
| P2  | Warehouse setup (warehouses, zones, bins, bulk create, labels, reason codes, SKU read-model)                    | Done (2026-12-11, PR #23; P2-QA-02 timing test open)                                                                                          |
| P3  | Stock ledger core and the OMS contract (ledger, batches, cost layers, reservations, available query)            | Done (2026-12-11, PR #23; cron wiring, consume, OMS client, load/contract tests open)                                                         |
| P4  | Inventory screens and operations (stock views, ledger screen, holds, adjustments, moves, replenishment, recall) | Done (2026-12-13, `aa4c987`)                                                                                                                  |
| P5  | Inbound (expected receipts, GRN, QC, put-away)                                                                  | Done (2026-12-13, `b44aff4`, `0a87508`; Books consumer for `wms.grn.posted` open — step 3)                                                    |
| P6  | Stations, devices and the floor app (offline handheld PWA at `/floor`)                                          | All tasks done: backend + web 14 Dec; floor PWA (FL-01…06) 18 Dec, browser APIs only (D-07). Open: P6-D5 sign-off                             |
| P7  | Outbound I (ready to pick, waves, pick lists, picking)                                                          | Done (2026-12-18): backend, web, floor, QA-01 (2,000 orders / 6,235 lines released in ≈7 s; target 30 s), dashboard tiles live. Not committed |
| P8  | Outbound II (packing with weight and photo, unpack, manifests, dispatch)                                        | Done (2026-12-19): migration, backend, web, floor pack/dispatch, QA-01 scenarios 4 and 5 (dev-DB suite green). Not committed                  |
| P9  | Returns, cycle counts, transfers, kitting                                                                       | Not started                                                                                                                                   |
| P10 | Valuation, reports, dashboard, acceptance tests, parity sign-off                                                | Not started                                                                                                                                   |

Task checklists per phase: `task.md` section 17. Update this table when a phase finishes.

- **Current state:** Five-module restructure merged into `main` (PR #1, 2026-12-04). Gaurav's Sprint 1 tasks (G-P1…G-P5) done on `gaurav-feat` (2026-12-06): Order Management spec parts 1–2, `orders`/`order_lines` tables + migration, login and roles design note. Other services are still skeletons.
- **Current sprint:** Sprint 1, 4–6 Dec 2026 — 5 small Order Management/platform tasks each for Gaurav, Nisha, Satyam (task IDs `G-P*`, `N-P*`, `S-P*`).
- **Accounting (Books, Satyam, `satyam-feat`):** B0–B3 complete and merged (PRs #7–#20); B4 purchases backend merged (PR #21, warehouse contract in `docs/accounting/16-b4-purchases.md`); B4 screens on `satyam-books-b4-fe`; B5 banking merged (PRs #25, #26); Books UI revamp to the team's 14 Dec design on `satyam-books-ui-revamp` (`docs/accounting/20-books-design.md`) — see `docs/accounting/PROGRESS.md`.
- **Next action:** Finish Sprint 1 by Sun 6 Dec — Order Management spec (entities/statuses, then end-to-end flow for client sign-off), courier partner model/API, pincode serviceability format, standard shipment statuses, allocation rule fields.

## Project tracker (source of truth for tasks, owners, dates)

- **Live sheet:** https://claude.ai/artifact/4YnzG8Fbf2KzbbWazCCLb8 — tabs: **Tasks** (all tasks with owner, status, start, deadline, description, phase), **Summary** (progress by person/module/roadmap), **Daily Updates** (per-day log for sprint tasks).
- Task IDs: `G-D*` done by Gaurav, `G-P*`/`N-P*`/`S-P*` sprint tasks, `B-*` backlog (no owner/dates yet).
- Update the sheet's Status column as work moves; keep `TASKS.md` in step for repo-level tracking.
- Shared with the team and Suraj on 2026-12-04 (access is set in the sheet's Share menu). A Design section (Chaudhary) is planned to be added.

## Service map (after restructure)

| Module / role            | Service                                                            | Port | Came from                                             |
| ------------------------ | ------------------------------------------------------------------ | ---: | ----------------------------------------------------- |
| Order Management         | `order-management-service`                                         | 3002 | `order-api-service`                                   |
| Warehouse Management     | `warehouse-management-service`                                     | 3004 | `inventory-api-service` (+catalog)                    |
| Accounting               | `accounting-service`                                               | 3006 | `payment-api-service`                                 |
| Reconciliation           | `reconciliation-service`                                           | 3010 | new (took `catalog-api-service` slot)                 |
| Analytics & Intelligence | `analytics-service`                                                | 3012 | new                                                   |
| Platform                 | auth 3020, log-tracer 3021, cron-scheduler 3022, notification 3008 |      | unchanged                                             |
| Web shell                | `platform-web`                                                     | 3000 | `oms-ops-web`; `oms-admin-web` removed (now `/admin`) |

## Open questions (need client/lead answers)

1. Reconciliation portal: client still to send the reference product.
2. Customisations per module (step 2): pending from client.
3. Clickpost scope for v1: confirm which features (allocation, NDR, returns, tracking page, EDD) are in the first cut.
4. Step 4 placement: do portal integrations (Amazon, Flipkart, Shiprocket, Shopify) live inside the owning module (orders/couriers in order-management, settlements in reconciliation) or in a separate integration service? Decide before step 4.
5. Persistence for warehouse, reconciliation, analytics: PostgreSQL like the others, or something else for analytics?
6. Dependency vulnerabilities (CI `npm-audit` and `osv-scanner` fail, also on `main` before the restructure): ~65 advisories, fixable only by major upgrades — NestJS 10→12, Vite 5→8, Vitest 2→5, React Router 6→7, TypeORM 0.3→1, Sentry 8→11, typescript-eslint 7→8, rimraf 5→6. Needs approval (hard rule 10) and should be its own PR.

## Session log

### 2026-12-04

- Created branches from `main`: `development`, `gaurav-feat`, `nisha-feat`, `satyam-feat`; pushed to origin.
- Old uncommitted local work on `main` (ops-web dashboard page, package.json edits) was set aside in `git stash` as `stash@{0}` "pre-reset local changes 2026-12-04" — recoverable, not part of the new plan.
- Recorded client plan (5 modules, 6 steps) in `CLAUDE.md`; rewrote `TASKS.md` around it.
- Restructured services to the five-module layout (table above): renamed services/env vars/clients/k8s/compose/workflows, added `reconciliation-service` and `analytics-service`, merged the two web apps into `platform-web` with one route per module.
- Replaced `STATUS.md` with this file.
- Fixed three startup bugs inherited from the scaffold (no backend service could boot before):
  - `pino-http` (peer of `nestjs-pino`) was never installed because `.npmrc` sets `legacy-peer-deps=true`; now an explicit dependency of every backend service.
  - `notifications` Bull queue was registered in `AppModule` but injected from child modules; now registered in `OrdersModule` / `SchedulerModule`.
  - `prebuild` removed `dist` but kept `.tsbuildinfo`, so incremental rebuilds emitted partial output; `prebuild`/`clean` now remove `.tsbuildinfo` too.
- Fixed CI `trivy-config` findings (pre-existing): every k8s deployment now runs non-root with a read-only root filesystem, no privilege escalation, all capabilities dropped, RuntimeDefault seccomp and an `emptyDir` at `/tmp`. Containers listen on 8080 (non-root cannot bind 80); Services still expose 80, so in-cluster URLs are unchanged. `platform-web` uses `nginxinc/nginx-unprivileged` and writes `env.js` to `/tmp`.
- Verified: build, typecheck, lint, tests, prettier pass; all 9 backend services boot and answer `/health`; `ping-dependency` and order `ping-chain` (HTTP + Redis queue) succeed.
- PR #1 (`development` → `main`) merged. CI still reports pre-existing `npm-audit`/`osv-scanner` failures (open question 6) and one `trivy-config` finding: KSV-0056 on the deployer RBAC role, which needs create/update on Services/Ingresses for `kubectl apply -k`. Pending decision: tighten the role (drop delete and pod writes) and record a reviewed `.trivyignore` exception.
- Created the live project tracker (link above) with 12 completed tasks, the Sprint 1 plan (15 tasks, deadlines 4–6 Dec) and the 23-item backlog; shared with the team.

### 2026-12-06 — Gaurav Sprint 1 (G-P2…G-P5)

- Synced: `main` (local was 3 behind origin), `development` and `gaurav-feat` all fast-forwarded to `551812b` (PR #1 merge) and pushed. Created `gaurav-development-phase-1` from `gaurav-feat`. `nisha-feat`/`satyam-feat` remotes have no commits beyond main yet.
- **G-P2** `docs/order-management/01-entities-and-statuses.md`: order, order line, shipment, shipment line, courier partner (ref N-P1), tracking event, NDR case; order status list + transitions; draft standard shipment statuses (to align with S-P1).
- **G-P3** `docs/order-management/02-end-to-end-flow.md`: intake → validation/hold → allocation → AWB/manifest/pickup → tracking → delivered / NDR → RTO, exceptions, client sign-off checklist.
- **G-P4** `order-management-service`: `Order`/`OrderLine` TypeORM entities (`src/orders/entities/`), reversible migration `src/database/migrations/1765008000000-CreateOrdersAndOrderLines.ts`, CLI data source `src/database/data-source.ts`, scripts `migration:run|revert|show` (run after `npm run build`, env from the shell). Verified up → down → up against local Postgres 18; migration unit test added.
- **G-P5** `docs/platform/login-and-roles.md`: organisations, users, memberships, roles/permissions (`module:resource:action`), built-in roles, JWT RS256 15 min + rotating refresh 7 days, API keys, JWKS verification in services.
- Open questions are listed at the end of each spec doc (split shipments, hold reasons, auto-RTO deadline, SSO/2FA).

### 2026-12-06 — Gaurav Sprint 2 start (G-P6, G-P8)

- Sprint 2 (7–9 Dec) added to the tracker: G-P6/G-P7 backend, G-P8/G-P9 frontend. Team rule: work on `gaurav-feat`, **backend and frontend in separate PRs**.
- **G-P6** (PR #3, merged): orders API in order-management-service — `POST /orders`, `GET /orders`, `GET /orders/:id`, `POST /orders/:id/cancel`; tenant from `x-organisation-id` header until B-14; validation errors return `errors[]`. See the service README.
- **G-P8** (PR #4): platform-web `/orders` (recent orders), `/orders/new` (create form with live totals), `/orders/:id` (detail + cancel). Web sends `x-organisation-id` from `ORGANISATION_ID` (env.js) / `VITE_ORGANISATION_ID`, default dev tenant `00000000-0000-4000-8000-000000000001`. Basic styling; will be restyled to the new design.
- Local run: order-management-service needs `.env` (copy `.env.example`; `AUTH_DISABLED=true`) and the migration applied (`npm run build -w order-management-service && npm run migration:run -w order-management-service`).

### 2026-12-06 — G-P7, G-P9, dashboard

- **G-P7** (PR #5, backend): `GET /orders/import/template`, `POST /orders/import` (multipart CSV, per-order report, idempotent re-upload), `GET /orders/stats` (dashboard figures). Own CSV parser, no new dependency.
- **G-P9 + dashboard** (frontend PR after #5): app shell with sidebar listing only shipped features (Orders dashboard, All orders, Create order, Import CSV, System health); dashboard with KPIs, orders-per-day chart, payment mix, status breakdown, recent orders; all-orders page with search/filters/pagination in the URL; CSV import page; design tokens with light/dark in `src/styles/app.css` (ready for the new design). Unbuilt modules removed from navigation.
- System health page moved to `/system-health` (`/health` is the static container probe file).

### 2026-12-09 — ClickPost replica phase plan, Phase 1 started

- Read Build Spec 1 (`~/Downloads/D2C-OS-Spec-1-OMS-Orders-and-Shipping.pdf`, 50 pages). Split into 10 phases (P1–P8 = ClickPost replica, P9–P10 = rest of the spec); every §1 parity row mapped to tasks.
- Repo tracker: `docs/order-management/TRACKER.md`. Live sheet (phases, 117 tasks, code changes, spec coverage): https://claude.ai/artifact/1YZgrZCU5rs183qjrpn9tU. Phase plan doc: https://claude.ai/artifact/Dc53H7wmfWvhDWeGodZxVL.
- Phase 1 started: P1-12 + P1-18 done in `platform-web` — sidebar with the full OMS module map; 18 module screens (`src/oms/screens.ts` config, `src/oms/ModuleScreen.tsx`) with spec tabs, columns, filters and actions, empty until their phase. Routes stay under `/orders` (spec says `/oms`: decision open). 27 web tests, typecheck, lint pass. Not committed.
- Local run note: `nest start --watch` failed with `Cannot find module dist/main` because a stale `.tsbuildinfo` survives `deleteOutDir`; deleting it fixed it. Proposed fix: `prestart:dev` that removes `.tsbuildinfo` (not applied).
- Decided: keep `/orders` routes. Added `prestart:dev` (`rimraf dist .tsbuildinfo`) to all 9 backend services; verified the order service restarts cleanly.
- P1-01 done: `docs/order-management/03-phase-1-foundation-and-order-spine.md` (status machines, migration plan with old→new status map, Phase 1 APIs, acceptance).
- P1-02 done: new library `app/packages/oms-domain` (`@oms/oms-domain`): status-machine engine with guards and plain-word refusals, order (12 states), shipment (14, with ClickPost status codes), return (12) machines, `deriveLineStatus`, `deriveOrderStatus`. 209 Jest tests incl. every status × action pair and every 0–3 line combination.
- Read ClickPost public site + API docs (status codes, NDR buckets, API shapes); gaps listed at the end of `TRACKER.md`.
- Demo data: module screens show marked sample rows in development (`src/oms/sample.ts`; `VITE_SAMPLE_DATA=false` or `SAMPLE_DATA` in env.js turns it off/on; off in production builds). 60 more demo orders seeded via `npm run seed:demo -w order-management-service` (re-run safe) → 89 orders.
- P1-05 done: migration `1765280000000-OrderSpineV2` (reversible; up → down → up verified on local Postgres, totals unchanged: ₹3,45,948.96 open / ₹51,288.49 cancelled). Orders: 12 spec statuses (`new`→`received` etc.), money in `_paise bigint`, spec names (`order_no`, `order_date`, `ship_from_location_id`, `channel_raw`, `cancel_note`), new header fields (source, payment_status, priority, B2B/PO, SLA timestamps, risk, tags, exceptions, version…). Lines: `line_no`, `title_snapshot`, `qty_*` quantities, `line_status`, tax split columns, paise. Local DB backup before migrating: scratchpad `oms-before-p1-05.dump` (session-only).
- **API change (breaking):** money in paise everywhere (`totalPaise`, `unitPricePaise`…), `orderNo`/`orderDate`, cancel body is `{ reasonCode, note? }` (catalogue in `CANCEL_REASONS`), cancel runs through the `@oms/oms-domain` status machine (refusal reason returned as 409), optimistic `version`. CSV import file stays in rupees and is converted. Web updated (form still in rupees, converts on send).
- Correction: web typecheck is `npm run typecheck` (`tsc -b`); `tsc --noEmit -p .` in platform-web checks nothing. Real typecheck now clean.
- Checks: backend 25 tests + lint + build; oms-domain 209 tests; web 29 tests + `tsc -b` + lint; live smoke test (create ₹872.64 COD order → cancel → second cancel refused).
- Next: P1-03 status history + outbox (every transition writes history and an event in one transaction), then P1-06 `/v1` + list helper with status-tab counts.

### 2026-12-10 — Phase 1 built (Gaurav)

- 9 Dec work committed locally in 5 commits. Then all remaining Phase 1 tasks (P1-03 … P1-19) built and verified: history + outbox, event dispatcher to Bull queues, `/v1` prefix, list helper with status-tab counts and cursor paging, confirm/hold/release/cancel/complete + bulk, notes/tags/timeline, order edits with version check, exceptions queue, master data (locations, SKUs, 169 pincodes), customers with hashed/masked PII, import v2 (mapping, preview, background job, errors file), 16 sub-module list endpoints, web orders list v2 / order record v2 / create v2 / import wizard / exceptions / customers.
- **API change:** every order-management route is now under `/v1` (`/health` unchanged). Tell Nisha/Satyam.
- 7 new migrations (`1765370000000` … `1765370600000`) verified up → down → up. Seeds: `seed:master`, `backfill:customers`, `seed:lifecycle`. Tenant leak check: `check:tenant-leak` (0 leaks).
- Checks: backend 201 tests, oms-domain 209, web 42; typecheck, lint, prettier clean. Details and open gaps: `docs/order-management/TRACKER.md` "Phase 1 notes", `GAURAV_PROGRESS.md`.

### 2026-12-10 (evening) — Phase 2 built (Gaurav)

- Phase 2 = couriers, rate cards, serviceability (spec §8.4–8.6). Design note `docs/order-management/04-phase-2-couriers-rates-serviceability.md`; tasks P2-01…P2-10 in `docs/order-management/TRACKER.md`.
- **Built and committed locally the same evening (10/10):** zone engine + rate calculator in `@oms/oms-domain`, courier accounts (encrypted credentials, aggregators), versioned rate cards with CSV import, `POST /v1/shipping/rates`, serviceability with overrides and coverage report, web courier accounts / rate cards / rate calculator / serviceability screens, courier options on the order record. Migrations `1765380000000`, `1765380100000`. Demo: `npm run seed:couriers -w order-management-service`. New env: `COURIER_CREDENTIALS_KEY` (required in production).

### 2026-12-16 — Satyam: Books screens in the platform design

- `platform-web` `src/accounting/`: Books restyled to the client design from Orders/Warehouse (card sidebar with groups and icon rail, context bar, breadcrumb, pill controls, dotted status pills, KPI tiles). Screens only; no new dependencies; scoped under `.accounting`.
- **Gaurav / Nisha:** both shells leave out the `/accounting` route; what Books needs at the shell merge is in `docs/accounting/20-books-design.md`.

### 2026-12-13 — Satyam: Accounting B5 screens (B5 banking complete)

- `platform-web` `src/accounting/banking/`: Banking menu with account cards (books vs bank, difference), the account's statement lines with suggestions and a panel for every action (payment, categorise with split and GST, transfer, EMI, match, exclude, unmatch), statement import with preview, reconciliation to ₹0 with report and undo, Bank Rules, Transfers, Loans and EMIs, Banking Settings.
- Details: `docs/accounting/19-b5-screens.md`.
- Verified: 130 web tests, root lint, typecheck, tests and build, Chrome run against the built service.

### 2026-12-13 — Satyam: Accounting B5 banking (backend)

- `accounting-service` `src/banking/`: bank, card, cash and wallet accounts with opening balances; CSV statement import (HDFC, ICICI, generic mapping) with duplicates refused; suggestions (reference 1.0, rule 0.9, amount and date 0.8, amount 0.5); rules that only suggest; match, payment received / made, categorise (split, GST), transfer, loan EMI, exclude, unmatch, bulk; reconciliation to a zero difference that locks what it covers; loans with EMI schedules. Only the last 4 digits of account numbers are stored. Migration `BooksBanking`.
- Details: `docs/accounting/18-b5-banking.md` (ADR-B016). Walk-through: `docs/accounting/try-banking.ps1`.
- Verified: 211 unit and 106 integration tests (14 new, Spec 3 acceptance scenario 8), root lint, typecheck, tests and build, upgrade with data.

### 2026-12-10 — Satyam: Accounting B4 screens (B4 purchases complete)

- `platform-web` `src/accounting/purchases/`: Purchases menu with Expenses, Purchase Orders (receive goods, convert to bill), Goods Received, Bills (three-way match: post accepting differences with a note), Payments Made, Vendor Credits, Payment Runs (approve, bank file, mark paid), Purchase Settings; vendor bank details; bills and unused credit on the vendor's page.
- Details: `docs/accounting/17-b4-screens.md`.
- FYI team: in platform-web, `tsc -p .` checks nothing (references-only `tsconfig.json`); `npm run typecheck` (`tsc -b`) is the real check.
- Verified: 107 web tests, root lint, typecheck, tests and build, Chrome run against the built service.

### 2026-12-10 — Satyam: Accounting B4 purchases (backend)

- `accounting-service` `src/purchases/`: purchase orders, goods received, bills (three-way match, GRNI, price variance, landed cost, TDS), vendor credits, payments made, expenses, payment runs with a bank file; vendor bank details on contacts.
- **Warehouse team:** Books owns POs and receiving (Zoho Books style); the WMS sends goods receipts to `POST /books/purchase-receives` with `source: "wms"` and its GRN id as `externalId` (idempotent), and links items by `wms.skuId`. Contract: `docs/accounting/16-b4-purchases.md`.
- Fix in the GST engine: purchases decide intra/inter-state by the vendor's state.
- Verified: 192 unit and 92 integration tests, root checks, upgrade on a database with data.

### 2026-12-10 — Satyam: Accounting B3e screens (B3 sales complete)

- `platform-web` `src/accounting/documents/`:
  - PDF / Print, Download and Send on invoices, credit notes, estimates, sales orders, challans and payments; sent messages per document;
  - payment reminders card on invoices (stop with a reason, resume); statement of account on customers (PDF, CSV, send);
  - new menu group Documents and messages: Sending Log, Payment Reminders, Message Templates, Import and Export.
- `accounting-service`: exposes `Content-Disposition` to the browser; import problems once each, by CSV column, address included.
- Details: `docs/accounting/15-b3e-screens.md`.
- Verified: 92 web tests, 168 unit and 80 integration tests, root checks, Chrome run against the built service.

### 2026-12-10 — Satyam: Accounting B3e PDFs, statements, sending, reminders, import/export (backend)

- `accounting-service` `src/documents/`:
  - PDFs of invoices, credit notes, estimates, orders, challans and receipts (GST Rule 46 fields);
  - customer statements (screen, PDF, CSV) with ageing;
  - email/WhatsApp through Books' own outbox (queued until the platform notification service delivers), editable templates, sending log;
  - payment reminder rules with a daily run;
  - CSV export of invoices, payments, credit notes, customers, items; CSV import of customers and items with a check before saving.
- New libraries (accounting-service only, root lockfile): `pdfmake`, `papaparse`. ExcelJS turned down (known high vulnerabilities).
- Details: `docs/accounting/14-b3e-documents-messaging.md`.
- Verified: 168 unit and 80 integration tests, root lint/typecheck/test/build, upgrade on a database with data.
- FYI team: `npm audit` shows existing advisories in shared packages (NestJS, Sentry, multer, bull, typeorm, react-router…); B3e adds none.

### 2026-12-10 — Satyam: Accounting B3d screens

- `platform-web`:
  - Sales → Estimates, Sales Orders, Delivery Challans: one list/form/view for the three, with a convert dialog for part invoicing;
  - Sales → Recurring Invoices;
  - invoices show where they came from.
- Details: `docs/accounting/13-b3d-screens.md`.
- Verified: 78 web tests, root checks, browser run against the real service.

### 2026-12-10 — Satyam: Accounting B3d estimates, sales orders, challans, recurring invoices (backend)

- `accounting-service` `src/sales/`:
  - estimates, sales orders and delivery challans (one table, numbered when issued, converted to invoices, orders and challans in part);
  - recurring invoices with a daily scheduler.
- Invoices record where they came from.
- Details: `docs/accounting/12-b3d-sales-documents.md`.
- Verified: 125 unit and 72 integration tests, build, lint, an upgrade on a database with data.

### 2026-12-10 — Satyam: Accounting B3c screens

- `platform-web`:
  - Sales → Payments Received: list, record payment with oldest-first allocation and advance, view with apply/refund/void/undo;
  - Sales → Credit Notes: list, form from an invoice, view;
  - the invoice gets record payment, create credit note, write-off, and its payments and credits.
- Details: `docs/accounting/11-b3c-screens.md`.
- Verified: 67 web tests, root lint/typecheck/test/build, browser run against the real service.

### 2026-12-10 — Satyam: Accounting B3c payments received and credit notes (backend)

- `accounting-service` `src/receivables/`:
  - payments received post on save, with invoice allocation (oldest due first), bank charges, customer TDS and advances;
  - credit notes against an invoice (lines copied, GST reversed, credit put on the invoice) or general credit;
  - apply, refund, undo, void, and invoice write-off.
- Invoice GST/defaults code moved into `src/sales/sales-builder.ts` and shared with credit notes. Details: `docs/accounting/10-b3c-payments-credit-notes.md`.
- Verified:
  - 113 unit tests and 65 integration tests; ledger open items match document balances after every step;
  - build, lint, prettier;
  - upgrade of a database that already holds invoices.

### 2026-12-10 — Satyam: Accounting B3b invoice screens

- `platform-web` Sales → Invoices: list with tab counts, form with customer/item defaults and live GST, view with post (and post anyway over the credit limit), void, clone, mark sent; invoices on the customer page. Details: `docs/accounting/09-b3b-screens.md`.
- Verified: 55 web tests, root lint/typecheck/test/build, browser run against the real service.

### 2026-12-10 — Satyam: Accounting B3b invoices (backend)

- `accounting-service` `src/invoices/`: draft invoices with customer and item defaults, discounts, live GST (B2 engine), posting with gapless numbers and an automatic journal (receivable / sales / output GST / round-off), credit hold and limit checks, locked periods, void (reversal), clone, mark sent, list tabs with counts. Details: `docs/accounting/08-b3b-invoices.md`.
- Verified: 97 unit tests, 57 integration tests, build, lint, prettier.

### 2026-12-10 — Satyam: Accounting B3a screens

- `platform-web` `/accounting`: Items (list, goods/services, HSN/SAC, GST rate, prices, accounts), Sales → Customers and Purchases → Vendors (list with search and filters, form with live GSTIN check, addresses, contact persons, terms, credit limit, vendor TDS/MSME, detail page with deactivate/delete). Details: `docs/accounting/07-b3a-screens.md`.
- Verified: 48 web tests, root lint/typecheck/test/build, browser run against the real service.

### 2026-12-10 — Satyam: Accounting B3a contacts and items (backend)

- `accounting-service` `src/contacts/`: customers and vendors (GST treatment, GSTIN check, place of supply, addresses, terms, credit limit, TDS and MSME details) and items (goods/services, HSN/SAC, tax code, prices, default accounts). `externalRefs` link ids from Order Management / Warehouse later without reading their tables. Details: `docs/accounting/06-b3a-contacts-items.md`.
- Verified: 89 unit tests, 45 integration tests, build, lint, prettier.

### 2026-12-10 — Satyam: Accounting B2 tax screens

- `platform-web` `/accounting/tax/*`: tax calculator (GST and TDS), GST registrations with live GSTIN check, taxes with rate change by date, TDS settings and sections, TDS register with preview and reversal, limits by vendor, lower deduction certificates. Details: `docs/accounting/05-b2-screens.md`.
- Verified: 37 web tests, root lint/typecheck/test/build, browser run against the real service.

### 2026-12-09 — Satyam: Accounting B2 tax engine (backend)

- `accounting-service` `src/tax/`: GST registrations (GSTIN check), versioned tax rates, GST calculator (intra/inter, B2B/B2C/SEZ/export/LUT/RCM, cess, round-off, GSTR-1 table, e-invoice/e-way bill flags), TDS (sections by date, thresholds with catch-up, no-PAN, certificates, register, threshold tracker, settings), TCS (206C(1H), GST TCS). Migration `BooksTaxEngine`. Details: `docs/accounting/04-b2-tax.md`.
- Verified: 80 unit tests (42 tax rules), 34 integration tests, build, lint, prettier.
- Open: CA / Founders Bridge to confirm the tax rule tables (law changed after the spec in a few places).

### 2026-12-09 — Satyam: Accounting B1 screens

- `platform-web` `/accounting` section (Zoho Books Accountant menu): setup, overview, chart of accounts, manual journals, templates, recurring journals, periods and locks, posting exceptions, trial balance, general ledger. Shared UI helpers in `src/shared/`; `accountingClient` with `ACCOUNTING_API_BASE_URL`. Details: `docs/accounting/03-b1-screens.md`.
- Verified: 27 web tests, build, lint, typecheck, browser run against the real service.
- Open: API gateway vs per-service URLs for the one platform; team OK on `src/shared/`.

### 2026-12-09 — Satyam: Accounting (Books) B0 + B1, ledger core

- Client sent the full build specs (Spec 0 Platform Foundation, Spec 1 OMS, Spec 2 WMS, Spec 3 Books, Spec 4 Recon). Satyam owns Spec 3 (Books). Plan, phases B0–B8 and decisions (ADR-B001…B007) in `docs/accounting/README.md`.
- `satyam-feat` was behind `main`; fast-forwarded to `development` (`2bdcdbc`) before starting.
- **B0** in `accounting-service`: schema `books` (own migrations table `books_typeorm_migrations`), forced row-level security on every table keyed by `app.organisation_id` (`OrgContext` sets it per transaction), tenant from `x-organisation-id` like OMS, money as `bigint` paise, gapless numbering, Books-local legal entities.
- **B1** ledger core: D2C chart template (116 accounts incl. all control accounts), journals (draft → posted → reversed) with database-enforced balance/immutability/locked periods, fiscal years and periods with soft close/lock/reopen, posting engine (versioned rules, exceptions, replay, simulation, `*.reversed`), trial balance and general ledger. API and rule format: `docs/accounting/01-ledger-core.md`.
- `@oms/shared-types`: added the `DomainEvent` envelope. `accounting-service` exception filter now returns validation `errors[]` (same as OMS).
- Verified: build, typecheck, lint, prettier, all workspace tests (30 Books unit tests); migration up → down → up on Postgres 16; 18 integration scenarios (`npm run test:int -w accounting-service`, needs `BOOKS_IT_DATABASE_URL` and a non-superuser role) incl. RLS isolation, concurrent numbering and trigger guards; service boots and answers `/books/*`.
- Open (see docs/accounting/README.md): GSP and AA provider choice; approval for Playwright/ExcelJS/CSV parser before B3; permissions once auth issues tokens.
- Next: B2 tax engine (GST, TDS, TCS) with GST registrations, then B3 sales documents. Screens for `/accounting` after the B2 backend.

### Next session — start here

1. Merge PR #4; share spec parts 1–2 with the client for sign-off. Then G-P7 (CSV import API) and G-P9 (CSV upload screen).
2. Align the shipment status table in spec part 1 with S-P1 once Satyam finishes it.
3. Decide the Trivy RBAC exception, then plan the dependency-upgrade PR (S-P5 impact check feeds it).
4. Assign owners and dates to backlog items for the next sprint; add the Design section to the tracker.

### 2026-12-10 — Nisha: Warehouse Management plan

- Read the WMS build spec (D2C OS Spec 2, 42 pp., kept outside git as it is marked Confidential) and the repo after the five-module restructure.
- Wrote the 10-phase plan in `task.md` (section 17), retargeted to `warehouse-management-service` and `platform-web` `/warehouse`, following order-management conventions (TypeORM migrations, `organisation_id` via `x-organisation-id`, no `/v1` prefix).
- Tracking: this file holds project-wide phase status (table above); `nisha-progress.md` holds the per-session handoff for the warehouse work.
- Next: P1 commit 1 — TypeORM wiring and migration 0001 in `warehouse-management-service`.

### 2026-12-10 — Nisha: WMS P1 (foundation and module shell)

- `warehouse-management-service`: TypeORM/pg wiring, migration 0001 (schema `wms` + shared tables, append-only audit), permission + location-scope guard (deny by default), cost-field stripping, error codes, list helper, outbox → Bull `wms-events` relay, FileStore, `/wms/me` + `/wms/system/status`, P1 dev seed (tenant + 9 demo users).
- `@oms/shared-types`: WMS enums, permissions, role map, events.
- `platform-web` `/warehouse`: shell, sidebar, dashboard with live foundation checks, section placeholders, shared UI kit.
- Tests: build/lint/typecheck/test green (41 backend, 34 web); migrations up/down/up verified on Postgres 16. Details in `nisha-progress.md` session 2.
- Next: P2 warehouse setup.

### 2026-12-11 — Nisha: WMS P2 (warehouse setup) + P3 (stock ledger core)

- Migrations 0002 (setup + SKU read-model) and 0003 (batches, partitioned append-only ledger, positions, summary, cost layers, reservations, holds, invariant function).
- P2 APIs + screens: warehouses, zones, bin types, bins (tree, bulk create, CSV import, labels, block/unblock), reason codes, QC checklists, thresholds, SKU catalogue; working location switcher.
- P3: `LedgerService.post()` single door to stock, FIFO cost layers, reservations (no oversell, strict-FEFO pinning), inventory/ledger/batches/available APIs, live dashboard KPIs, OMS contract types in shared-types.
- Full §18 seed through the services (≈60k units, 1,111 bins, 51 SKUs, 120 batches, 150 reservations); invariants healthy.
- Gates green (12/12); backend 55 unit + 12 Postgres integration tests; web 78 tests. Committed on `nisha-feat` (`7bc1838`, `adc7452`, `dd9be33`), merged into `development` via PR #23 (`63863a1`); no teammate review before merge.
- Open: cron-scheduler wiring for partitions/invariants, reservation consume (P7), OMS typed client (with Gaurav), load + contract tests. Next: P4 inventory screens.

1. Start: `brew services start postgresql@18 redis`, then `npm run start:dev -w order-management-service` + `npm run dev -w platform-web`. Web http://localhost:3000. New DB? run `migration:run`, `seed:master`, `seed:demo`, `backfill:customers`, `seed:lifecycle` (all `-w order-management-service`).
2. Phase 1 is committed locally on `gaurav-feat`, not pushed (client demo hold). Push / PR decision pending.
3. Next: Phase 3 — shipping core and Delhivery (§6.2–6.4, §13): shipments, AWB, labels, pickups, manifests. Not started; waiting for go-ahead. Tracker: `docs/order-management/TRACKER.md`. New DB also needs `seed:couriers`.
4. Decisions needed: xlsx library approval; India Post pincode master source; production `CUSTOMER_HASH_PEPPER`.

### 2026-12-11 — Phases 3 + 4 built (Gaurav)

- Gaurav asked for P3 and P4 at once, backend and frontend. Contract: `docs/order-management/05-phase-3-4-shipping-tracking.md`; tasks ticked in `docs/order-management/TRACKER.md`.
- Migration `1765390000000-ShippingCoreAndTracking` (shipments, packages, items, status history, files, manifests, pickups, tracking events, notifications, tracking page settings). Courier adapters (Delhivery real shapes + sandbox), PDF/ZPL labels, shipments/manifests/pickups APIs, tracking ingestion + webhook + poller + simulator, notifications, public tracking API, `/v1/shipping/dashboard`. Web: ClickPost-style control tower at `/orders`, shipments list/record, ship from order, manifests, pickups, tracking board, notifications, tracking page settings, public page `/track/demo/<awb>`.
- New env: `COURIER_SANDBOX` (default true outside production), `DELHIVERY_BASE_URL`, `COURIER_WEBHOOK_TOKEN`, `TRACKING_POLL`. New seed: `npm run seed:shipments -w order-management-service` (needs the service running; `OMS_API_URL` to override).
- Checks: backend 388 tests, oms-domain 280, web 60; typecheck/lint clean; live end-to-end run; screenshots of dashboard, list, record, public page.
- Not committed (waiting for Gaurav's validation). Gaps: see TRACKER "Phase 3 + 4" section.

### 2026-12-11 (evening) — client follow-ups built, everything pushed (Gaurav)

- From Suraj's 11 Dec answers: .xlsx upload for order import and rate cards (in-house reader in `src/common/xlsx`, no new dependency); full India Post pincode seed (`npm run seed:pincodes -w order-management-service`, data in `data/india-post-pincodes.csv.gz`); pickup locations per brand (migration `1765400000000-LocationPickupFields`, Pickup locations page); brand switcher in the header (`VITE_BRANDS`, each brand = one organisation).
- Committed in 3 commits (backend, frontend, docs) and pushed to `origin/gaurav-feat`. Tests not re-run before the push.
- Both live trackers updated: OSM tracker (G-P11…G-P14 + daily updates) and ClickPost phase tracker (P1 done; P2–P4 in progress with the few open items: P2-08 other couriers' status maps, P3-08 WMS stand-in, P3-12 label speed, P4-05 sending needs BSP/SES).
- Local Postgres and Redis stopped (`brew services stop`).

### Next session — start here (12 Dec)

1. Start: `brew services start postgresql@18 redis`; `npm run start:dev -w order-management-service`; `npm run dev -w platform-web`. New DB: `migration:run`, `seed:master`, `seed:demo`, `backfill:customers`, `seed:lifecycle`, `seed:couriers`, then (service running) `seed:shipments`.
2. Run `npm test` and `npm run typecheck` (not re-run after the 11 Dec evening changes), new DB also needs `seed:pincodes` and `migration:run`; then raise the PR into `development`.
3. Next: Phase 5 — allocation and SLA (§6.1, §8.7, §10).
4. Client answers 11 Dec (Suraj): xlsx approved; pincode master = India Post; rate cards per brand per courier (updated separately); pickup addresses come from each brand; Delhivery API login re-explained, waiting. Still needed: Delhivery staging token, WhatsApp BSP + SES, production secrets, first pilot brand.

### 2026-12-14 (00:00–01:00) — Phase 5 wired and verified (Gaurav)

- The 13 Dec VS Code session wrote most of Phase 5 (domain, `AllocationService` + planner, SLA module, web screens, 2 migrations) and hung before wiring it: allocation had no controller/module, so every allocation screen showed sample data, bulk Allocate returned 400, and the dashboard went blank (SLA cards crashed on the real `/sla/summary` shape).
- Added: `src/allocation/allocation.module.ts` + controllers (allocate, deallocate, assign-courier, change-ship-from, split, options, decision log, bulk allocate / allocate_to_location / assign_courier, rules CRUD + reorder + versions + simulate, courier performance by courier/lane/mode, stock-stub + short-pick dev trigger, channel rules), `AllocationRulesService`, `CourierPerformanceService`, `StockStubService`, DTOs. Removed the P1-17 `allocation-rules/` placeholder.
- Hooks: cancel of an Allocated order releases its reservation (A3); confirm runs auto-allocate when on (§8.8); address change re-checks the allocated courier (A4); creating a shipment from a Confirmed order now allocates through the engine (reservation + decision log) instead of jumping straight to Allocated.
- Web: adapters for two contract mismatches between web and API — SLA summary shape (`sla/api.ts normaliseSlaSummary`) and rule outcomes (`couriers[]` on the wire vs `courierAccountIds` / `splits` in the editor, `allocation/api.ts`).
- `npm run seed:allocation -w order-management-service`: adds missing SKUs for open demo orders, stub stock, 3 rules, SLA definitions, cut-offs, allocates confirmed orders. Local DB backup before migrating: scratchpad `oms-before-p5.dump` (session-only).
- Spec audit (all of Build Spec 1 vs code, P1–P6) done; top gaps beyond Phase 5: no permission guard (§14), no Idempotency-Key / partitions / RLS (§9, §11), order timeline lacks courier + notification sources (§16 #18), WhatsApp/SES not connected, no auto pickup scheduler, only Delhivery adapter.
- Not committed.

### 2026-12-14 (01:00–03:00) — Phase 6 NDR built (Gaurav)

- Gaurav asked to start Phase 6 after Phase 5. Contract: `docs/order-management/07-phase-6-ndr.md`; tasks P6-01…P6-09 in `docs/order-management/TRACKER.md`. Backend and web built in parallel against the note.
- Backend (`src/ndr/`): migration `1765420000000-NdrManagement` (`ndr_cases`, `ndr_contacts`, `ndr_case_events`); `NdrService` (cases opened/closed from `TrackingIngestService`, attempts on the open case, WhatsApp prompt + `/ndr/inbound` replies, call log, re-attempt / update address / RTO / mark fake / courier ack / assign / note / close / bulk, NDR summary), `NdrJobService` (5-minute automation, `NDR_JOB`), `ndr-rules.ts` (+ spec). `CourierAdapter.submitNdrAction` (Delhivery NDR API + sandbox). Settings section `ndr` (editable). Reason `fake_attempt_suspected` added. Shipment record Re-attempt / Convert to RTO go through the open case. Events `oms.shipment.ndr_raised` / `ndr_actioned`.
- Web (`src/ndr/`): workbench, NDR record, NDR settings, shipment NDR tab, dashboard "NDR open by age" card (own error boundary).
- Demo: `npm run seed:ndr -w order-management-service` (backfill + NDR scans + a reply, a call and a note). Live run of §16.7 and §16.8 passed (details in TRACKER).
- New env: `NDR_JOB` (default on outside tests), `NDR_JOB_INTERVAL_MS`.
- Checks: typecheck 16/16, lint 13/13, tests oms-domain 336 / backend 441 / web 69, tenant-leak 46 endpoints 0 leaks.
- Not committed — Gaurav validates on localhost first.

### Next session — start here (14 Dec)

1. ✅ Phases 5 + 6 validated 14 Dec (see session below). Push `gaurav-feat` and raise the PRs into `development`.
2. New DB order: `migration:run`, `seed:master`, `seed:demo`, `backfill:customers`, `seed:lifecycle`, `seed:couriers`; with the service running `seed:shipments`, `seed:allocation`, `seed:ndr`.
3. Leftovers: P5 C1 label-failure fallback + allocation service specs; P6 `NdrService` specs; courier NDR desk emails per courier (client).
4. Next phase: Phase 7 — returns, RTO, refunds, customers (§7.2–7.5). Waiting for go-ahead.
5. Client: WhatsApp BSP + SES, Delhivery staging token, production secrets, first pilot brand.

### 2026-12-14 (afternoon) — Phases 5 + 6 validated on localhost (Gaurav)

- Live end-to-end run against local Postgres + Redis, all 10 apps up: 24/24 checks pass. P5: create → confirm → allocation options → allocate → decision log → deallocate/re-allocate → rules simulate (109 orders, 59 change, saves ₹1,554) → scorecard → cancel releases stock → SLA stamps / recompute / breaches / definitions. P6: shipment + label → NDR scan opens case → WhatsApp reply → call log / assign / note → re-attempt → mark fake → courier-ack guard → RTO → automation → workbench counts → NDR settings. Web screens load.
- Client-facing feature map (every section, page, dashboard card, setting, automation, integration, known gaps, pending): https://claude.ai/artifact/2KbEuH1nybgqM7XL94h3LL.
- Known gaps found while mapping screens (not fixed): orders list Courier·AWB column + label/manifest bulk buttons still disabled "Phase 3"; SLA breaches by-group table never sends `groupBy`; exceptions only raise invalid address; C1 label fallback not wired; SLA settings save to sample data when sample mode is on and no definitions exist.
- Local run note: root `npm run dev` calls each backend's `dev` script, which skips the `prestart:dev` cleanup, so a stale `.tsbuildinfo` gives `Cannot find module dist/main`. Workaround: delete `dist` + `.tsbuildinfo` in each backend. Proposed fix: add `predev` with the same cleanup (not applied).
- Switching to `nisha-feat` and running `npm install` there removes the `node_modules/@oms/oms-domain` link; back on `gaurav-feat` run `npm install` (or re-link) before `npm run dev`.

### 2026-12-14 (evening) — client UI design applied to the OMS web app (Gaurav)

- Client shared a target design (orders list). Applied to `platform-web`: new palette (warm paper ground, deep-green ink) in the `app.css` tokens, so every page follows; new app shell (`layout/AppShell.tsx`, `layout/shellIcons.tsx`, `styles/shell.css`): top bar with brand chip, breadcrumbs, ⌘K search, help, notifications, + New; card sidebar with collapsible groups and live counts (All / To confirm / Risky COD / Exceptions / Cancelled, NDR badge); floating module dock (Warehouse, Books, Recon, AI shown disabled until built).
- Orders list rebuilt to the design: work-queue tabs (All, To confirm, Risky COD, Exceptions, Ready to ship, Shipped) on `statusIn`, filter chips, dark bulk bar on selection (Esc clears), columns Order · Customer·pincode · Channel · Items · Amount · Payment · RTO risk · Status · Courier; status pill shows the shipment state once shipped (In transit, NDR, RTO); courier from the shipments list; live footer and density toggle.
- Layout: 248 px sticky sidebar, auto icon rail below 1360 px (person's choice wins), drawer below 960 px; content capped at 1680 px; every page fills the viewport and its last panel stretches to the bottom (no floating empty space); centred empty states; motion (page enter, staggered tiles/rows, animated submenus, bulk bar, hover lift), off under reduced motion.
- Not real yet (shown honestly): RTO risk column is "—" until risk scoring (P9); Risky COD = COD orders awaiting confirmation; Confirm on WhatsApp disabled (BSP + P9). Courier column fetches up to 500 shipments; the orders API should return the courier itself (follow-up).
- Checks: web typecheck, lint, 69/69 tests; screenshots of 32 pages at 1440 px, 1280 px and phone width.
- Pushed `gaurav-feat` (Phases 5 + 6, validation, UI). PR into `development` still to raise.

### 2026-12-13 — Nisha: WMS P4 (inventory screens and operations)

- Migration 0004 `CreateInventoryOperations`: active-hold uniqueness, `wms.position_held()`, `stock_summary.held_qty` (sellable excludes held stock), batch status reason/note, `adjustments` + `adjustment_lines`, `replenishment_rules`, `move_tasks`, document-number sequences. Up/down written; applied to the dev DB.
- Backend (`src/inventory/operations/`): holds (bin/batch/SKU/item), adjustments with Manager/Owner approval chain (thresholds from warehouse profile, personal limit, no self-approval) and ledger posting, moves (tasks + supervisor direct moves, capacity override), min/max replenishment (FEFO from bulk, net of open tasks), batch block/recall/unblock + daily expiry/recall sweep (quarantine moves + write-off draft). Stock-by-bin API, P4 filters on stock/positions/batches, dashboard operations counts.
- Web (`/warehouse/inventory/*`): stock by SKU, stock by bin, batches & expiry, ledger (load more, CSV), reservations, holds, adjustments (inbox, detail, new), moves, replenishment; permission-aware; cost hidden without valuation.
- Seed: Owner demo user, manager approval limit ₹25,000, holds, adjustments at each approval stage, moves, 6 replenishment rules → 3 tasks, one batch recall, expiry sweep. Invariants healthy.
- Tests: backend unit 64, Postgres integration 22 (10 new P4), web vitest 92 (14 new). Bug found by tests and fixed: expiry sweep read `UPDATE … RETURNING` wrongly; ledger "load more" duplicated the first page.
- Open: commit/PR (not done, awaiting go-ahead); migration down not yet exercised on the dev DB; adjustment draft editing UI (API exists); cron-scheduler wiring for the sweep (runs in-process daily).

### 2026-12-13 — Nisha: WMS P5 backend (inbound)

- Migration 0005 `CreateInbound` (expectations, GRNs, QC checks, put-away rules/tasks, files); up/down verified.
- `warehouse-management-service` `src/inbound/`: expected receipts (manual, CSV, Books stub, close short, overdue), GRN lifecycle with excess approval and batch/expiry rules, QC with photos and batch hold, rule-based put-away with overrides and splits; photo upload/download; P5 seed.
- Tests: unit 74, Postgres integration 25 (scenario 2 green). Not committed.
- Next: P5-FE-01 inbound screens + dashboard inbound KPIs. Open: Books consumer for `wms.grn.posted` (step 3), four P5 design decisions listed in `nisha-progress.md` session 5.

### 2026-12-13 — Nisha: WMS P5 inbound screens (P5-FE-01)

- Backend P5 pushed to `nisha-feat` (`b44aff4`, `ccb3535`).
- `platform-web /warehouse/inbound`: expected receipts (form, CSV import), GRN list and record (scan, edit, excess approval, post, labels), QC queue with photo upload, put-away tasks (split, override); Setup → put-away rules; dashboard inbound KPIs and ageing alert; P5 thresholds.
- Backend: dashboard inbound block, profile fields for the P5 thresholds, late arrivals stop being overdue, seed resets document sequences.
- Tests: web 102, backend unit 74, integration 25. P5 ticked in task.md. Screens not committed yet.

### 2026-12-13 — Nisha: WMS P6 backend start (devices, PIN sign-in, hardware)

- `warehouse-management-service` `src/floor/`: devices with one-time QR registration, rotation and revoke;
  floor PIN sign-in with lockout, idle lock and supervisor override; floor role limited to one warehouse;
  stations, printers, scales, box presets. `/floor/*` is authenticated by device token + PIN, never by AUTH_DISABLED.
- Security durations are proposed and await founder approval (see `nisha-progress.md` Session 7, P6-D5).
- Tests: unit 116, e2e 43 (floor 18), build green. Not committed. Next: P6-BE-03.

### 2026-12-14 — Nisha: WMS P6 floor backend + hardware screens; products, users, go-live; platform UI

- P6: floor bootstrap / tasks / claim / release / heartbeat, offline `/floor/sync` (idempotent, ordered per task),
  barcode + GS1 lookup, ZPL / PDF labels and print, print-agent contract; web Devices & hardware and Lookup screens.
- Also: SKU create/edit, product CSV import, Users & roles, opening stock upload with dry run, one platform shell + Home.
- Tests: backend unit 138, e2e 49, web 132; lint, typecheck, build green. Pushed to `nisha-feat`.
- WMS progress: 92 of 142 tasks (≈65%). Blocked: floor PWA on D-07; P6-D5 durations need founder approval.

### 2026-12-14 (evening) — Nisha: client UI design for the warehouse module

- Client design (same look as Order Management): `src/shell/client-design.css`, new `PlatformShell` top bar + **+ New** menu + module dock, warehouse card sidebar (`warehouse/layout/nav.ts`), full-height panels, motion.
- Warehouse dashboard redesigned: stock strip + show all metrics, inbound pipeline, needs-attention list, folded system status.
- Pending warehouse UI done: adjustment draft-edit (`/warehouse/inventory/adjustments/:id/edit`). Fixed the branch's `tsc -b` errors in Stations/Users pages.
- Checks: typecheck, lint, 132/132 web tests; local run against the warehouse API on :3104. Details: `nisha-progress.md` Session 9.

### 2026-12-16 — all branches merged into development, one-command local run (Gaurav)

- Merged `gaurav-feat`, `nisha-feat`, `satyam-feat` (incl. every `satyam-books-*` B1–B5 branch) into `development` and pushed (`028e8ad`); PR #6 closed as merged. Conflicts: App routing, env files, shared-types, HealthPage (kept Gaurav's), PROGRESS.
- One UI: Home (`/`) lists modules; `/orders` keeps Gaurav's AppShell; `/warehouse`, `/accounting`, placeholders keep Nisha's PlatformShell; the module dock in both shells links every module.
- `npm run dev` is now `infra/scripts/local-dev.mjs`: dependencies, `.env` files, Postgres/Redis (Docker or Homebrew), role + database, build + migrations (OMS, WMS, Books), reference seeds, then services, then API seeds and a Books demo company on an empty DB. Old command kept as `npm run dev:services`. `npm run setup` = setup only.
- Fixes: `predev` clears stale `.tsbuildinfo` in every service (`Cannot find module dist/main`); `seed:demo` defaulted to the pre-`/v1` route; lockfile missing `@oms/oms-domain`.
- Verified from a fresh clone + new role/database: ready in 42 s, all 10 services healthy. Checks after merge: typecheck 16/16, backend tests 1,129, web 315.
- Client test guide with screenshots: https://claude.ai/artifact/AaYyK7V67LYgmG8sRG7321
- Next: Books demo transactions (no seed exists yet); interlinking is still Step 3.

### 2026-12-18 — Nisha: WMS P6 floor app (P6-FL-01…06)

- D-07 settled without new packages: the floor app uses browser APIs only (hand-written service worker, IndexedDB, native BarcodeDetector). Workbox / idb / ZXing can still be approved later.
- `platform-web` `/floor` (outside the platform shell, `src/floor/`): device registration from the QR, sign-in with employee code + PIN, 10-min idle lock (offline unlock via a PIN hash kept on the device), 8-h shift, user switch, supervisor override; scanner input (keyboard wedge + camera + typed), tones and vibration; IndexedDB outbox with monotonic ULIDs, sync every 30 s, exceptions inbox, 4-hour offline block; Home queues, Lookup, Settings (scanner / printer / scale tests, token renewal, install); Receive (incl. blind), QC, Put-away (split, override reason) and Move flows, all working offline.
- Tests: web 151/151 (19 new); build, lint, typecheck green. Read-only probe against the running API on :3004 OK. Not committed yet.
- WMS progress: 99 of 142 tasks (≈70%). P6 tasks all ticked; P6-D5 durations still need founder approval. Next: P7. Details: `nisha-progress.md` Session 10.

### 2026-12-18 — WMS P7 backend (outbound I) on nisha-feat (Gaurav)

- P7-DB-01, INT-01, BE-01…03: ready to pick, OMS stub events, waves (preview / create / release), pick lists, picking, short pick → hold + count task. Unit 154/154; build, lint, typecheck green. `test/outbound.e2e-spec.ts` written, not yet run (needs a CREATEDB role).
- WMS progress: 104 of 142 tasks (≈73%). Open in P7: FE-01 screens, FL-01 floor pick flow, QA-01 load test. Details: `nisha-progress.md` Session 11.

### 2026-12-18 — WMS P7 closed out: QA-01 and dashboard tiles

- P7-QA-01: new opt-in suite `test/wms/outbound-p7.devdb-spec.ts` (`npm run test:devdb -w warehouse-management-service`), full app over HTTP in a fresh tenant of the dev database (no CREATEDB needed). Scenario 10 (FEFO + minimum shelf life), scenario 3 (300 orders, single / batch / cluster lists, 2 pickers offline 20 min, short pick → event + count task), and the load check: 2,000 orders / 6,235 lines released in 6.9–8.3 s (auto lists), 2,000 / 6,187 in 12.4–12.7 s with one list per order. Target < 30 s met; no code change needed.
- Dashboard: `GET /wms/dashboard/summary` gains an `outbound` block (orders by stage with past cut-off / due within 2 h, draft waves, open / unassigned pick lists, short picks today, open short-pick counts); the dashboard shows an Outbound flow panel and three "Needs attention" rows instead of the "Available from P7" tiles.
- Tests: service jest 170, web vitest 364; turbo build / lint / typecheck / test green. WMS progress: 107 of 142 tasks (≈75%); P7 complete. Details: `nisha-progress.md` Session 13.

### 2026-12-19 — WMS P8 (outbound II: packing, unpack, manifests, dispatch)

- Migration `1797552000000-CreatePacking`: `packages`, `package_items`, `manifests` (WMS side, one open per courier per warehouse), `manifest_scans`, `dispatch_signatures`; `pack_photo_required` on warehouse profiles, SKU weight-review flags, floor task kinds `pack` / `dispatch`; `check_invariants` gains invariant 4 (packed stock = items of sealed packages).
- Backend (`src/outbound/packing.*`, `dispatch.service.ts`): pack queue and pack session, scan every unit (inner / case multiply, WRONG_SKU / WRONG_BATCH / OVER_PACK), bundle explosion at allocation and whole bundles per box, expected weight ± max(5 %, 20 g) with supervisor override (SKU flagged after 3), photo before label, label + packing slip (stub AWB until OMS sends one), "k of N" with stale-label reprint, close → `pack` picked → packed + `wms.package.packed`; unpack (refused once manifested) and put-back after an OMS cancel; manifests, scan with WRONG_COURIER refusal, close with supervisor-accepted exceptions, courier signature → `dispatch` packed → dispatched + `wms.dispatch.completed`; 24-hour exception job; dispatch log; dashboard packing / dispatch figures. Floor: `pack.*` / `dispatch.*` sync events, pack session, label, override and manifest close with the supervisor token, photo / signature upload.
- Web: Pack queue (+ desk pack station, unpack / put-back, weight flags), Packed, Manifests, Dispatch log; dashboard packing and dispatch panel. Floor: Pack and Dispatch flows (Web Serial / Web Bluetooth scales, manual weight flagged, native camera photo, signature pad).
- Seed: packed, manifested and dispatched packages at BLR-WH1 (two-box order, weight override, gift-box bundle, unpack task); invariants hold.
- Tests: service jest 188, web vitest 397; `npm run test:devdb -w warehouse-management-service` 6/6 (P8 scenarios 4 and 5: 298 packages on 2 manifests). Turbo build / lint / typecheck / test green. WMS progress: 114 of 142 tasks (≈80%); P8 complete, not committed. Details: `nisha-progress.md` Session 14.
