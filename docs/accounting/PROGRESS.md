# Books (Accounting) — progress and session handoff

**A new Claude session starts with `SESSION-HANDOFF.md` (in this folder), then this file and `NOTES.md`.**

Owner: Satyam · Branch: `satyam-feat` · Service: `app/backend/accounting-service` (port 3006) · Spec: D2C OS Build Spec 3 (Books), on top of Spec 0 (Platform Foundation).

## Where we are (updated 2026-12-17)

| Phase | Scope                                                                                                                   | Status                                                                 |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| B0    | Foundation: `books` schema, RLS, paise money, numbering, legal entities                                                 | Done, merged                                                           |
| B1    | Ledger core: chart of accounts, journals, periods, posting engine, TB, GL                                               | Done, merged (BE PR #7, screens PR #8)                                 |
| B2    | Tax engine: GST, TDS, TCS, GST registrations (`04-b2-tax.md`, `05-b2-screens.md`)                                       | Done, merged (PRs #9, #10)                                             |
| B3    | Sales documents (five parts, ADR-B011)                                                                                  | Done, merged (PRs #11–#20)                                             |
| B4    | Purchases, one phase (`16-b4-purchases.md`, `17-b4-screens.md`, ADR-B015)                                               | BE merged (PR #21), screens built                                      |
| B5    | Banking, one phase (`18-b5-banking.md`, `19-b5-screens.md`, ADR-B016)                                                   | Done, merged (PRs #25, #26)                                            |
| UI    | Books in the platform design (`20-books-design.md`, ADR-B017)                                                           | Done, in `satyam-feat` (c5e26e9)                                       |
| B6    | GST and compliance outputs, one phase (`21-b6-gst-compliance.md`, ADR-B018)                                             | Backend and screens built (`satyam-books-b6-be`, `satyam-books-b6-fe`) |
| B7    | Automatic postings, close, foreign currency, opening balances, Tally, one phase (`23-b7-automation-close.md`, ADR-B019) | Backend and screens built (`satyam-books-b7-be`, `satyam-books-b7-fe`) |
| B8    | Reports, auditor pack, acceptance tests, performance, in four parts (`25-b8a-reports.md`, ADR-B020)                     | B8a–B8c merged; B8d built (`satyam-books-b8d-be`)                      |

## Exactly where it stopped

- `satyam-feat` (`4af5694`) has B0–B6 and the UI revamp (`20-books-design.md`, ADR-B017).
- **B6 backend** on **`satyam-books-b6-be`** (`21-b6-gst-compliance.md`, ADR-B018). Lead decisions: one phase; files now, GSP later.
  - GSTR-1 with JSON and the lock after filing; GSTR-3B with the set-off journal; 2B matching; ITC register; reverse-charge self-invoices; e-invoices and e-way bills (JSON, record by hand, TEST stand-in); filing calendar; TDS challans, 26Q data, 26AS; TCS register.
  - 253 unit and 115 integration tests (9 new for acceptance scenarios 3, 4, 9, 10, 11).
- **B6 screens** on **`satyam-books-b6-fe`** (`22-b6-screens.md`, with a step-by-step testing guide): GST Filing menu (calendar, GSTR-1, GSTR-3B, 2B matching, ITC, reverse charge, e-invoices, e-way bills) and TDS Challans, 26Q, 26AS, TCS under GST & TDS. Two backend changes on `satyam-books-b6-be`: the calendar starts at the Books start date; the GSTR-3B late-fee estimate is capped.
- **B7 backend** on **`satyam-books-b7-be`** (`23-b7-automation-close.md`, ADR-B019). Lead decisions: one phase; full foreign currency; TallyPrime XML both ways.
  - Spec 3 §9 default rules (installable, with sample events and a "send a test event" for test companies); OMS orders become invoices and reversals credit notes; warehouse GRN events become Goods Received notes.
  - Control tie-outs; the month-end close checklist with soft close, lock and reopen.
  - Foreign currency: rates, USD (etc.) invoices and bills, foreign payments with realised gain or loss, month-end revaluation.
  - Opening balances (CSV template, bill-wise, corrections); Tally masters import with mapping, ledgers and vouchers export.
  - 328 unit and 128 integration tests (13 new for acceptance scenarios 1, 2, 7, 12, 13, 16).
- **B7 screens** on **`satyam-books-b7-fe`** (`24-b7-screens.md`, with a step-by-step testing guide): Automatic Postings, Opening Balances, Exchange Rates, Tally Import and Export under Accountant; new Month-End Close group (Close Checklist, Control Tie-outs, Currency Adjustments); currency on contacts, foreign invoices, bills and payments.
- **B8a backend** on **`satyam-books-b8a-be`** (`25-b8a-reports.md`, ADR-B020). Lead decisions: B8 in four parts; Excel exports (written by Books, no new dependency).
  - One report shape for the viewer and the exports; Profit and Loss and Balance Sheet (Zoho layout and Schedule III), Cash Flow (indirect), AR and AP ageing (summary and details) tied to the control accounts; compare, month and quarter columns, drill-down, Explain, checks.
  - CSV, Excel and PDF exports; saved views; scheduled reports through the sending log.
  - 349 unit and 137 integration tests (9 new for scenario 15).
- **B8a screens** on **`satyam-books-b8a-fe`** (`26-b8a-screens.md`, with a step-by-step testing guide): Reports home (all reports by group, search, saved views), the report viewer (choices in the URL, drill-down to the ledger and documents, checks, Explain, Save view, Schedule, Excel/PDF/CSV) and Scheduled Reports. Two backend changes on `satyam-books-b8a-be`: blank parent amounts; balance sheet compares with the month before.
- **B8b** on **`satyam-books-b8b-be`** and **`satyam-books-b8b-fe`** (`27-b8b-reports.md`, with a testing guide): the rest of the Spec 3 §16 catalogue — 47 registers (sales, receivables, purchases, banking, accountant, GST, TDS, inventory) and computed reports (cash-basis P&L, P&L by channel, ratios, movement of equity, bank and cash book, bank reconciliation statement, trial balance by period, GST liability, GSTR-9 pack). 351 unit and 142 integration tests; every report runs in the integration test with its checks tied.
- **B8c** on **`satyam-books-b8c-be`** and **`satyam-books-b8c-fe`** (`28-b8c-audit.md`, ADR-B021, with a testing guide): auditor pack (ZIP of 26 Excel reports and a contents sheet with checks and warnings) and read-only auditor access for one company and year (Month-End Close → Audit). Auditor logins wait for B-14; locally "Try as this auditor". 356 unit and 145 integration tests.
- **B8d** on **`satyam-books-b8d-be`** (`29-b8d-acceptance-performance.md`, ADR-B022, with a testing guide): journal lines partitioned by month; daily totals per account that the trial balance and statements read (10-million-line test in `test/b8d-perf.int-spec.ts`); acceptance scenarios 5, 6 and the tenant sweep of 17 added — all 17 scenarios mapped to tests, 14 and the role check of 17 wait for B-14. Backend only; no screen changes.
- Both team shells leave out the Books route (`20-books-design.md`).
- 29 points for the client (CA) sent as `Accounting Module Points to Align.xlsx`; responses pending. B6 adds questions 30–33 (`21-b6-gst-compliance.md`), B7 34–38 (`23-b7-automation-close.md`), B8a 39–41 (`25-b8a-reports.md`), B8b 42–44 (`27-b8b-reports.md`), B8c 45–47 (`28-b8c-audit.md`), B8d 48–49 (`29-b8d-acceptance-performance.md`).

## Next steps (in order)

1. PR for B8d into `satyam-feat`. Try B8a–B8d with `26-b8a-screens.md`, `27-b8b-reports.md`, `28-b8c-audit.md` and `29-b8d-acceptance-performance.md`. Try B6 and B7 by hand with `22-b6-screens.md` and `24-b7-screens.md` (test company).
2. Books phases B0–B8 are built. Left: parity sign-off on a pilot brand (Spec 3 §17), scenario 14 and roles when B-14 lands, GSP and AA when chosen.
3. Tell Gaurav and Nisha what the shell needs for Books (`20-books-design.md`, "Merging with the team's shell").
4. Before the first live filing: upload one real GSTR-1 JSON in the offline tool, one IRP and one e-way bill JSON in the bulk tools, and load the 26Q CSVs in the RPU, to confirm the schemas.
5. Ask the client for one real HDFC and one ICICI CSV export (any month, amounts can be masked) to confirm the layouts.
6. When the Points-to-Align responses arrive: one batch of fixes (`SESSION-HANDOFF.md` §6).

## Open questions

Satyam is the lead (decides project questions); the client is the CA (tax and business questions).

1. Lead: GSP provider — still open; B6 works with files (ADR-B018). Account-aggregator TSP still open: B5 imports CSV only until then.
2. Team (FYI from B3e): `npm audit` already lists advisories in packages the whole repo uses (NestJS, Sentry, multer, bull, typeorm, react-router…). B3e adds none (the list is the same before and after). Worth a shared upgrade pass. Real email/WhatsApp delivery waits for the platform notification service.
3. Lead: permissions/approval chains: auth-service has no tokens/permissions yet (B-14).
4. Do OMS/WMS/Recon events carry document dates (e.g. `invoice_date`) explicitly?
5. One-platform deployment: platform-web calls each service on its own URL (`ACCOUNTING_API_BASE_URL`); an API gateway/ingress path routing would remove per-service URLs — team decision.
6. Client (CA) to confirm the tax rule tables and business facts (see `04-b2-tax.md`, law changes after the spec).
7. Team OK with shared UI helpers in `platform-web/src/shared/` (format, Modal, Tabs…) for all modules?
8. CA (B4): 25. MSME 45-day rule — warnings and a pay-by date only, or also a report of deductions at risk at year end? 26. TDS on bills whose GST is shown separately is on the taxable value (CBDT circular 23/2017): confirm. 27. TDS on advances paid to vendors, and 194Q on purchases of goods: needed now?
9. WMS team: they own nothing of purchasing in Books' design (ADR-B015) and send goods receipts with their GRN id; please confirm they agree before they build receiving.
10. Lead: documents inbox (OCR) — which OCR provider or library, and where files are stored (platform).
11. CA (B5): which banks and cards does the client use (parsers beyond HDFC/ICICI)? Is a gateway payout (Razorpay settlement) booked against a clearing account per gateway — to agree with Recon in step 3?

## Session log

### 2026-12-17 (7)

- B8d on `satyam-books-b8d-be` (`29-b8d-acceptance-performance.md`, ADR-B022). Lead decisions: roles and approvals wait for the platform (B-14); partition by month and keep totals.
- First design kept monthly totals and read part months from lines: 109 ms at 240,000 lines for part months, so about 4.5 s at 10 million. Changed to daily totals: no line reads for any dates.
- Verified: 365 unit tests, 151 integration tests in 15 suites (perf suite skipped unless `BOOKS_PERF_LINES`), the 10-million-line run, lint, typecheck, build.

### 2026-12-17 (6)

- B8c on `satyam-books-b8c-be` and `satyam-books-b8c-fe` (`28-b8c-audit.md`, ADR-B021).
- Browser run: pack made and downloaded (27 files open in Excel), auditor banner, invoices refused for an auditor. Found and fixed: in auditor mode the report viewer opened on "This month" and was refused — it now opens on the audit year.
- Verified: 356 unit tests, 145 integration tests in 14 suites, 173 web tests, lint, typecheck, build.

### 2026-12-17 (5)

- B8b on `satyam-books-b8b-be` and `satyam-books-b8b-fe` (`27-b8b-reports.md`).
- Found by the browser run and fixed: wide registers scrolled sideways (compact columns, wrapping text, empty Cess column left out); one-account bank book showed an "All accounts" total. A catalogue code clash (`fx_gain_loss`) found by the run-every-report test.
- Verified: 351 unit tests, 142 integration tests in 13 suites, 169 web tests, lint, typecheck, build.

### 2026-12-17 (4)

- B8a screens on `satyam-books-b8a-fe` (`26-b8a-screens.md`).
- Found by the browser run and fixed: parent accounts showed ₹0.00 above their sub-accounts; the balance sheet's "previous period" compared with the day before (now the month before).
- Verified: 167 web tests, `tsc`, lint, build; browser run of every report against the integration-test data, drill-downs, an Excel download and a schedule sent now.

### 2026-12-17 (3)

- B8a backend on `satyam-books-b8a-be` (`25-b8a-reports.md`, ADR-B020): report viewer shape, P&L, balance sheet, cash flow, AR/AP ageing, exports, saved views, scheduled reports.
- `exceljs` (approved) not added: its zip readers carry open advisories; Books writes .xlsx itself.
- The B7 integration test now undoes later migrations first (as the GST one does).
- Verified: 349 unit tests, 137 integration tests in 12 suites, lint, prettier, typecheck.

### 2026-12-17 (2)

- B7 screens on `satyam-books-b7-fe` (`24-b7-screens.md`).
- Found by the browser run and fixed: posted opening balances showed raw numbers instead of rupees.
- Verified: 158 web tests, `tsc`, lint, build; browser run of every B7 page against the integration-test data, Tally upload through the screen.

### 2026-12-17

- B7 backend on `satyam-books-b7-be` (`23-b7-automation-close.md`, ADR-B019): defaults of §9 with document writers, tie-outs, close checklist, foreign currency, opening balances, Tally.
- Fixed on the way: undoing a revaluation cancels both days; the B6 migration test undoes until its own tables go; `ck_invoices_source` and `ck_bills_source` allow `opening`.
- Verified: 328 unit tests, 128 integration tests in 11 suites, repo lint, typecheck and build.

### 2026-12-16 (3)

- B6 screens on `satyam-books-b6-fe` (`22-b6-screens.md`).
- Found by the browser run and fixed: dates wrapping; e-invoice and e-way bill tables scrolling sideways; the filing calendar showing months before the Books start date as late; an uncapped late-fee estimate (backend, on `satyam-books-b6-be`).
- Verified: 146 web tests, 253 backend unit tests, the B6 integration tests, repo lint, typecheck, tests and build.

### 2026-12-16 (2)

- B6 backend on `satyam-books-b6-be` (`21-b6-gst-compliance.md`, ADR-B018), cut from `satyam-feat` after the UI revamp.
- Found and fixed: IRP error codes did not fit a 16-character column; B5's migration test assumed banking was the last migration.
- Verified: 253 unit tests, 115 integration tests, repo lint, typecheck and build.

### 2026-12-16

- Books UI revamp on `satyam-books-ui-revamp` (`20-books-design.md`, ADR-B017), matching the Orders/Warehouse design of 14 Dec (`gaurav-feat`, `nisha-feat`).
- Found and fixed while mounting Books inside both shells: the shell's `.page-inner` rules turned the Books frame into a flex column (own `books-page` class, heavier frame selector, full width).
- Verified: 134 web tests, root lint, typecheck and build; Chrome run of the B5 April flow; screenshots at 1440/1280/820 px and inside both shells.

### 2026-12-13 (2)

- B5 screens on `satyam-books-b5-fe` (`19-b5-screens.md`): 11 pages under Banking. Backend addition: transfer suggestions carry the other account (`bankAccountId`).
- Found by the browser run and fixed: Banking Settings lost its "Saved." note; statement files read with `FileReader` (the test runner's `File` has no `.text()`).
- Verified: 130 web tests (23 new), root lint, typecheck, tests and build, 106 integration tests, Chrome run of the whole April flow to a ₹0 reconciliation.

### 2026-12-13

- B5 banking backend for `satyam-books-b5-be` (`18-b5-banking.md`, ADR-B016): bank accounts with opening balances, CSV statement import (HDFC, ICICI, generic) with duplicates refused, suggestions with Spec 3 confidence, rules that suggest, match / payment / categorise (split, GST) / transfer / EMI / exclude / unmatch, bulk, reconciliation to zero with lock and undo, transfers, loans with EMI schedules, settings.
- Found and fixed on the way: an expense recorded from a bank amount with paise (₹23.60) could not be split into amount and GST because the total was rounded to the rupee (expenses can now skip round-off); a B3 receivables test failed on dates after 10 Dec (made date-proof).
- Verified: 211 unit and 106 integration tests, root lint, typecheck, tests and build, upgrade with data (down and up), the walk-through steps against the built service.

### 2026-12-12

- B4 screens committed and pushed (`9cd3375`). Walkthroughs of B0–B4 for Satyam; project tracker and the 29 Points-to-Align sent to the client.
- B5 readiness checked; handoff for a new session written (`SESSION-HANDOFF.md`).

### 2026-12-10 (night, 4)

- B4 backend merged (PR #21). B4 screens on `satyam-books-b4-fe` (`17-b4-screens.md`): 22 pages under Purchases, vendor bank details, bills on the vendor's page. B4 complete.
- Found by the browser run and fixed: a vendor credit made from a bill copied GRNI as the account of received goods (now left to the service, which uses Inventory); a draft bill tied to an order showed "No purchase order" as its match.
- Note for everyone: in platform-web, `tsc -p .` checks nothing (references-only `tsconfig.json`); use `npm run typecheck` (`tsc -b`).
- Verified: 107 web tests (15 new), root lint, typecheck, tests and build, Chrome run on a fresh database against the built service.

### 2026-12-10 (night, 3)

- B3e screens merged (PR #20): B3 complete. B4 purchases backend on `satyam-books-b4-be` as one phase, Zoho Books style, with keys for the warehouse (`16-b4-purchases.md`).
- Found by the tests and fixed: the B2 GST engine decided intra/inter-state for purchases by our state (a Karnataka vendor billing us in Maharashtra came out as CGST+SGST); its unit test had the same assumption and was corrected.
- Verified: 192 unit tests, 92 integration tests (12 new), root checks, upgrade with data, built-service walk-through.

### 2026-12-10 (night, 2)

- B3e backend merged (PR #19). B3e screens on `satyam-books-b3e-fe` (`15-b3e-screens.md`); with them B3 is complete.
- Found by the browser run and fixed in the service: file names hidden by CORS (`Content-Disposition` now exposed); import problems repeated, named by code field, and nested address problems missed.
- Verified: 92 web tests, 168 unit and 80 integration tests, root checks, full Chrome run against the built service.

### 2026-12-10 (night)

- B3d screens merged (PR #18). B3e backend on `satyam-books-b3e-be` (`14-b3e-documents-messaging.md`).
- Lead decision (trusted libraries only): pdfmake and papaparse (MIT, maintained, no known vulnerabilities); ExcelJS rejected (2 high vulnerabilities in its zip reader, no release since 2024), so Excel output is CSV.
- Verified: 168 unit tests, 80 integration tests (8 new), root checks, upgrade with data, built service with PDFs looked at page by page.
- Bugs found and fixed while testing: the generic PDF route also caught `/statements/:id/pdf` (now one route per document); CSV rows with extra cells crashed the reader; a one-column CSV showed a delimiter warning.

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
