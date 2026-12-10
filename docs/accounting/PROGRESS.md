# Books (Accounting) — progress and session handoff

**Paste this file (and `NOTES.md`) into a new Claude session to continue where we stopped.**

Owner: Satyam · Branch: `satyam-feat` · Service: `app/backend/accounting-service` (port 3006) · Spec: D2C OS Build Spec 3 (Books), on top of Spec 0 (Platform Foundation).

## Where we are (updated 2026-12-10)

| Phase | Scope                                                                             | Status                                         |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------- |
| B0    | Foundation: `books` schema, RLS, paise money, numbering, legal entities           | Done, merged                                   |
| B1    | Ledger core: chart of accounts, journals, periods, posting engine, TB, GL         | Done, merged (BE PR #7, screens PR #8)         |
| B2    | Tax engine: GST, TDS, TCS, GST registrations (`04-b2-tax.md`, `05-b2-screens.md`) | BE merged (PR #9); screens done, not committed |
| B3    | Sales documents (five parts, ADR-B011)                                            | B3a–B3c merged; B3d BE merged, screens built   |
| B4    | Purchases                                                                         | —                                              |
| B5    | Banking                                                                           | —                                              |
| B6    | GST outputs (e-invoice, e-way bill, GSTR-1/3B, 2B)                                | —                                              |
| B7    | Automatic postings from OMS/WMS/Recon, close, opening balances, Tally             | —                                              |
| B8    | Reports, auditor pack, acceptance tests, performance                              | —                                              |

## Exactly where it stopped

- `satyam-feat` (`fb54eb0`) has B0–B2, B3a–B3c and the B3d backend (PRs #11–#17).
- B3d screens built on **`satyam-books-b3d-fe`** (from `fb54eb0`), **uncommitted**: Sales → Estimates, Sales Orders, Delivery Challans (one list/form/view for the three, a convert dialog for part invoicing) and Recurring Invoices (list, form, view with pause/resume/stop/run now). Invoices show "Made from"; converted drafts keep their order-line links when edited. Details are in `13-b3d-screens.md`. With these, B3d is complete.

## Next steps (in order)

1. On Windows: `npm run start:dev -w accounting-service` and `npm run dev -w platform-web`, then open http://localhost:3000/accounting → Sales → Estimates / Sales Orders / Delivery Challans / Recurring Invoices.
2. Commit on `satyam-books-b3d-fe` (`feat(platform-web): accounting B3d estimates, sales orders, challans, recurring invoice screens`), push, and open a PR into `satyam-feat`.
3. B3e (statements, reminders, PDFs, sending, import/export). First approve the libraries: pdfmake, ExcelJS, papaparse.
4. Waiting on the CA: the earlier list, plus questions 19–24.

## Open questions

Satyam is the lead (decides project questions); the client is the CA (tax and business questions).

1. Lead: GSP provider — decided to choose when B6 starts (mock until then). Account-aggregator TSP for B5 also open.
2. Lead: libraries for B3e — recommended pdfmake (PDF, MIT, open source), ExcelJS (Excel), papaparse (CSV); to decide at B3e.
3. Lead: permissions/approval chains: auth-service has no tokens/permissions yet (B-14).
4. Do OMS/WMS/Recon events carry document dates (e.g. `invoice_date`) explicitly?
5. One-platform deployment: platform-web calls each service on its own URL (`ACCOUNTING_API_BASE_URL`); an API gateway/ingress path routing would remove per-service URLs — team decision.
6. Client (CA) to confirm the tax rule tables and business facts (see `04-b2-tax.md`, law changes after the spec).
7. Team OK with shared UI helpers in `platform-web/src/shared/` (format, Modal, Tabs…) for all modules?

## Session log

### 2026-12-10 (evening, 4)

- B3d backend merged (PR #17); `try-sales-documents.ps1` now picks (or creates) a company with a GSTIN and stops on the first error.
- B3d screens on `satyam-books-b3d-fe` (`13-b3d-screens.md`).
- Verified: 78 web tests, full repo checks, and the browser run against the real service (estimate → order → part invoices → edited draft; challan; recurring run now).

### 2026-12-10 (evening, 3)

- B3c screens merged (PR #16). B3d backend on `satyam-books-b3d-be`:
  - estimates, sales orders, delivery challans: numbered when issued; convert to invoice (orders and challans in part) or to a sales order; invoiced quantity worked out from invoice lines;
  - recurring invoices: daily run with catch-up, draft fallback, pause/resume/stop/run now.
- Verified: 125 unit tests, 72 integration tests (7 new), upgrade on a database with data, walk-through. Two bugs found by the tests and fixed (date shift in plain SQL; a refused run not recorded).

### 2026-12-10 (evening, 2)

- B3c backend merged (PR #15). B3c screens on `satyam-books-b3c-fe` (`11-b3c-screens.md`):
  - payments received: list, record with oldest-first allocation and advance, view with apply/refund/void/undo;
  - credit notes: list, form copied from an invoice, view;
  - on the invoice: record payment, credit note, write-off, payments and credits.
- Invoice grid and totals moved into shared components.
- Verified: 67 web tests, full repo checks, browser run twice against the real service. One stale-balance bug was found in the browser run and fixed.

### 2026-12-10 (evening)

- B3b screens merged (PR #14). B3c backend on `satyam-books-b3c-be`:
  - payments received post on save (`RCPT/26-27/00001`);
  - invoice allocation, oldest due first by default;
  - bank charges to 6600, customer TDS to 1282, the extra to Customer advances;
  - credit notes (`CN/26-27/00001`) copied from an invoice, with GST reversed and the credit put on the invoice;
  - apply, refund and undo of each application; void of payments and credit notes; invoice write-off to Bad debts.
- Shared `SalesBuilder` (invoice and credit note GST/defaults).
- Verified:
  - 8 integration scenarios that check ledger open items against document balances after every step (suite 65);
  - 113 unit tests;
  - upgrade of a database that already holds invoices;
  - all 10 walk-through steps against the running service.

### 2026-12-10 (afternoon, 4)

- B3b backend merged (PR #13). B3b screens on `satyam-books-b3b-fe`: invoice list with tab counts, form with live GST and discounts, view with post / post anyway over credit limit / void / clone / mark sent, invoices on the customer page (`09-b3b-screens.md`). 55 web tests, full repo checks, browser run.

### 2026-12-10 (afternoon, 3)

- B3a screens merged (PR #12). B3b invoices backend: drafts with customer/item defaults and live GST, overall discount spread, posting with gapless `INV/26-27/00001`, journal (receivable open item / sales / output GST / round-off), credit hold and limit, locked periods, void with reversal, clone, mark sent, tabs with counts. 12 integration scenarios (suite 57), 97 unit tests.

### 2026-12-10 (afternoon, 2)

- B3a backend merged (PR #11). B3a screens on `satyam-books-b3a-fe`: Customers, Vendors (list, form with live GSTIN check, detail), Items (list and form). 48 web tests, full repo checks, browser run against the real service (`07-b3a-screens.md`).

### 2026-12-10 (afternoon)

- B3 planned in five parts (ADR-B011). B3a backend: contacts (customers/vendors, GST treatment, GSTIN, addresses, terms, credit limit, TDS/MSME) and items (goods/services, HSN/SAC, tax code, prices, default accounts), `externalRefs` for later module linking. 11 integration scenarios, 89 unit tests. Drafted the CA question list and explained GSP options.

### 2026-12-10

- Migrations now read the service `.env` (no more `$env:POSTGRES_PASSWORD`). Lead decisions recorded in `NOTES.md`.
- B1 screens and B2 backend merged into `satyam-feat` (PRs #8, #9). B2 screens on `satyam-books-b2-fe`: tax calculator, GST registrations, taxes, TDS settings, register, limits by vendor, certificates (`05-b2-screens.md`). 37 web tests, full repo checks, browser run against the real service.

### 2026-12-09 (night)

- B2 tax engine backend on `satyam-books-b2-be`: GST registrations, versioned tax rates, GST calculator, TDS sections/compute/register/thresholds/certificates, TCS. 42 rule tests, 9 integration scenarios, try-tax.ps1. ADR-B010 (law in code, choices in data).

### 2026-12-09 (evening)

- Cross-checked B1 backend merge into `satyam-feat` (`1bfe1cb`). Built B1 screens on `satyam-books-b1-fe` (see `03-b1-screens.md`): 27 web tests, build/lint/typecheck, full browser run against the real service.

### 2026-12-09 (later)

- Windows setup done (Node 22.23.4, Docker Postgres, `npm ci`); fixed stale build cache (`tsconfig.build.json`), password mismatch; `try-books.ps1` passes on Windows. B0+B1 committed and pushed (`210f87b`).
- Agreed branching per phase (ADR-B008). Built B1 completion on `satyam-books-b1-be` (see above).

### 2026-12-09

- Read all 5 specs; agreed plan B0–B8. Decisions: follow repo stack (TypeORM/class-validator/HTTP+Bull), build Books-local foundation, branch `satyam-feat`, backend + tests first.
- Brought `satyam-feat` up to `development` (`2bdcdbc`).
- Built B0 + B1 (details in NOTES.md and `01-ledger-core.md`). Updated root `PROGRESS.md` / `TASKS.md`.
- Added this handoff file and NOTES.md.
