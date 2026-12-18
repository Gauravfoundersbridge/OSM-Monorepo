# Progress

Session handoff file. **Read this after `CLAUDE.md` at the start of every session; update it at the end.**

## Where we are

- **Current step:** Step 1 (build like reference), **Order Management (Clickpost-style)** first.
- **Current state:** Five-module restructure merged into `main` (PR #1, 2026-12-04). Gaurav's Sprint 1 tasks (G-P1…G-P5) done on `gaurav-feat` (2026-12-06): Order Management spec parts 1–2, `orders`/`order_lines` tables + migration, login and roles design note. Other services are still skeletons.
- **Current sprint:** Sprint 1, 4–6 Dec 2026 — 5 small Order Management/platform tasks each for Gaurav, Nisha, Satyam (task IDs `G-P*`, `N-P*`, `S-P*`).
- **Next action:** Finish Sprint 1 by Sun 6 Dec — Order Management spec (entities/statuses, then end-to-end flow for client sign-off), courier partner model/API, pincode serviceability format, standard shipment statuses, allocation rule fields.

## Module status

| Module                             | Owner  | Branch        | Plan                                                          | Current phase | Status                                           |
| ---------------------------------- | ------ | ------------- | ------------------------------------------------------------- | ------------- | ------------------------------------------------ |
| Order Management (Clickpost)       | Gaurav | `gaurav-feat` | `docs/order-management/`, `GAURAV_PROGRESS.md`                | Step 1 build  | In progress (see session log)                    |
| Warehouse Management (Unicommerce) | Nisha  | `nisha-feat`  | `task.md` (10 phases), session handoff in `nisha-progress.md` | P6 — Floor    | P1–P5 done; P6 built (floor app 18 Dec, uncommitted); P6-D5 sign-off open |
| Accounting (Zoho Books)            | —      | —             | —                                                             | —             | Started by the team; details to be added         |

### Warehouse Management — 10 phases (spec: D2C OS Spec 2 — WMS, 7 Dec 2026)

| #   | Phase                                                                                                           | Status                                                                                                              |
| --- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| P1  | Foundation and module shell (DB wiring, schema `wms`, guards, `/warehouse` layout)                              | Done (2026-12-10; PR #23)                                                                                           |
| P2  | Warehouse setup (warehouses, zones, bins, bulk create, labels, reason codes, SKU read-model)                    | Done (2026-12-11, PR #23; P2-QA-02 timing test open)                                                                |
| P3  | Stock ledger core and the OMS contract (ledger, batches, cost layers, reservations, available query)            | Done (2026-12-11, PR #23; cron wiring, consume, OMS client, load/contract tests open)                               |
| P4  | Inventory screens and operations (stock views, ledger screen, holds, adjustments, moves, replenishment, recall) | Done (2026-12-13, `aa4c987`)                                                                                        |
| P5  | Inbound (expected receipts, GRN, QC, put-away)                                                                  | Done (2026-12-13, `b44aff4`, `0a87508`; Books consumer for `wms.grn.posted` open — step 3)                          |
| P6  | Stations, devices and the floor app (offline handheld PWA at `/floor`)                                          | All tasks done: backend + web 14 Dec; floor PWA (FL-01…06) 18 Dec, browser APIs only (D-07). Open: P6-D5 sign-off |
| P7  | Outbound I (ready to pick, waves, pick lists, picking)                                                          | Not started                                                                                                         |
| P8  | Outbound II (packing with weight and photo, unpack, manifests, dispatch)                                        | Not started                                                                                                         |
| P9  | Returns, cycle counts, transfers, kitting                                                                       | Not started                                                                                                         |
| P10 | Valuation, reports, dashboard, acceptance tests, parity sign-off                                                | Not started                                                                                                         |

Task checklists per phase: `task.md` section 17. Update this table when a phase finishes.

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


### 2026-12-18 — Nisha: WMS P6 floor app (P6-FL-01…06)

- D-07 settled without new packages: the floor app uses browser APIs only (hand-written service worker, IndexedDB, native BarcodeDetector). Workbox / idb / ZXing can still be approved later.
- `platform-web` `/floor` (outside the platform shell, `src/floor/`): device registration from the QR, sign-in with employee code + PIN, 10-min idle lock (offline unlock via a PIN hash kept on the device), 8-h shift, user switch, supervisor override; scanner input (keyboard wedge + camera + typed), tones and vibration; IndexedDB outbox with monotonic ULIDs, sync every 30 s, exceptions inbox, 4-hour offline block; Home queues, Lookup, Settings (scanner / printer / scale tests, token renewal, install); Receive (incl. blind), QC, Put-away (split, override reason) and Move flows, all working offline.
- Tests: web 151/151 (19 new); build, lint, typecheck green. Read-only probe against the running API on :3004 OK. Not committed yet.
- WMS progress: 99 of 142 tasks (≈70%). P6 tasks all ticked; P6-D5 durations still need founder approval. Next: P7. Details: `nisha-progress.md` Session 10.
