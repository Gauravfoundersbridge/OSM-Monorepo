# Books (Accounting) — progress and session handoff

**Paste this file (and `NOTES.md`) into a new Claude session to continue where we stopped.**

Owner: Satyam · Branch: `satyam-feat` · Service: `app/backend/accounting-service` (port 3006) · Spec: D2C OS Build Spec 3 (Books), on top of Spec 0 (Platform Foundation).

## Where we are (updated 2026-12-09)

| Phase | Scope                                                                             | Status                                         |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------- |
| B0    | Foundation: `books` schema, RLS, paise money, numbering, legal entities           | Done, merged                                   |
| B1    | Ledger core: chart of accounts, journals, periods, posting engine, TB, GL         | Done, merged (BE PR #7, screens PR #8)         |
| B2    | Tax engine: GST, TDS, TCS, GST registrations (`04-b2-tax.md`, `05-b2-screens.md`) | BE merged (PR #9); screens done, not committed |
| B3    | Sales documents                                                                   | —                                              |
| B4    | Purchases                                                                         | —                                              |
| B5    | Banking                                                                           | —                                              |
| B6    | GST outputs (e-invoice, e-way bill, GSTR-1/3B, 2B)                                | —                                              |
| B7    | Automatic postings from OMS/WMS/Recon, close, opening balances, Tally             | —                                              |
| B8    | Reports, auditor pack, acceptance tests, performance                              | —                                              |

## Exactly where it stopped

- `satyam-feat` (`9d544b7`) has B0, B1 backend (PR #7), B1 screens (PR #8) and the B2 tax engine backend (PR #9).
- B2 screens built on **`satyam-books-b2-fe`** (from `satyam-feat` at `9d544b7`), **uncommitted**: `platform-web/src/accounting/tax/`, menu and routes in `AccountingSection.tsx`, styles in `accounting.css`. Details and verification in `05-b2-screens.md`. With these, B2 is complete.

## Next steps (in order)

1. On Windows: `npm run start:dev -w accounting-service` and `npm run dev -w platform-web`, open http://localhost:3000/accounting → Tax Calculator, GST Registrations, TDS Register.
2. Commit on `satyam-books-b2-fe` (`feat(platform-web): accounting B2 tax screens`), push, PR into `satyam-feat`.
3. Send the tax questions in `04-b2-tax.md` to the CA / Founders Bridge.
4. Get approval for Playwright (PDFs), ExcelJS and a CSV parser (CLAUDE.md rule 10), then B3 sales on `satyam-books-b3-be`: contacts, items, invoices (using `GstService.compute`), credit notes, payments received, estimates.

## Open questions

Satyam is the lead (decides project questions); the client is the CA (tax and business questions).

1. Lead: GSP provider — decided to choose when B6 starts (mock until then). Account-aggregator TSP for B5 also open.
2. Lead: libraries for B3 — recommended pdfmake (PDF), ExcelJS (Excel), papaparse (CSV); waiting for approval.
3. Lead: permissions/approval chains: auth-service has no tokens/permissions yet (B-14).
4. Do OMS/WMS/Recon events carry document dates (e.g. `invoice_date`) explicitly?
5. One-platform deployment: platform-web calls each service on its own URL (`ACCOUNTING_API_BASE_URL`); an API gateway/ingress path routing would remove per-service URLs — team decision.
6. Client (CA) to confirm the tax rule tables and business facts (see `04-b2-tax.md`, law changes after the spec).
7. Team OK with shared UI helpers in `platform-web/src/shared/` (format, Modal, Tabs…) for all modules?

## Session log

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
