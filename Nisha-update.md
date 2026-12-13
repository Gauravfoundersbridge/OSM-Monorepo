# Nisha-update — WMS Developer Instructions and Project Handover

> **Read this first** if you're a developer or a Claude Code session picking up the WMS work. It explains _why_ and _how_. [`task.md`](task.md) says _what_ to build, with IDs and checkboxes. [`nisha-progress.md`](nisha-progress.md) says _where we are_.
>
> **Reading order:** `CLAUDE.md` → `STATUS.md` → `TASKS.md` → `.claude/skills/*/SKILL.md` → **this file** → `task.md` → `nisha-progress.md`.
>
> **Last updated:** 2026-12-10 · **Branch:** `nisha-feat` · **Base commit:** `0469d5e` · **State:** documentation only; no WMS code yet.

---

## 1. Project objective

Build a fully functional, enterprise-grade **Warehouse Management System (WMS)** inside the existing OMS monorepo. It runs the physical warehouse:

- inbound (expected receipts, GRN, QC, put-away);
- bin-level stock with batches and expiry;
- an append-only stock ledger;
- holds, adjustments, moves and replenishment;
- waves, picking, packing with weight and photo evidence;
- manifests and dispatch;
- returns and RTO grading, cycle counts, inter-warehouse transfers and kitting;
- FIFO valuation, reports;
- an offline-tolerant, scanner-first floor app.

**Quality bar:** real operations backed by PostgreSQL. No static UI demos and no hardcoded React data. Every button eventually performs a real, validated, audited operation.

**First deliverable (Phase 1 / milestone M1):** **Warehouse Setup + Inventory Stock Ledger.** The detail is in `task.md` §18.

---

## 2. The specification (PDF)

| Item       | Detail                                                                                                                                                                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title      | _D2C OS — WMS: Warehouse (Build Spec 2)_, 7 Dec 2026, Suraj, Founders Bridge, **Confidential**                                                                                                                                                                                          |
| Length     | 42 pages, read in full for this handover                                                                                                                                                                                                                                                |
| Location   | Brief says `docs/reference/D2C-OS-Spec-2-WMS-Warehouse (1).pdf`, but **that path doesn't exist**. The file is at `C:\Users\NISHA\Downloads\D2C-OS-Spec-2-WMS-Warehouse (1).pdf` (identical to the copy without "(1)"). Whether to commit it is decision D-01: it's marked confidential. |
| Depends on | Spec 0 (Platform Foundation: tenants, masters, approvals, files, report viewer, API conventions), Spec 1 (OMS), Spec 3 (Books), Spec 4 (Recon). **None of these exist in this repo.**                                                                                                   |

**Map of the spec:**

| §   | Content                                                       | Where it lives in `task.md` |
| --- | ------------------------------------------------------------- | --------------------------- |
| 1   | Purpose; parity checklist vs Unicommerce/Increff              | §1                          |
| 2   | Scope, roles, volumes                                         | §1, §12                     |
| 3   | Module map (web + floor screens, code sub-modules)            | §4, §10, §11                |
| 4   | Stock model, states, ledger, batches, reservations, valuation | §5                          |
| 5   | Setup and inventory screens                                   | §10                         |
| 6   | Inbound, QC, put-away                                         | §7.6, §10, §11              |
| 7   | Outbound, returns, counts, transfers, kitting                 | §7.7–7.8                    |
| 8   | Floor app: scan flows, offline, sync                          | §7.9, §11                   |
| 9   | Data model                                                    | §6                          |
| 10  | Business rules                                                | §7                          |
| 11  | APIs                                                          | §8                          |
| 12  | Events                                                        | §9                          |
| 13  | Integrations and hardware                                     | §14                         |
| 14  | Security, permissions, audit                                  | §12                         |
| 15  | Reports                                                       | §13                         |
| 16  | NFRs and 14 acceptance scenarios                              | §15, §16                    |
| 17  | Build order and definition of done                            | §17                         |

**Reading tips:** Text extraction scrambles the multi-column tables (pp. 1–5, 8–9, 19–26, 29–34). Use `pdftotext -raw` for the role and API tables. The Setup API table (p. 29) and several other rows lost their paths and show only `GET POST`. Those endpoints are **inferred** and marked † in `task.md` §8.

---

## 3. Unicommerce reference

The spec names Unicommerce WMS as the parity reference, with Increff for comparison on bin-level accuracy and handheld flows. Unicommerce's public WMS page (https://unicommerce.com/products/warehouse-management-system/) lists these features:

- procurement and inbound with SKU scanning;
- shelf-wise cycle count;
- multi-facility allocation;
- outbound QC;
- manifest per logistics partner;
- shipping labels and invoices;
- handheld, paperless operations;
- FIFO/FEFO picking and batching;
- returns with return manifests, barcoding and QC;
- pigeonhole sorting (single shipments) and bundled sorting (bulk);
- customisable print templates;
- sellable and non-sellable area planning;
- unit-level traceability;
- expiry management;
- combo packs;
- analytics and reports.

**What this means for us:**

- **Copy workflows, not visuals.** Their public screenshots are placeholders, so there's no UI to mirror, and we must not reproduce their branding anyway. The spec's screen list (`task.md` §10) is the UI contract.
- **Use familiar vocabulary** in labels and help text: facility/warehouse, shelf/bin, picklist, manifest, GRN, put-away, cycle count, sellable/non-sellable zone, combo/bundle.
- **Match the enterprise feel.** Dense but readable data tables, a left sidebar grouped by operation, a facility (location) switcher in the header, status chips everywhere, and handheld-first floor screens.
- **Spec-specific improvements** we must beat them on:
  - pack evidence (weight, dimensions and photo on every package);
  - every movement explains itself (reason + document);
  - the floor app never loses a scan;
  - nightly valuation tie-out with Books.

---

## 4. Existing repository architecture (verified 2026-12-10)

```text
app/
  backend/            independent NestJS 10 services (each: own package, port, config, Dockerfile)
    auth-service           3020  TypeORM/Postgres skeleton; /auth/verify used by every guard
    order-api-service      3002  TypeORM/Postgres + Bull 'notifications' producer; clients to inventory/catalog
    inventory-api-service  3004  ← WMS backend lives here. Today: /health, /ping-dependency only; NO DB deps
    catalog-api-service    3005  skeleton; future owner of SKU master (D-04)
    payment-api-service    3006  TypeORM/Postgres skeleton
    notification-service   3008  Bull consumer
    log-tracer             3021  receives audit POSTs from every service's AuditInterceptor
    cron-scheduler         3022  @nestjs/schedule → enqueue nightly WMS jobs here
  frontend/
    oms-ops-web            3000  ← WMS web UI lives here. React 18, Vite 5, RTK 2, React Router 6, Axios, Vitest
    oms-admin-web          5173  same stack; admin console
  mobile/oms-mobile-flutter      Flutter skeleton (not an npm workspace)
  packages/           libraries only (never a server)
    json-logger, shared-types
    wms-contracts/       ⚠ only a stale gitignored dist/ + .turbo/ — no source, no package.json (see K-02)
infra/                docker-compose (postgres:16, redis:7), Kustomize base/overlays, services.json, scripts
.github/workflows/    ci.yml + generated per-service deploy workflows (never hand-edit; run render-workflows.py)
docs/runbooks/        cicd.md, ci-gates.md, docker-local-dev.md
```

**Patterns every service follows** (copy them; don't invent new ones):

| Concern                       | Existing pattern (inventory-api-service paths)                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Config                        | `src/config/config.ts`: `registerAs('app', …)`, typed `AppConfig`, `readPort()`. **All env reads happen here.** It already contains `postgres*` and `redis*` fields.     |
| Bootstrap                     | `src/main.ts`: pino logger, global `HttpExceptionFilter`, `ValidationPipe({ whitelist: true, transform: true })`, CORS, Swagger when `API_DOCUMENTATION=true`            |
| Errors                        | `src/exceptions/http-exception.filter.ts` → `{ statusCode, serverName, timestamp, path, exceptionMessage }`                                                              |
| Auth                          | `src/clients/service-auth.guard.ts` (global `APP_GUARD`): skips `/health`; `AUTH_DISABLED=true` bypasses; otherwise calls auth-service `/auth/verify`                    |
| Audit                         | `src/clients/audit.interceptor.ts` (global `APP_INTERCEPTOR`) → `POST log-tracer /logs`                                                                                  |
| Inter-service HTTP            | `src/clients/service-clients.ts` typed clients extending `BaseServiceClient`; `forwardHeaders()` passes `authorization` + `x-request-id`                                 |
| DB (in order-api-service)     | `TypeOrmModule.forRootAsync` with `autoLoadEntities: true`, `synchronize: false`, `retryAttempts: 1`                                                                     |
| Queues (in order-api-service) | `BullModule.forRootAsync` with `prefix: redisQueuePrefix` + `registerQueue`                                                                                              |
| Tests                         | Adjacent `*.spec.ts` (jest, `rootDir: src`); `test/app.e2e-spec.ts` with `jest-e2e.json`; health tests must **not** need Postgres/Redis                                  |
| Frontend API                  | `src/api/client.ts`: axios with `window.__ENV__` → `import.meta.env` → localhost fallback; interceptor adds `Bearer` from `localStorage['oms-token']` and `x-request-id` |
| Frontend runtime env          | `env.sh` writes `window.__ENV__` at container start; `public/env.js` locally                                                                                             |

---

## 5. Mandatory technology stack

| Layer          | Use                                                                                                                                                                                                      | Don't                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Workspace      | npm workspaces, the **single root `package-lock.json`**, Turborepo 2.x, Node 22.23.4 (`.nvmrc`)                                                                                                          | yarn, pnpm, per-app lockfiles, Nx, Lerna, Husky, lint-staged, Terraform            |
| Backend        | NestJS 10, `class-validator`/`class-transformer`, `@nestjs/swagger`, `nestjs-pino`, TypeORM 0.3 + `pg` (same versions as order-api-service), `@nestjs/bull` + Redis, `@nestjs/schedule` (cron-scheduler) | Mongoose/MongoDB (deferred), Prisma, a second ORM, a new server in `app/packages/` |
| Database       | PostgreSQL 16, schema `wms`, explicit reversible TypeORM migrations, raw SQL inside migrations for partitions/triggers/grants                                                                            | `synchronize: true`, cross-service FKs, floats for money                           |
| Frontend       | React 18, Vite 5, TypeScript 5.4, React Router 6, Redux Toolkit 2 (**RTK Query** for server state), Axios, CSS Modules + CSS variables, Vitest + Testing Library                                         | A new UI library, form library, chart library or MSW **without approval** (D-08)   |
| Floor app (M2) | PWA in oms-ops-web: Workbox, IndexedDB (`idb`), `@zxing/browser`, ULID (all need approval, D-07)                                                                                                         | Starting Flutter work without a decision                                           |

---

## 6. Coding conventions

- **Formatting:** Prettier (`.prettierrc.json`) + ESLint with `--max-warnings=0`. Run `npm run format` before every commit.
- **TypeScript:** strict; no `any`; explicit return types on exported functions (the scaffold does this); shared DTO and event types go in `@oms/wms-contracts` once approved.
- **Naming:**
  - DB is `snake_case`; TS is `camelCase`, with TypeORM `@Column({ name: 'snake_case' })`.
  - Money is `*_paise` (`bigint`, a string in JSON).
  - Weights are `*_g`, lengths `*_mm`, volumes `*_cm3`.
  - Timestamps are `timestamptz`, ISO strings in JSON.
- **Backend folders:**

  ```text
  inventory-api-service/src/
    config/  clients/  exceptions/  health/          (existing — keep)
    database/  data-source.ts  migrations/  seeds/
    common/    pagination/  context/  guards/  decorators/  errors/
    wms/
      setup/        warehouses/ zones/ bin-types/ bins/ reason-codes/ thresholds/
      catalog/      skus/ barcodes/
      inventory/    ledger/ positions/ batches/ reservations/ holds/ … (M4)
      dashboard/
      events/       outbox/ relay/
      audit/
  ```

  Each feature folder holds `*.module.ts`, `*.controller.ts` (thin), `*.service.ts`, `dto/`, `entities/` and `*.spec.ts`.

- **Frontend folders:**

  ```text
  oms-ops-web/src/
    api/          client.ts (existing) + inventoryClient + RTK Query slices per area
    app/          store.ts, router
    components/   ui/ (kit) + layout/ (AppShell, Sidebar, Header, LocationSwitcher)
    features/wms/ dashboard/ setup/ catalogue/ inventory/   (pages + feature components)
    styles/       tokens.css, globals.css
  ```

  Pages live under `features/wms/**/pages/`. The `react` skill says `src/pages/`; keep the existing `LoginPage`/`HealthPage` there, and confirm with the owner whether WMS pages may live under `features/` (a minor convention question, listed in §15).

- **Commits:** one service or feature per reviewed commit (CLAUDE.md rule 8). Messages use the imperative ("Add bins bulk-create API") and end with the attribution lines required by the session.
- **Secrets:** placeholders only in `.env.example`. Never commit `.env`. Seed users get **no real passwords**.

---

## 7. Backend implementation guidelines

1. **Wire persistence first** (after D-02):
   - Copy order-api-service's `TypeOrmModule.forRootAsync` block and add `schema: 'wms'`.
   - Add a CLI `DataSource` that reads `appConfig`.
   - Add scripts: `migration:run`, `migration:revert`, `seed`.
2. **One door for stock changes.** `LedgerPostingService.post(command)` is the **only** code allowed to write `stock_ledger`, `inventory_items`, `stock_summary` or `cost_layers`. Every feature (seed, reservations, later GRN, pick, pack) calls it. Inside one transaction it:
   1. Validates the SKU, batch flags, bin status, location, capacity and mixed-SKU/batch rules.
   2. Checks `idempotency_keys`; on a duplicate it returns the stored result.
   3. Locks `stock_summary` and `inventory_items` rows `FOR UPDATE`, sorted by key to avoid deadlocks.
   4. Inserts the ledger rows (qty > 0, from/to state and bin).
   5. Upserts the positions. The DB `CHECK (qty >= 0)` is the last line of defence; map violations to 409.
   6. Updates the summary.
   7. Creates or consumes FIFO cost layers.
   8. Writes the idempotency key, the outbox event and the audit entry.
3. **Append-only for real:** a trigger rejects UPDATE/DELETE on `stock_ledger`, and the app DB role has no UPDATE/DELETE grant. Corrections are compensating postings.
4. **Reservations:**
   - Lock the `stock_summary` row; check available (Σ available in pickable bins at a sellable location − unpinned reservations); insert; update the summary.
   - Strict FEFO additionally pins the batch and bin and posts `available → reserved` (D-15).
   - Idempotent per (owner_kind, owner_id, sku).
5. **Controllers stay thin.** Use DTOs with `class-validator`; permission and location scope via `@RequirePermission('wms.setup.manage')` + `LocationScopeGuard`. Strip cost fields server-side for roles without `wms.valuation.read`.
6. **Errors** are thrown as Nest `HttpException`s with a stable machine code in the message, e.g. `exceptionMessage: "CAPACITY_EXCEEDED: bin A-01-01-A-1 is at 104%"`. The full list is in `task.md` M1-BE-26. Keep the repo's exception shape. If structured codes are wanted, add an `errorCode` field only with approval, because it changes the shared contract.
7. **Lists** take `page`, `page_size` (max 200), `sort`, `q` and filters, and return `{ data, meta: { page, page_size, total } }`. The ledger uses keyset (`cursor`). Every list supports CSV export of its current filter.
8. **Events:** write to `outbox_events` inside the transaction; a relay publishes to the Bull queue `wms-events`. Payload types go in `wms-contracts`. Consumers must be idempotent on `event_id`.
9. **Nightly jobs** (invariant check, reservation expiry, partition creation, later expiry/recall sweep and valuation) are triggered by cron-scheduler, executed by inventory-api-service, and logged.
10. **Bulk bin create:**
    - Pure pattern parser and serpentine sequencer in `wms-contracts` (unit-testable, reused by the frontend preview).
    - Server-side: dry-run, 10,000 cap, single transaction, conflict report.
11. **Performance targets** to keep in mind from day one: available query p95 < 50 ms (a single-row read from `stock_summary`), ledger write < 20 ms, reservations at 50/s without deadlocks.

---

## 8. Frontend implementation guidelines

1. **Wiring:**
   - Add `INVENTORY_API_BASE_URL` to `window.__ENV__` (`vite-env.d.ts`, `public/env.js`, `env.sh`) and `VITE_INVENTORY_API_BASE_URL` to `.env.example` (default `http://localhost:3004`).
   - Create an `inventoryClient` axios instance with the same interceptors as `apiClient`.
   - Build RTK Query `createApi` slices on an axios base query, adding them to the existing store next to `session`.
2. **Routing:** keep `/` (Login) and `/health`. Add `/wms/*` under `WmsLayout`. Route names follow the spec: `/wms/dashboard`, `/wms/setup/locations`, `/wms/setup/zones`, `/wms/setup/bins`, `/wms/setup/bin-types`, `/wms/setup/reasons`, `/wms/catalogue/skus`, `/wms/inventory`, `/wms/inventory/bins`, `/wms/inventory/batches`, `/wms/inventory/ledger`, `/wms/inventory/reservations`.
3. **Server state** belongs in RTK Query, not `useState` plus `useEffect`. Filters, sort and page live in the **URL query string**, so views are shareable and the back button works.
4. **Component kit first** (`task.md` §10 list). Every page composes kit components, which keeps the UI consistent. Each kit component gets a Vitest test.
5. **Every page has four states:** loading (skeleton), empty (with a call to action), error (shows `exceptionMessage` + retry), and data.
6. **Forms:**
   - Controlled inputs with field-level validation that mirrors the DTO rules (required, code pattern `^[A-Z0-9-]{1,32}$`, number ranges).
   - Server 400/409/422 messages are mapped to fields or a form banner.
   - Disable submit while saving; warn on unsaved changes.
7. **Destructive or irreversible actions** (close warehouse, block bin, release reservation, bulk create) always go through `ConfirmDialog`. When a reason is required, the dialog includes a reason-code select.
8. **No hardcoded business data.** Dropdown options (zones, bin types, reason codes, categories) come from the API. Only UI constants such as state colours may be static.
9. **Permissions:** `PermissionGate` hides or disables actions; cost columns aren't rendered without `wms.valuation.read`. This is cosmetic only; the server enforces.
10. **Numbers:** format paise → ₹ with `Intl.NumberFormat('en-IN')` and quantities with thousands separators. Dates are shown in the warehouse timezone (`Asia/Kolkata` for the seeds).

---

## 9. Database and seed-data guidelines

- **Schema `wms`, owned only by inventory-api-service.** Other services read through its API or events, never its tables. The full table list is in `task.md` §6, and the migration order in §6.5 / §18.1.
- **Every table** has `id uuid`, `tenant_id`, audit columns, and `version` when editable. Operational tables also have `location_id`.
- **Ledger** (`stock_ledger`):
  - Monthly `RANGE` partitions on `recorded_at` plus a default partition.
  - PK (`id`, `recorded_at`).
  - Idempotency goes in a separate `idempotency_keys` table (D-13). Postgres can't make `client_event_id` unique across partitions.
- **Positions** (`inventory_items`): unique (`location_id`, `bin_id`, `sku_id`, `batch_id`, `state`) `NULLS NOT DISTINCT`, so owned-not-controlled rows with a null bin stay unique. `CHECK (qty >= 0)`.
- **Invariants:** a SQL function `wms.check_invariants()` returns violations. Tests call it after every scenario, and the nightly job calls it.
- **Migrations** are reversible and tested up → down → up. Never edit a migration that has been merged; add a new one.
- **Seed** (`task.md` §19):
  - It's deterministic (fixed PRNG seed; dates relative to the run date), so screenshots and tests are stable.
  - It posts stock **through `LedgerPostingService`**: opening balance → put-away → state changes → reservations. That way the seed exercises the real rules, and the ledger explains every unit.
  - Truncate-and-reseed only when `NODE_ENV=development`; refuse otherwise.
  - Shape: 3 warehouses (BLR-WH1, DEL-WH2, MUM-WH3) + 1 marketplace FC (no bins) + in-transit; about 1,100 bins across 6 bin types; 48 SKUs in 8 categories + 3 bundles; about 120 batches across all expiry buckets; about 60k units across available, reserved, qc_hold, damaged, returned and in-transit; about 150 reservations including 3 negative-risk SKUs; 4 holds; about 2,500 ledger rows over 30 days; 9 demo users.
  - It ends by running `wms.check_invariants()` and fails on any violation.
- **Dashboard numbers** are always computed live by `/v1/wms/dashboard/summary`. Never store them in the seed.

---

## 10. API integration approach

| From → To                                 | Mechanism                                                                                                                                            | Notes                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| oms-ops-web → inventory-api-service       | REST `/v1/wms/*` via `inventoryClient` + RTK Query                                                                                                   | Bearer token + `x-request-id` (existing interceptor pattern)            |
| order-api-service → inventory-api-service | Typed client methods `available()`, `reserve()`, `release()` (`InventoryQuery`/`InventoryCommand`) added to the existing `InventoryApiServiceClient` | Contract tests on both sides; the OMS depends on these first (spec §17) |
| inventory-api-service → others            | Outbox → Bull queue `wms-events` (`wms.stock.changed`, `.reserved`, `.released` in M1)                                                               | Payload types in `wms-contracts`                                        |
| OMS / Books → WMS                         | Bull consumers (M3+) for `oms.*`, `books.*`, `masters.*`                                                                                             | Stubs until those systems exist (D-09)                                  |
| cron-scheduler → inventory                | Enqueue nightly jobs                                                                                                                                 | Invariants, reservation expiry, partition maintenance                   |
| All services → log-tracer                 | Existing `AuditInterceptor`                                                                                                                          | Domain audit rows also stored in `wms.audit_entries`                    |
| Floor PWA → inventory (M2)                | `/v1/floor/*` sync protocol                                                                                                                          | Idempotent batches of ≤ 200 events                                      |

While `AUTH_DISABLED=true` (local), the acting user and role come from a dev-only header (`x-wms-user`). The server **must refuse that header when auth is enabled** (D-05).

---

## 11. UI/UX expectations

- **Shell:**
  - A left sidebar grouped as Dashboard · Setup · Catalogue · Inventory, then Inbound · Outbound · Returns · Counts · Transfers · Kitting · Reports as later milestones land. Unbuilt sections are hidden, not shown as dead links.
  - A header with a location switcher, user menu and environment badge.
  - Breadcrumbs and a page header with primary actions on the right.
- **Data tables:** server-side search (debounced), filter bar, sortable columns, pagination with page size, sticky header, column chooser, row expand (stock by SKU → bins and batches), row actions menu and CSV export.
- **Status indicators:** one consistent chip palette per stock state (available = green, reserved = blue, qc_hold = amber, damaged = red, returned = purple, in transit = teal, scrapped = grey) and per bin status. Expiry chips are red when expired, orange at 30 days or less, yellow at 90 days or less.
- **Capacity indicators:** a bar with % and a threshold colour (green < 80%, amber 80–99%, red ≥ 100%, striped when over capacity); zone roll-ups in the tree.
- **Detail pages** show a summary card, then tabs (Overview / Contents / History / Settings).
- **Forms** go in drawers for small entities (zone, bin type, reason code) and full pages for warehouses. Validation is inline.
- **Feedback:** toasts for success, confirm dialogs for destructive actions, skeletons while loading, and friendly empty states.
- **Responsive:** usable at 1280 px+ desktop and on tablets. The sidebar collapses below 1024 px, and tables scroll horizontally with the key column pinned.
- **Accessibility:** keyboard navigable, visible focus, labelled inputs, colour plus text for every status (never colour alone).
- **Floor app** (M2+) has its own UX rules: one task per screen, large type, scan-first, sound and haptic feedback, never the soft keyboard unless typing is needed (`task.md` §11).

---

## 12. Business rules to never break

These are the high-impact ones. The full list is in `task.md` §7.

1. Stock changes **only** through a ledger entry with a reason and a document. The ledger is append-only.
2. `inventory_items` always equals the ledger sum. No negative quantity in any state.
3. Only `available` stock in pickable bins at sellable locations counts as sellable. The OMS reads available-for-sale only from `InventoryQuery.available`.
4. Stock becomes sellable at **put-away completion**, never at receipt.
5. Batch-tracked SKUs need a batch on every movement. Expiry-tracked SKUs need an expiry date. FEFO for expiry SKUs, FIFO otherwise. Expired and recalled batches are never picked.
6. Bins: unique code per location. Capacity is by the bin type's measure. Forced over-capacity needs a reason and sets a flag. Mixed SKU/batch only where allowed. A blocked bin takes no put-away or picks.
7. Reservations are atomic, never oversell, and expire when configured to.
8. Holds remove stock from available immediately. Adjustments above thresholds need Manager or Owner approval.
9. Valuation is FIFO by batch, **never average cost**. Money is integer paise.
10. Floor users never see costs, other locations or unnecessary customer PII.
11. Every sensitive action is audited (§14 of the spec).
12. Every offline floor event carries a `client_event_id`, and replays never duplicate.

---

## 13. Git safety instructions

- Work **only** on `nisha-feat`. Never switch branches. Never commit, push or merge to `main` or `development`, and never merge anything without approval. These rules come from the user's standing instructions.
- **Don't commit or push unless the user explicitly asks.** This documentation task was explicitly "create files only".
- Never `git reset`, `git clean`, `git checkout -- <file>`, `git stash drop`, or anything else that discards work. Preserve any uncommitted changes, including these three docs.
- Before every session, run `git branch --show-current` (must print `nisha-feat`) and `git status --short`.
- When asked to commit: one feature per commit; run `npm run build && npm run lint && npm run typecheck && npm test && npm run format:check` first; never use `--no-verify`; never commit `.env` or secrets.
- `.github/workflows/<service>.yml` files are generated. Change the template and run `python3 infra/scripts/render-workflows.py`.
- Don't add unapproved tools (Husky, lint-staged, Nx, Lerna, Terraform) or new dependencies without approval. Use only the root lockfile.

---

## 14. Implementation sequence

| Step | Milestone | Contents                                                                                                                                                                         | Exit criteria                           |
| ---- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 0    | **M0**    | Decisions D-01…D-15; repo-rule updates (CLAUDE.md, skills, runbook, TASKS/STATUS); delete stale `wms-contracts/dist`; scaffold `@oms/wms-contracts`                              | Owner sign-off recorded in §15          |
| 1    | **M1**    | DB → ledger posting service → setup CRUD + bulk bins + capacity → SKU/batches → positions/ledger/reservations/available → seed → dashboard → frontend shell + kit → screens → QA | `task.md` §18.5 acceptance criteria 1–7 |
| 2    | M2        | Floor PWA shell, devices, stations, printers, scales, PIN, offline outbox, sync, lookup                                                                                          | Offline replay test                     |
| 3    | M3        | Inbound expectations, GRN, QC, put-away rules/tasks, labels                                                                                                                      | Scenario 2                              |
| 4    | M4        | Holds, adjustments + approvals, moves, replenishment, batch block/recall                                                                                                         | Scenario 11                             |
| 5    | M5        | Ready list (OMS stub), waves, pick lists, picking, packing evidence, multi-box, bundles, unpack, dispatch                                                                        | Scenarios 3, 4, 5, 10                   |
| 6    | M6        | Returns grading, cycle counts, transfers (Books stub), kitting                                                                                                                   | Scenarios 6–9                           |
| 7    | M7        | FIFO consumption, valuation tie-out, reports, device health, runbooks                                                                                                            | Scenario 12                             |
| 8    | M8        | All 14 scenarios, performance, leak suite, parity day                                                                                                                            | Definition of done                      |

**Inside M1, the commit plan** is one reviewed commit each, in this order:

1. TypeORM wiring + migration infrastructure.
2. Setup tables + CRUD.
3. Bins bulk/tree/capacity/labels.
4. Catalogue read-model + batches.
5. Ledger + positions + posting service + invariants.
6. Reservations + available + contract.
7. Seed.
8. Dashboard API.
9. Frontend config + kit + layout.
10. Setup screens.
11. Inventory screens.
12. QA hardening.

---

## 15. Current status and decision log

**Status (2026-12-13, end of session 4):**

- **P4 (inventory screens and operations) is done locally, not yet committed** (see `nisha-progress.md` session 4): migration 0004, holds, adjustments with Manager/Owner approvals, moves, replenishment, batch recall + expiry sweep, nine inventory screens, P4 seed. D-18 Owner role implemented as proposed (pending formal sign-off).
- **P2 (warehouse setup) and P3 (stock ledger core) are done** and merged to `development` via PR #23 on 2026-12-11 (see `nisha-progress.md` session 3): migrations 0002–0003, setup + SKU APIs and screens, `LedgerService.post()`, reservations, inventory/ledger APIs, live dashboard, full §18 seed. Open items: cron-scheduler wiring, reservation consume (P7), OMS typed client (with Gaurav), load and contract tests. Labels are printable HTML (not PDF) until a PDF dependency is approved.
- **P1 is complete** (see `nisha-progress.md` session 2): schema `wms`, migration 0001, guard/outbox/FileStore, `/warehouse` shell + UI kit. Note: sections 4, 6–8 above still describe the old `inventory-api-service`/`oms-ops-web` layout; the code lives in `warehouse-management-service` and `platform-web` (see `task.md` §2).
- M0 approvals are outstanding.
- The tracker is `nisha-progress.md`.

**Decisions** (full context in `task.md` §3). Record each answer here with the date and who approved it:

| ID   | Topic                                                                                                      | Recommendation | Status      | Answer / date / by                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------- | -------------- | ----------- | --------------------------------------------------------------------------------------- |
| D-01 | Commit the confidential PDF to `docs/reference/`?                                                          | Owner's call   | ⏳ Pending  |                                                                                         |
| D-02 | Approve Step 2 inventory domain + TypeORM/pg in inventory-api-service                                      | Approve        | ⏳ Pending  |                                                                                         |
| D-03 | Create `@oms/wms-contracts` (remove stale dist first)                                                      | Approve        | ⏳ Pending  |                                                                                         |
| D-04 | SKU master: local `wms.skus` read-model now, catalog-api-service later                                     | Approve        | ⏳ Pending  |                                                                                         |
| D-05 | Phase 1 RBAC: permission catalogue in contracts, `user_location_scopes`, dev header while auth is disabled | Approve        | ⏳ Pending  |                                                                                         |
| D-06 | `tenant_id` on every table, single tenant, RLS later                                                       | Approve        | ⏳ Pending  |                                                                                         |
| D-07 | Floor app as PWA in oms-ops-web (new deps) vs Flutter                                                      | PWA            | ⏳ Pending  |                                                                                         |
| D-08 | No new UI library; in-house kit + CSS Modules + RTK Query                                                  | Approve        | ⏳ Pending  |                                                                                         |
| D-09 | Build against OMS/Books stubs                                                                              | Approve        | ⏳ Pending  |                                                                                         |
| D-10 | `FileStore` abstraction, local disk in dev                                                                 | Approve        | ⏳ Pending  |                                                                                         |
| D-11 | Add `opening_balance` reason / `stock_import` document kind                                                | Approve        | ⏳ Pending  |                                                                                         |
| D-12 | Aisle/rack/shelf as bin columns (per spec §9), derived tree                                                | Approve        | ⏳ Pending  |                                                                                         |
| D-13 | `idempotency_keys` table instead of a unique index on the partitioned ledger                               | Approve        | ⏳ Pending  |                                                                                         |
| D-14 | `/v1` global prefix (excluding `/health`)                                                                  | Approve        | ⏳ Pending  |                                                                                         |
| D-15 | `reserved` state only for pinned reservations                                                              | Approve        | ⏳ Pending  |                                                                                         |
| D-16 | WMS pages under `src/features/wms/**/pages` vs the skill's `src/pages/`                                    | `features/`    | ✅ Resolved | 2026-12-10: followed the existing `src/orders/` pattern → `platform-web/src/warehouse/` |
| D-17 | Returns photo rule B–E (§7.6) vs C–D (§10)                                                                 | B–E            | ⏳ Pending  |                                                                                         |
| D-18 | Add an "Owner" role (referenced in §10, missing from the §2 table)                                         | Add            | ⏳ Pending  |                                                                                         |
| D-19 | Bin import: CSV only in M1, or approve an XLSX parser dependency                                           | CSV first      | ⏳ Pending  |                                                                                         |

**Known conflicts and gaps** (K-01…K-13) are tracked in `nisha-progress.md` §12.

---

## 16. Next tasks (for the next session)

1. Run `git branch --show-current` and `git status --short`. Confirm `nisha-feat` and that the three docs are still present.
2. Walk the owner through §15 and record the answers. **Don't write WMS code until D-02 is approved.**
3. After approval, follow the M1 commit plan (§14), starting with the repo-rule updates and TypeORM wiring (`task.md` M1-DB-01/02).
4. After every task: tick it in `task.md` **only if implemented and tested**, move it in `nisha-progress.md`, add evidence (test command + result) and a change-log line.
5. When in doubt, stop and ask (CLAUDE.md).

---

## 17. Update — 2026-12-13 (P1–P5 done, P6 backend in progress)

- **State:** P1–P5 committed on `nisha-feat` (latest `5037b7f`). P6 backend (devices, PIN sign-in,
  hardware setup) built and verified locally, **not committed**. Details: `nisha-progress.md`
  Session 7 and Session 7 (continued).
- **D-07 (floor app):** backend first. The `/floor` PWA and its new dependencies (Workbox, `idb`,
  `@zxing/browser`, ULID) wait for approval; the §15 row stays Pending until then.
- **P6 decisions (2026-12-13):** D1 handheld redeems a one-time QR code at
  `POST /floor/devices/register`, plus admin alias `POST /wms/devices/register`; D2 standalone
  `floor_devices`; D3 `/wms/floor-users` PIN admin API; D4 hardware codes optional; D6 extra
  protections kept; D7 floor role = exactly one active warehouse, other roles elsewhere allowed;
  D8 test print / read in P6-BE-06 / FL-05.
- **P6-D5 (proposed, awaiting founder approval):** lockout 30 min after 5 failures (or admin reset),
  shift 8 h, idle lock 10 min, supervisor override 5 min, device token 90 days (rotation offered in
  the last 14), old token 60 min after rotation, registration code 24 h single use, offline after
  15 min, rate limits (registration 10/15 min per address; PIN 10/5 min per device, 60/5 min per address).
- **Rules for anyone continuing this work:**
  1. `/floor/*` is never covered by AUTH_DISABLED: it always needs a device token + PIN session.
  2. Run e2e with `POSTGRES_DATABASE=postgres` so the admin connection never touches `oms`.
  3. Show the full command and its impact, and get approval, before anything that writes or deletes.
  4. `nisha-progress.md` is append-only: add dated entries, never edit or remove history.
  5. No commit or push without an explicit request; `nisha-feat` only.
- **Next:** review and commit P6-BE-01/02; founder sign-off on P6-D5; then P6-BE-03
  (bootstrap, tasks, claim, release, heartbeat).

## 18. Update — 2026-12-14 (P6 floor backend and screens done; products, users, go-live, platform UI)

- **Products:** SKU create/edit form; product CSV import with template and per-row report.
- **Users & roles:** `/warehouse/setup/users`; who can grant which role follows owner > admin > ops_head > warehouse_manager.
- **Go-live:** opening stock upload (CSV) with a dry run that checks everything and writes nothing.
- **Platform UI:** one URL and one shell for every module (Home, Orders, Warehouse, Accounting, …), shared theme.
- **P6 (stations, devices, floor app):** BE-03 bootstrap/tasks/claim/release/heartbeat; BE-04 offline sync
  (idempotent, per-task order, per-event results, 200 per batch); BE-05 barcode/GS1 resolver + Lookup;
  BE-06 ZPL/PDF labels + print, print-agent contract (`docs/print-agent.md`); FE-01 Devices & hardware screen;
  QA-01 simulated handheld e2e. Web Lookup screen added.
- **Tests:** backend unit 138, e2e 49, web 132; lint, typecheck and build green.
- **Status:** 92 of 142 WMS tasks done (≈65%). Committed and pushed to `nisha-feat`.
- **Needs a decision:** P6-DEC-01 / D-07 floor-app dependencies (blocks the `/floor` PWA, FL-01…06);
  P6-D5 security durations (founder).
- **Next:** floor PWA once D-07 is approved; otherwise start P7 (outbound I: waves, pick lists, picking) backend.
