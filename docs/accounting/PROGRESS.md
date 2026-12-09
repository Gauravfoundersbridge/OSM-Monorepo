# Books (Accounting) — progress and session handoff

**Paste this file (and `NOTES.md`) into a new Claude session to continue where we stopped.**

Owner: Satyam · Branch: `satyam-feat` · Service: `app/backend/accounting-service` (port 3006) · Spec: D2C OS Build Spec 3 (Books), on top of Spec 0 (Platform Foundation).

## Where we are (updated 2026-12-09)

| Phase | Scope                                                                     | Status                      |
| ----- | ------------------------------------------------------------------------- | --------------------------- |
| B0    | Foundation: `books` schema, RLS, paise money, numbering, legal entities   | Done, merged                |
| B1    | Ledger core: chart of accounts, journals, periods, posting engine, TB, GL | Done, merged (BE)           |
| B2    | Tax engine: GST, TDS, TCS, GST registrations (`04-b2-tax.md`)             | BE done, not committed      |
| B3    | Sales documents                                                           | —                           |
| B4    | Purchases                                                                 | —                           |
| B5    | Banking                                                                   | —                           |
| B6    | GST outputs (e-invoice, e-way bill, GSTR-1/3B, 2B)                        | —                           |
| B7    | Automatic postings from OMS/WMS/Recon, close, opening balances, Tally     | —                           |
| B8    | Reports, auditor pack, acceptance tests, performance                      | —                           |
| B1 UI | `platform-web` `/accounting` screens for B1 (`03-b1-screens.md`)          | Done, committed (`840dfdb`) |

## Exactly where it stopped

- B0 + B1 backend merged into `satyam-feat` (PR #7, `1bfe1cb`). B1 screens committed on `satyam-books-b1-fe` (`840dfdb`); PR into `satyam-feat` pending.
- B2 backend built on **`satyam-books-b2-be`** (branched from `satyam-books-b1-fe`, so its PR shows only B2), **uncommitted**: `src/tax/`, migration `1765526400000-BooksTaxEngine`, `test/tax.int-spec.ts`, `docs/accounting/try-tax.ps1`. Details in `04-b2-tax.md`.

## Next steps (in order)

1. On Windows: `npm run build -w accounting-service`, `$env:POSTGRES_PASSWORD="satyam-books"; npm run migration:run -w accounting-service`, restart the service, run `docs\accounting\try-tax.ps1`, look at Swagger (Books · GST, Taxes, TDS and TCS).
2. Commit on `satyam-books-b2-be` (`feat(accounting): B2 tax engine - GST, TDS, TCS`), push, PR into `satyam-feat` after the B1 screens PR.
3. B2 screens on `satyam-books-b2-fe`: Settings → GST registrations, Taxes, TDS deductor and certificates; TDS register and thresholds; GST/TDS calculator.
4. Then B3 sales documents on `satyam-books-b3-be`.

## Open questions (waiting on lead/client)

1. GSP provider (ClearTax / Masters India / IRIS) and account-aggregator TSP — needed in B5/B6.
2. Approval for new dependencies before B3: Playwright (PDFs), ExcelJS, CSV parser.
3. Permissions/approval chains: auth-service has no tokens/permissions yet (B-14).
4. Do OMS/WMS/Recon events carry document dates (e.g. `invoice_date`) explicitly?
5. One-platform deployment: platform-web calls each service on its own URL (`ACCOUNTING_API_BASE_URL`); an API gateway/ingress path routing would remove per-service URLs — team decision.
6. CA / Founders Bridge to confirm the tax rule tables (see `04-b2-tax.md`, law changes after the spec).
7. Team OK with shared UI helpers in `platform-web/src/shared/` (format, Modal, Tabs…) for all modules?

## Session log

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
