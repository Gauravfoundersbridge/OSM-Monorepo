# Books (Accounting) — progress and session handoff

**Paste this file (and `NOTES.md`) into a new Claude session to continue where we stopped.**

Owner: Satyam · Branch: `satyam-feat` · Service: `app/backend/accounting-service` (port 3006) · Spec: D2C OS Build Spec 3 (Books), on top of Spec 0 (Platform Foundation).

## Where we are (updated 2026-12-09)

| Phase | Scope                                                                     | Status              |
| ----- | ------------------------------------------------------------------------- | ------------------- |
| B0    | Foundation: `books` schema, RLS, paise money, numbering, legal entities   | Done, not committed |
| B1    | Ledger core: chart of accounts, journals, periods, posting engine, TB, GL | Done, not committed |
| B2    | Tax engine: GST, TDS, TCS, GST registrations                              | **Next**            |
| B3    | Sales documents                                                           | —                   |
| B4    | Purchases                                                                 | —                   |
| B5    | Banking                                                                   | —                   |
| B6    | GST outputs (e-invoice, e-way bill, GSTR-1/3B, 2B)                        | —                   |
| B7    | Automatic postings from OMS/WMS/Recon, close, opening balances, Tally     | —                   |
| B8    | Reports, auditor pack, acceptance tests, performance                      | —                   |
| UI    | `platform-web` `/accounting` screens (start after B2 backend)             | —                   |

## Exactly where it stopped

- B0 + B1 core committed and pushed on `satyam-feat` (`210f87b`), verified on Windows with `try-books.ps1`.
- B1 completion (Zoho parity) is on branch **`satyam-books-b1-be`**, **uncommitted**: account types, reference/notes, clone, bulk, balances, ledger lookups, journal templates, recurring journals; migration `1765353600000-BooksLedgerParity`. Checklist `02-b1-parity.md`. Verified in the cloud workspace: 36 unit + 25 integration tests, migration up/down/up, lint/typecheck/prettier, service boots.

## Next steps (in order)

1. On Windows: `npm run build -w accounting-service`, `$env:POSTGRES_PASSWORD=...; npm run migration:run -w accounting-service`, restart the service, run `try-books.ps1` (now also covers templates, recurring journals and balances).
2. Commit on `satyam-books-b1-be` (`feat(accounting): B1 Zoho parity ...`), push, merge into `satyam-feat`.
3. Branch `satyam-books-b1-fe` from `satyam-feat`: B1 screens in `platform-web` `/accounting` — company switcher, chart of accounts (tree + balances), manual journals (list, form with line grid, detail, reverse, clone), templates, recurring journals, periods, posting exceptions, trial balance, general ledger. Separate PR from the backend (team rule).
4. Then B2 tax engine on `satyam-books-b2-be`.

## Open questions (waiting on lead/client)

1. GSP provider (ClearTax / Masters India / IRIS) and account-aggregator TSP — needed in B5/B6.
2. Approval for new dependencies before B3: Playwright (PDFs), ExcelJS, CSV parser.
3. Permissions/approval chains: auth-service has no tokens/permissions yet (B-14).
4. Do OMS/WMS/Recon events carry document dates (e.g. `invoice_date`) explicitly?

## Session log

### 2026-12-09 (later)

- Windows setup done (Node 22.23.4, Docker Postgres, `npm ci`); fixed stale build cache (`tsconfig.build.json`), password mismatch; `try-books.ps1` passes on Windows. B0+B1 committed and pushed (`210f87b`).
- Agreed branching per phase (ADR-B008). Built B1 completion on `satyam-books-b1-be` (see above).

### 2026-12-09

- Read all 5 specs; agreed plan B0–B8. Decisions: follow repo stack (TypeORM/class-validator/HTTP+Bull), build Books-local foundation, branch `satyam-feat`, backend + tests first.
- Brought `satyam-feat` up to `development` (`2bdcdbc`).
- Built B0 + B1 (details in NOTES.md and `01-ledger-core.md`). Updated root `PROGRESS.md` / `TASKS.md`.
- Added this handoff file and NOTES.md.
