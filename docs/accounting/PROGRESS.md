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

- B0 + B1 code is in the working tree on `satyam-feat`, **uncommitted**, waiting for review → one commit → PR into `development`.
- Verified in the cloud workspace: build, lint, typecheck, prettier, all unit tests (30 Books), 18 Postgres integration scenarios, migration up/down/up.
- On the Windows machine dependencies were **not installed yet** (no `node_modules`) → `rimraf`/`typeorm` not found. Fix: `npm ci` at repo root (see NOTES.md → Local setup).

## Next steps (in order)

1. `npm ci` at repo root on Windows; `npm run build -w accounting-service`; `npm test -w accounting-service`.
2. Start Postgres (`docker compose -f infra/docker/docker-compose.yml up -d oms-postgres`), run `migration:run`.
3. Review B0+B1, commit (`feat(accounting): books ledger core (B0+B1)`), PR into `development`.
4. B2 tax engine: `src/tax/` — GST registrations table, `TaxService.computeGst` (intra/inter, B2B/B2C, SEZ, export with/without LUT, RCM, cess, rounding), TDS sections + thresholds + lower-deduction certificates, TCS 206C(1H); rate tables versioned by effective date; heavy unit tests for Founders Bridge review.
5. Then B3 sales (needs approval for Playwright/ExcelJS/CSV parser first).

## Open questions (waiting on lead/client)

1. GSP provider (ClearTax / Masters India / IRIS) and account-aggregator TSP — needed in B5/B6.
2. Approval for new dependencies before B3: Playwright (PDFs), ExcelJS, CSV parser.
3. Permissions/approval chains: auth-service has no tokens/permissions yet (B-14).
4. Do OMS/WMS/Recon events carry document dates (e.g. `invoice_date`) explicitly?

## Session log

### 2026-12-09

- Read all 5 specs; agreed plan B0–B8. Decisions: follow repo stack (TypeORM/class-validator/HTTP+Bull), build Books-local foundation, branch `satyam-feat`, backend + tests first.
- Brought `satyam-feat` up to `development` (`2bdcdbc`).
- Built B0 + B1 (details in NOTES.md and `01-ledger-core.md`). Updated root `PROGRESS.md` / `TASKS.md`.
- Added this handoff file and NOTES.md.
