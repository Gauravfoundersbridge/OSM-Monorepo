# Books (Accounting) — session handoff (start here)

Written 12 Dec 2026 at the end of B4; updated 13 Dec: B5 banking complete (`18-b5-banking.md`, `19-b5-screens.md`). A new Claude session (any account) reads this file first, then the files it lists, and works only from them, the requirement PDF and the code — not from memory.

## 1. Read these, in order

1. `CLAUDE.md` (repo root) — architecture, branches, hard rules.
2. `docs/accounting/PROGRESS.md` — where work stopped, open questions, session log.
3. `docs/accounting/NOTES.md` — how to run, test and troubleshoot.
4. `docs/accounting/README.md` — the B0–B8 build plan and every decision (ADR-B001 … ADR-B016).
5. `docs/accounting/18-b5-banking.md` (the latest backend), `16-b4-purchases.md` and `17-b4-screens.md` — as a model of how each phase is built and documented.
6. The **requirement PDF** (D2C OS Build Spec 3 "Books", on top of Spec 0 "Platform Foundation"). It is **not in the repo**: Satyam attaches it to the session. Its banking section is the source for B5. Zoho Books (India) is the reference product for behaviour and screens.
7. `.claude/skills/*/SKILL.md` — code conventions (development, react, schema, test).

If something is not in these files, the PDF or the code, ask Satyam — do not assume.

## 2. Who is who

- **Satyam** is the lead and decides project questions. He has **no finance background**: explain from zero — the real-life flow, where exactly to click, what to enter, why, and how to test it.
- **The client is a CA.** Tax and business questions go to him, collected in `Accounting Module Points to Align.xlsx` (29 points, Satyam holds it; responses pending). Do not guess answers to those points; the system's current behaviour stands until they are answered.

## 3. How every phase is built (keep exactly this)

1. **Plan first**, approved by Satyam before any code: what it does, screens, what he can test, dependencies, open decisions.
2. **Backend** on its own branch cut from `satyam-feat` (e.g. `satyam-books-b5-be`): code, unit tests, integration tests on a real PostgreSQL with a non-superuser role, migration up/down/up checked, a `try-*.ps1` script, root `npm run lint`, `typecheck`, `test`, `build`.
3. **Satyam commits, pushes and opens the PR into `satyam-feat`** — Claude never commits or pushes unless asked, never to `main`.
4. **Screens** on their own branch (e.g. `satyam-books-b5-fe`), same flow: Vitest tests, `npm run typecheck` (in platform-web this is `tsc -b`; plain `tsc -p .` checks nothing), lint with no warnings, then a real browser run against the built service.
5. **Docs** each phase: a numbered phase doc (`18-b5-…md`, `19-b5-screens.md`), README ADR for any decision, PROGRESS.md (where stopped, next steps, session log), NOTES.md, root PROGRESS.md and TASKS.md.

Rules that hold: everything managed from `satyam-feat` (no other branches involved; `satyam-feat` → `development` is a later team decision). No new libraries without Satyam's approval (approved: pdfmake, papaparse; rejected: ExcelJS — vulnerable zip reader — so spreadsheets are CSV). Never commit secrets. Do not change other teams' modules (orders, warehouse, notification, auth). Stop only processes you started.

## 4. Where things stand

| Phase                                                                        | Status                                                                                                    |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| B0 foundation, B1 ledger, B2 tax, B3 sales                                   | Done, merged (PRs #7–#20)                                                                                 |
| B4 purchases backend                                                         | Merged (PR #21), `satyam-feat` at `c2109ba`                                                               |
| B4 purchase screens                                                          | Commit `9cd3375` on `satyam-books-b4-fe`, pushed; **PR into `satyam-feat` to be merged before B5 starts** |
| B5 banking                                                                   | Next — not started, plan not yet written                                                                  |
| B6 GST/TDS returns, B7 automation + orders/warehouse integration, B8 reports | Planned                                                                                                   |

## 5. B5 Banking — agreed 12 Dec, decided 13 Dec (CSV only, one phase, opening balances in B5, HDFC/ICICI from published layouts); backend and screens built

Scope (README build plan): bank accounts, statement import (HDFC and ICICI first), rules, matching, reconciliation, transfers, loans.

No hard dependency: it builds on bank accounts (B1), payments received (B3), payments made, expenses and payment runs (B4), journals and period locks (B1).

Decisions Satyam still has to give before the plan (Claude's suggestion in brackets):

1. Merge the B4 screens PR first. [required]
2. Statement files: CSV only for now, with a one-time column mapping per bank, then ready-made HDFC/ICICI formats. [yes; Excel/PDF later if at all]
3. Opening bank balance: bring a small "opening balance" part into B5, or a manual journal until B7. [bring it into B5]
4. One phase (like B4) or split (upload + matching + reconciliation first; rules, transfers, loans next). [one phase]
5. Sample statements: Satyam to get 1–2 anonymised statements per bank the clients use.

Not in B5: automatic bank feeds (account aggregator — later decision), matching marketplace/gateway payouts to individual orders (needs B7 and the reconciliation module), approvals (need platform logins).

## 6. Small fixes queued (one batch, after the Points-to-Align responses)

- Invoice series per GSTIN and number format (Points 8–10) — **most urgent**, decide before real invoices.
- Setup screen: add company type, CIN and financial-year start (today defaulted); `03-b1-screens.md` wrongly says CIN and FY start are on that screen — correct it.
- Let unused ready-made (system) accounts be hidden.
- Any tax-rule corrections from the responses.

## 7. Outside services — none connected yet

No external API is used. Tax law lives in `accounting-service/src/tax/rules/` as dated tables (ADR-B010). Waiting on decisions: GSP (B6), account aggregator (B5 later), OCR, payment gateway, email/WhatsApp delivery (platform notification service), logins and roles (platform).

## 8. Integration with orders and warehouse (B7)

Accounting's doors are built: the event inbox (`POST /books/posting/events`, rules, Posting Exceptions — B1) and the warehouse goods-receipt contract (`POST /books/purchase-receives`, `16-b4-purchases.md`). B7 writes the rules once the orders and warehouse teams fix their event contents. Open with them: events must carry document dates and paise; who computes the cost of stock shipped.
