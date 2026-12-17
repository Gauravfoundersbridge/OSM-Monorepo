# Progress

Session handoff file. **Read this after `CLAUDE.md` at the start of every session; update it at the end.**

## Where we are

- **Current step:** Step 1 (build like reference), **Order Management (Clickpost-style)** first.
- **Current state:** Five-module restructure merged into `main` (PR #1, 2026-12-04). Gaurav's Sprint 1 tasks (G-P1…G-P5) done on `gaurav-feat` (2026-12-06): Order Management spec parts 1–2, `orders`/`order_lines` tables + migration, login and roles design note. Other services are still skeletons.
- **Current sprint:** Sprint 1, 4–6 Dec 2026 — 5 small Order Management/platform tasks each for Gaurav, Nisha, Satyam (task IDs `G-P*`, `N-P*`, `S-P*`).
- **Accounting (Books, Satyam, `satyam-feat`):** B0–B3 complete and merged (PRs #7–#20); B4 purchases backend merged (PR #21, warehouse contract in `docs/accounting/16-b4-purchases.md`); B4 screens on `satyam-books-b4-fe`; B5 banking and the UI revamp in `satyam-feat`; B6 GST and compliance backend on `satyam-books-b6-be` and screens on `satyam-books-b6-fe` (`docs/accounting/21-b6-gst-compliance.md`, `22-b6-screens.md`) — see `docs/accounting/PROGRESS.md`.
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

### 2026-12-17 — Satyam: Accounting B8d acceptance and performance

- `accounting-service`: `journal_lines` partitioned by month; per-account daily totals kept as journals post and read by the trial balance and statements (Spec 3 §17: under 3 s at 10 million lines); acceptance scenarios 5, 6 and a tenant-leak sweep of every Books endpoint. New migration `BooksPerformance`; no new dependencies; no screen changes. Scenario 14 and roles wait for B-14.
- Details, scenario table and a testing guide: `docs/accounting/29-b8d-acceptance-performance.md`. Branch `satyam-books-b8d-be`.

### 2026-12-17 — Satyam: Accounting B8c auditor pack and access

- `accounting-service` `src/audit/`: auditor engagements (one company, one year, read-only), a global guard with an allow-list and date window, and the auditor pack (ZIP of 26 Excel reports with a contents sheet); new tables `audit_engagements`, `auditor_packs`. `platform-web`: Month-End Close → Audit, auditor banner. No new dependencies. Auditor logins wait for B-14.
- Details and a testing guide: `docs/accounting/28-b8c-audit.md`. Branches `satyam-books-b8c-be`, `satyam-books-b8c-fe`.

### 2026-12-17 — Satyam: Accounting B8b report catalogue

- `accounting-service` `src/reports/`: 47 registers and the computed reports of Spec 3 §16 (cash-basis P&L, P&L by channel, ratios, movement of equity, bank and cash book, bank reconciliation, trial balance by period, GST liability, GSTR-9 pack); `platform-web` viewer: account picker, cash basis, notes, compact registers. No new tables or dependencies.
- Details and a testing guide: `docs/accounting/27-b8b-reports.md`. Branches `satyam-books-b8b-be`, `satyam-books-b8b-fe`.

### 2026-12-17 — Satyam: Accounting B8a report screens

- `platform-web` `src/accounting/reports/`: Reports home, the report viewer (period presets, compare, month columns, Schedule III, drill-down, checks, Explain, saved views, Excel/PDF/CSV) and Scheduled Reports; the Reports menu lists the main statements.
- Details and a testing guide: `docs/accounting/26-b8a-screens.md`. Branch `satyam-books-b8a-fe`.

### 2026-12-17 — Satyam: Accounting B8a reports (backend)

- `accounting-service` `src/reports/`: one report shape for the viewer and exports; Profit and Loss, Balance Sheet (Zoho layout and Schedule III), Cash Flow, AR/AP ageing; compare and month columns, drill-down, checks; CSV, Excel and PDF; saved views; scheduled reports through the sending log. Migration `1766390400000-BooksReports`. No new dependency (Excel written in-house, see ADR-B020).
- Details: `docs/accounting/25-b8a-reports.md`. Branch `satyam-books-b8a-be`.

### 2026-12-17 — Satyam: Accounting B7 screens

- `platform-web` `src/accounting/`: Automatic Postings, Opening Balances, Exchange Rates, Tally Import and Export; Month-End Close group (Close Checklist, Control Tie-outs, Currency Adjustments); currency on contacts and foreign invoices, bills and payments.
- Details and a testing guide: `docs/accounting/24-b7-screens.md`. Branch `satyam-books-b7-fe`.

### 2026-12-17 — Satyam: Accounting B7 automatic postings, close, FX, opening balances, Tally (backend)

- `accounting-service`: Spec 3 §9 default posting rules (installable per company; OMS orders become invoices, returns credit notes, warehouse GRNs Goods Received notes); control tie-outs; month-end close checklist with soft close, lock, reopen; foreign currency (rates, invoices and bills, payments with realised gain or loss, revaluation); opening balances (CSV, bill-wise, corrections); TallyPrime masters import and XML export. Migration `1766304000000-BooksAutomationClose`.
- Event contract for OMS, WMS and Recon: `docs/accounting/23-b7-automation-close.md`. Branch `satyam-books-b7-be`.

### 2026-12-16 — Satyam: Accounting B6 screens

- `platform-web` `src/accounting/gst/`: GST Filing menu (filing calendar, GSTR-1, GSTR-3B, GSTR-2B matching, ITC register, reverse charge, e-invoices, e-way bills) and TDS Challans, Form 26Q, Form 26AS, TCS Register under GST & TDS; e-invoice line on the invoice page. Works with files until a GSP is chosen.
- Details and a testing guide: `docs/accounting/22-b6-screens.md`.

### 2026-12-16 — Satyam: Accounting B6 GST and compliance (backend)

- `accounting-service` `src/gst/` and `src/tax/tds-returns*`: GSTR-1 (portal JSON, lock after filing), GSTR-3B (workings, set-off journal), GSTR-2B matching, ITC register, reverse-charge self-invoices, e-invoices and e-way bills (JSON for the government tools, numbers recorded by hand, TEST stand-in), filing calendar, TDS challans, 26Q data, 26AS, TCS register. Migration `BooksGstCompliance`.
- New setting `BOOKS_GSP_MODE` (`none` by default; `mock` is refused in production).
- Details: `docs/accounting/21-b6-gst-compliance.md`.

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
