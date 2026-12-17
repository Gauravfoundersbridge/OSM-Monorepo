# Books (Accounting) — working notes

Running notes for the Books build: how it is put together, conventions, commands, gotchas. Plan and decisions: `README.md`. API and posting-rule format: `01-ledger-core.md`. Progress/handoff: `PROGRESS.md`.

## Repo facts that matter

- Monorepo, npm workspaces + Turborepo; Node 22 (`.nvmrc`); one root `package-lock.json`. Rules in root `CLAUDE.md` (one feature per reviewed commit, update `PROGRESS.md` every session, ask before new tools/deps or architecture changes).
- Each backend is its own NestJS 10 service; TypeORM 0.3 + Postgres; class-validator DTOs; services talk over HTTP clients (`src/clients/`) and Bull. A module never reads another module's tables.
- Tenant = `organisation_id`, sent as `x-organisation-id` header (until auth B-14). Actor = `x-user-id` header (else `system`).
- Shared DB `oms`; Books uses schema `books` and migrations table `books_typeorm_migrations`.
- Order-management (Gaurav) stores money as `numeric(12,2)` rupees; Books uses `bigint` paise — events into Books must carry paise.

## Code map (`app/backend/accounting-service/src`)

| Folder                  | What                                                                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `common/`               | `OrgContext` (transaction + `SET LOCAL app.organisation_id` for RLS), `OrganisationId`/`ActorId` decorators, paise money helpers, `BusinessRuleException` (422 with stable code) |
| `database/`             | `data-source.ts` (TypeORM CLI), `migrations/1765267200000-CreateBooksLedgerCore.ts` (+ spec)                                                                                     |
| `legal-entities/`       | Entity create = seed chart (116 accounts) + FY with 12 periods + `JV` series                                                                                                     |
| `ledger/`               | Accounts, chart template, fiscal calendar, periods (open/soft_closed/locked), numbering (gapless, FOR UPDATE), journals (draft/post/reverse), pure journal rules                 |
| `posting/`              | Pure template evaluator, rules (versioned), event inbox, exceptions, replay, simulate                                                                                            |
| `reports/`              | Trial balance, general ledger                                                                                                                                                    |
| `books/books.module.ts` | Wires everything; `BOOKS_ENTITIES` list                                                                                                                                          |

Tests: `src/**/*.spec.ts` (unit, no DB); `test/books.int-spec.ts` (real Postgres, `BOOKS_IT_DATABASE_URL`, must be non-superuser).

## Ledger rules (enforced in DB triggers too)

- Posted journal must balance (base too), ≥2 lines, header totals match — deferred constraint trigger at commit.
- Posted/reversed journals and lines are immutable; only posted → reversed (with `reversed_by_id`).
- No posting into locked periods or outside period dates. Manual entries refused in soft-closed periods; automatic ones post with `is_late_posting`.
- One event → one journal (unique `event_id`). Failures → `posting_exceptions` (never suspense); replay after fixing; locked period suggests the next open period's date.

## Local setup (Windows, PowerShell)

```powershell
cd C:\Users\mishr\OneDrive\Documents\OSM-Monorepo
nvm use 22            # or install Node 22.x; check: node -v
npm ci                # installs ALL workspaces into root node_modules (fixes rimraf / typeorm not found)
npm run build -w accounting-service
npm test -w accounting-service
```

Database and migrations:

```powershell
copy infra\docker\.env.example infra\docker\.env      # set POSTGRES_PASSWORD
docker compose -f infra/docker/docker-compose.yml up -d oms-postgres
copy app\backend\accounting-service\.env.example app\backend\accounting-service\.env   # same POSTGRES_PASSWORD, AUTH_DISABLED=true
npm run build -w accounting-service
npm run migration:run -w accounting-service            # also migration:show / migration:revert
npm run start:dev -w accounting-service                # http://localhost:3006/books/entities
```

Integration tests need a throw-away DB and a **non-superuser** role (the Docker `oms` user is superuser, which bypasses RLS):

```sql
CREATE ROLE books_it LOGIN PASSWORD 'books_it';
CREATE DATABASE oms_books_it OWNER books_it;
```

```powershell
$env:BOOKS_IT_DATABASE_URL="postgres://books_it:books_it@localhost:5432/oms_books_it"
npm run test:int -w accounting-service
```

## Swagger (API docs)

With `API_DOCUMENTATION=true` in `app/backend/accounting-service/.env`, open **http://localhost:3006/api-docs** (JSON: `/api-docs-json`). Endpoints are grouped by Zoho area (Legal entities, Chart of accounts, Manual journals, …). In "Try it out" fill the `x-organisation-id` header (dev tenant `00000000-0000-4000-8000-000000000001`). Field docs come from the DTOs automatically (Nest swagger CLI plugin in `nest-cli.json`), so request classes must live in `*.dto.ts` files and responses in `*.entity.ts` / `*.entities.ts`.

## Tax engine (B2)

Law tables live in `app/backend/accounting-service/src/tax/rules/*.ts`, one row per change with `from`/`to` and its legal basis. To change a rate or limit: close the current row (`to: day before`), add a new row, add a test in the matching `*.spec.ts`. Company data (GSTINs, rate list, certificates, TAN) is in `books.gst_registrations`, `tax_rates`, `tax_settings`, `tds_certificates`; TDS register in `tds_deductions`. Walk-through: `docs\accounting\try-tax.ps1`. Details: `04-b2-tax.md`.

## Contacts and items (B3a)

Books' own customer/vendor and item lists (`books.contacts`, `books.items`). Ids from other modules go in `externalRefs` (`oms.customerId`, `wms.skuId`); find with `?externalRef=key:value`. A form error returns every problem in `errors[]`. Walk-through: `docs\accounting\try-contacts.ps1`. Details: `06-b3a-contacts-items.md`.

## Invoices (B3b)

Drafts have no number; posting allocates `INV/{fy}/00001` (series `invoice`, gapless, seeded on first use) and writes one journal (source `invoice`). The receivable line carries `sub_ledger_kind = 'invoice'` and the invoice id, so `GET /books/ledger/open-items?account=accounts_receivable&subLedgerKind=invoice` lists what each invoice still owes. A posted invoice is never edited: void (reversal, only while nothing is applied) or a credit note. Walk-through: `docs\accounting\try-invoices.ps1`. Details: `08-b3b-invoices.md`.

## Payments received and credit notes (B3c)

- **Payments** post on save (`RCPT/{fy}/00001`, series `payment_received`). **Credit notes** are numbered at posting (`CN/{fy}/00001`, series `credit_note`, journal source `credit_note`).
- Every use of a payment or credit note is a row in `books.receivable_applications`. A use is one of:
  - on an invoice;
  - a refund;
  - a write-off.
- Rows booked inside the document's own journal have no `journal_id`. A later apply has its own journal, and an undo writes `undo_journal_id`.
- Balances are kept on the documents: invoice `balance_paise`; payment `applied`/`refunded`/`unapplied`; credit note `applied`/`refunded`/`balance`.
- Open items:
  - invoices `invoice` on 1200;
  - payment advances `payment` on 2130;
  - credit note credit `credit_note` on 1200.
- The shared invoice and credit note logic is in `src/sales/sales-builder.ts`.
- Walk-through: `docs\accounting\try-payments.ps1`. Details: `10-b3c-payments-credit-notes.md`.

## Estimates, sales orders, challans, recurring invoices (B3d)

- Estimates, orders and challans live in one table, `books.sales_documents` (`kind`), with no journals. They are numbered when issued: series `estimate` (EST), `sales_order` (SO) and `delivery_challan` (DC).
- They become invoices through `InvoicesService.createIn(manager, …, origin)`:
  - each invoice keeps `source_document_id`, and its lines keep `source_line_id`;
  - invoiced quantity = sum of those invoice lines on invoices not void (drafts count);
  - `checkSourceLines` stops an invoice going beyond an order line, and stops a manual invoice claiming one.
- Recurring invoices (`books.recurring_invoices`, lines as JSON) make invoices with source `recurring` and `recurring_profile_id`. There is a unique index on (profile, invoice date).
  - The scheduler (`RecurringInvoicesScheduler`, 00:45 IST, off with `BOOKS_SCHEDULER_ENABLED=false`) reads across organisations through the `scheduler_scan` policy.
  - A refused draft keeps `next_run_date` and saves `last_error`. A refused posting leaves a draft.
- Raw SQL returning a `date` column: select it as `::text`, or it comes back as a JS Date shifted by the time zone.
- Walk-through: `docs\accounting\try-sales-documents.ps1`. Details: `12-b3d-sales-documents.md`.

## PDFs, statements, sending, reminders, import/export (B3e)

- Code in `src/documents/`. PDFs with pdfmake 0.3 (`PdfService`), locked to its own font files; layouts are pure functions in `pdf-layouts.ts`.
- pdfmake's font code is ESM. Node 22 loads it natively (`require(esm)`); Jest cannot, so both Jest configs compile those packages (`transformIgnorePatterns`) and map `#binary-trie` to `test/shims/binary-trie.ts`. If pdfmake is upgraded and Jest breaks, look there first.
- Sending: Books' own outbox `books.outbound_messages` plus a `MessageSender` (token `BOOKS_MESSAGE_SENDER`). Today `NoProviderSender` leaves messages `queued`. Do not change `notification-service` (platform team); connect it by writing a new sender.
- Reminders: `reminder_rules` (offset from the due date), `reminder_log` unique per invoice and rule (written first, so two servers cannot send twice), daily at 08:15 IST through the `scheduler_scan` policy, off with `BOOKS_SCHEDULER_ENABLED=false`.
- CSV: write with `toCsv` (BOM, CRLF, formula guard), read with `readCsv` (papaparse). Imports validate each row with the API's own DTO classes, then create it in a savepoint; a preview rolls everything back.
- PDFs and CSVs in the web app: fetch them with `fetchFile` (`documents/documentsApi.ts`), never a plain link, because the tenant header must be sent. The service exposes `Content-Disposition` in CORS so the file keeps its name.
- Route order matters: a parameter route such as `:resource/:id/pdf` also matches `statements/:id/pdf`. Write the paths out.
- Walk-through: `docs\accounting\try-documents.ps1`. Details: `14-b3e-documents-messaging.md`.

## Purchases (B4)

- Code in `src/purchases/`. `PurchaseBuilder` is the purchase twin of `SalesBuilder`; `PayablesService` the twin of `ReceivablesService` (open items `bill`, `payment_made`, `vendor_credit` on Accounts payable / Vendor advances).
- Goods received post Dr Inventory, Cr GRNI (open item `purchase_receive`). A bill line on a PO line (goods) or on a received line clears GRNI oldest receipt first (`bill_receive_matches`); price difference to `purchase_price_variance`. Voiding the bill deletes its matches, so the goods are unbilled again.
- Three-way match runs at posting; `acceptVariance` + note overrides. Tolerances in `purchase_settings`.
- TDS: `TdsService.recordIn` inside the bill's transaction; the deduction's `journal_id` is the bill's journal; void calls `reverseIn`.
- GST engine: for purchases the supplier state is the vendor's GSTIN state (fixed in B4). Overseas vendor = treatment `export_with_payment`, place of supply 96, reverse charge on.
- Warehouse receipts: `source: 'wms'` + `externalId`, advisory lock then lookup, so retries are safe; posted as automatic (late into a soft-closed period).
- Walk-through: `docs\accounting\try-purchases.ps1`. Details and the WMS contract: `16-b4-purchases.md`.

## Banking (B5)

- Code in `src/banking/`. Pure logic in `statement-parser.ts` and `banking-rules.ts` (unit tested); services share `BankingSupport`.
- `bank_clearings`: one row per journal line on a bank's ledger account that the bank has shown (`bank_transaction_id`) and/or a reconciliation covered (`reconciliation_id`). Signed as the bank sees it (money in positive). Never put a flag on `journal_lines` (immutable).
- Opening balance = journal against `opening_balance_offset` + a completed reconciliation with `is_opening`. Import skips lines on or before `opening_date`.
- Every action runs through `BankTransactionsService.act` (lock the line, check it is uncategorised, log with the suggestions shown). B3/B4 documents are created with `createIn` inside the same transaction; bulk uses one savepoint per line.
- Expenses from bank lines pass `roundOff: false` (the bank amount is exact) and use `amountBeforeTax` to find the amount before GST.
- Fingerprint = sha256 of date, amounts, reference, narration + the occurrence number among identical lines in the file; unique per bank account (`ON CONFLICT DO NOTHING`).
- Walk-through: `docs\accounting\try-banking.ps1`. Details: `18-b5-banking.md`.
- Screens in `platform-web/src/accounting/banking/`. Every line action goes through `LinePanel`; confirming a rule suggestion calls the bulk endpoint for that one line so the rule's contact and GST are used. The reconciliation page recomputes the summary live with `liveSummary` (same formula as `reconSummary` in the service) and saves ticks before completing.

## Running the screens

```powershell
npm run start:dev -w accounting-service     # API on http://localhost:3006 (AUTH_DISABLED=true in its .env)
npm run dev -w platform-web                 # http://localhost:3000/accounting
```

The web app reads the API URL from `VITE_ACCOUNTING_API_BASE_URL` (`app/frontend/platform-web/.env`, default `http://localhost:3006`); in Docker it comes from `ACCOUNTING_API_BASE_URL` via `env.sh`. First visit with no company shows "Set up your books". To start over locally, pick another company or reset the database (`down -v`). Screen lists: `03-b1-screens.md` (ledger), `05-b2-screens.md` (tax: left menu → Tax, Tax settings), `07-b3a-screens.md` (Items, Sales → Customers, Purchases → Vendors), `09-b3b-screens.md` (Sales → Invoices), `11-b3c-screens.md` (Sales → Payments Received, Credit Notes), `13-b3d-screens.md` (Sales → Estimates, Sales Orders, Delivery Challans, Recurring Invoices), `15-b3e-screens.md` (PDF / Send on documents, customer statement, Documents and messages), `17-b4-screens.md` (Purchases: Expenses, Purchase Orders, Goods Received, Bills, Payments Made, Vendor Credits, Payment Runs, Purchase Settings), `19-b5-screens.md` (Banking: accounts, import, line panel, reconcile, Bank Rules, Transfers, Loans and EMIs, Banking Settings). The tax calculator needs a GST registration first (Tax settings → GST Registrations).

## Decisions by the lead (Satyam)

- 10 Dec: migrations read `app/backend/accounting-service/.env` (Node's built-in `process.loadEnvFile`, no new package); shell variables still override.
- 10 Dec: GSP (ClearTax / Masters India / IRIS) decided when B6 starts; mock until then.
- 13 Dec: B5 as one phase; statements CSV only; opening balances in B5; HDFC/ICICI from the banks' published layouts (no samples yet).
- 10 Dec: B3e libraries, trusted only: pdfmake (PDF) and papaparse (CSV reading); ExcelJS rejected (known high vulnerabilities), Excel output is CSV. See ADR-B014.
- The client is the CA: all tax-rule and business questions go to them (`04-b2-tax.md`).

## Branches

`satyam-feat` is the Books integration branch. Each phase gets its own branch from it (`satyam-books-b1-be`, `satyam-books-b1-fe`, `satyam-books-b2-be`, …), merged back after review; `satyam-feat` → `development` by PR.

## Gotchas

- OneDrive folder: if `npm ci` is slow or fails with EPERM, pause OneDrive sync for the repo (node_modules is huge) or move the repo outside OneDrive.
- Line endings: Windows git uses CRLF (`core.autocrlf=true`); files may show modified only by line endings — `git diff --ignore-cr-at-eol` to check.
- VS Code "Cannot find module 'typeorm'" = dependencies not installed; after `npm ci` run "TypeScript: Restart TS Server".
- `migration:run` reads env vars from the shell, not from `.env` (same as OMS).

- `Cannot find module ...dist\main` on `start:dev`: stale TypeScript build cache. Fixed 2026-12-09 by keeping the build cache inside `dist` (`tsconfig.build.json` → `tsBuildInfoFile`), so `deleteOutDir` clears both. Other services still have the old setting.
- `password authentication failed for user "oms"`: `infra/docker/.env` and the service `.env` must hold the same password (migrations read the service `.env` since 10 Dec; a `$env:POSTGRES_PASSWORD` set in the window still wins, so close old windows that set a different one), and Postgres only takes the password when its volume is first created — after changing it run `docker compose -f infra/docker/docker-compose.yml down -v` and `up -d` again (wipes local data).

- Books screens follow the platform design (ADR-B017): colours only through tokens (`var(--accent)`…), classes under `.accounting`, sidebar entries in `accounting/menu.ts` (a new screen = a line there plus its route). Don't add a CSS library or web fonts.

- GST outputs (B6): pure rules in `src/gst/*-rules.ts`; anything that would call a GSP goes through `GstAdapter` (`BOOKS_GSP_MODE=none|mock`). Integration tests set `mock`; never set it on a server customers use.

- Automatic postings (B7): default rules in `src/automation/default-rules.ts`, every rule has a sample in `event-contracts.ts` and is tested against it; documents behind events in `event-documents.service.ts` (only for rules with a `default_key`). Foreign documents: rupee columns stay the truth, `fc_*` columns are the party's currency; never put foreign amounts in `*_paise` columns. Opening invoices and bills have `source = 'opening'` and are left out of every GST query. Raw SQL dates: cast `::text` (Windows runs in IST).

## Prompt to restart a session

> I'm Satyam, building the Books (accounting) module of D2C OS in OSM-Monorepo (`app/backend/accounting-service`, branch `satyam-feat`). Read `CLAUDE.md`, `docs/accounting/PROGRESS.md`, `docs/accounting/NOTES.md`, `docs/accounting/README.md` and `docs/accounting/01-ledger-core.md`, then continue with the next step in PROGRESS.md. Specs 0–4 PDFs attached.
