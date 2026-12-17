# B8c — Auditor pack and auditor access (backend and screens)

Branches `satyam-books-b8c-be` (backend) and `satyam-books-b8c-fe` (screens, from the backend branch). Spec 3 §16 (auditor pack) and the auditor role. Builds on the B8a/B8b reports (`25-b8a-reports.md`, `27-b8b-reports.md`): the pack is made of those reports.

## In plain words

Every Indian company has its accounts audited once a year by a chartered accountant (the statutory auditor). Before the audit starts the auditor asks the company for a standard set of files — trial balance, P&L, balance sheet, ledgers, registers, ageing at year end, bank reconciliation, GST and TDS summaries — usually as Excel files on a pen drive or by email. Preparing that set by hand takes the accounts team days.

B8c does two things:

1. **Auditor pack** — one button makes that whole set for a financial year as a single ZIP of Excel files, with a contents sheet that lists every file, whether its numbers tie (for example "Balance sheet balances", "AR ageing equals the receivable account") and warnings the auditor will ask about (the year is not over, months not locked, open posting exceptions, banks not reconciled to year end).
2. **Auditor access** — the company can give an auditor their own login to Books for one company and one financial year, **read-only**. The auditor can open reports, the ledger and individual entries and download the pack, but cannot change anything, open screens like invoices, or see dates outside that year.

Where in the app: **Month-End Close → Audit**.

## What is in the pack

A ZIP named after the company and year, with 27 Excel files:

| File               | What                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `00 Contents.xlsx` | Company, year, who made it and when; one line per file with its checks; warnings                                 |
| 01–05              | Trial balance, P&L and Balance Sheet (Schedule III), Cash Flow, Movement of Equity                               |
| 06–08              | Trial balance by month, general ledger (all accounts), journal report                                            |
| 09–15              | Invoice, credit note, bill and vendor credit registers; payments received and made; expense details              |
| 16–19              | AR and AP ageing, goods received not billed, bank reconciliation — all **at year end**                           |
| 20–25              | Bank book, GST liability by month, HSN summaries (sales and purchases), GSTR-9 data pack, TDS deduction register |
| 26                 | Audit trail (who posted, reversed, voided, closed or reopened what)                                              |

Each report stops at 500,000 lines in the pack (the screen limit is 5,000); if one hits that, the contents sheet says so.

## How it decides (rules Books follows)

- **One engagement = one auditor + one company + one financial year** (April to March, taken from any date you give). The same email cannot have two open engagements for the same company and year.
- **Ending access** sets the engagement to closed; the auditor loses access at once. Nothing is deleted (it stays in the list for the record).
- **What an auditor may call** is an allow-list (everything else answers `audit.read_only`, 403):
  - companies, chart of accounts, account types, GST registrations (to read the reports);
  - report catalogue, run a report, export a report;
  - trial balance and general ledger;
  - one journal entry (drill-down);
  - their own engagements (`audit/me`), packs (list, contents, download).
  - Only GET requests — nothing can be created, changed or deleted.
- **Dates**: every report, ledger and entry an auditor opens must lie inside one of their engagement years for that company, otherwise `audit.window` (403). An "as of" report needs its date inside the year; a period report needs both ends inside. An auditor opening a report starts on the audit year automatically.
- **Packs** an auditor sees are only those of their companies and years. Making a pack is for the company's team, not the auditor.
- **Who is an auditor**: from the login token (role `auditor` and the user's email) once platform logins (B-14) exist. Until then, only in local development (`AUTH_DISABLED=true`), the headers `x-user-role: auditor` and `x-user-id: <email>` act as an auditor — this is what "Try as this auditor" uses. In production without B-14 nobody is an auditor, so nothing changes for the team.
- **Warnings in the pack** do not stop it: you can make a pack for a year that is not over (marked "draft") and make it again later. Each pack is kept (up to 200 MB) so you can show the auditor exactly what was sent.

## Where the code is

`app/backend/accounting-service/src/audit/`:

| File                                                          | What                                                                                                           |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `audit-rules.ts` (+ spec)                                     | The 26 pack items, the allow-list (`auditorMayCall`), date-window check, engagement checks                     |
| `audit.entities.ts`                                           | `AuditEngagement`, `AuditorPack`                                                                               |
| `auditor.guard.ts`                                            | Global guard: who is calling, refuses what an auditor may not do, gives controllers the auditor's date windows |
| `audit.service.ts`                                            | Engagements, `me`, building the pack (runs every report, writes Excel, contents, ZIP)                          |
| `audit.controller.ts`, `audit.dto.ts`                         | API below                                                                                                      |
| `../database/migrations/1766476800000-BooksAudit.ts` (+ spec) | Tables `audit_engagements`, `auditor_packs`, with row-level security                                           |
| `../reports/financial-reports.service.ts`                     | `run(…, { windows })` and `assertInWindow` refuse reports outside the auditor's year                           |
| `test/b8c.int-spec.ts`                                        | Engagement, pack, auditor access and refusals against Postgres                                                 |

Screens, `app/frontend/platform-web/src/accounting/audit/`: `pages/AuditPage.tsx` (pack and auditors), `AuditorBanner.tsx`, `viewAs.ts` (local "view as auditor"), `auditApi.ts`; tests `audit/auditApi.test.ts`, `test/B8cPages.test.tsx`. The report viewer opens on the audit year in auditor mode.

## API (`/api/v1/books/audit`)

| Call                         | What                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------- |
| `GET engagements?entityId=`  | Auditors of a company                                                             |
| `POST engagements`           | `{ entityId, auditorName, firm?, email, yearContaining, notes? }`                 |
| `POST engagements/:id/close` | End access                                                                        |
| `GET me`                     | The caller's role and open engagements (an auditor sees only theirs)              |
| `GET packs?entityId=`        | Packs made                                                                        |
| `POST packs`                 | `{ entityId, yearContaining }` — makes the pack (can take a minute on a big year) |
| `GET packs/:id`              | Contents: files, checks, warnings                                                 |
| `GET packs/:id/file`         | The ZIP                                                                           |

## Checks

- Unit: allow-list (every allowed and refused path), date windows, pack item list, migration.
- Integration (`b8c.int-spec.ts`): give access, refuse a duplicate, make a pack (27 files, every check tied on the test company), auditor reads a report inside the year, is refused outside it and refused on invoices and on any POST, ends access.
- Verified 17 Dec: 356 unit tests, 145 integration tests in 14 suites, 173 web tests, lint, typecheck, build. Browser: pack made and downloaded (opens in Excel), auditor banner, P&L opens on the audit year, invoices refused with a clear message, no sideways scroll.

## Limits (now)

- Auditor logins wait for platform logins (B-14). Until then the company downloads the pack and sends it.
- The pack is made on request, not in the background; very large years may take a few minutes.
- An auditor cannot open documents (invoice PDFs) yet — the ledger and entries only. Can be added to the allow-list when the CA asks.

## How to test it (step by step, for a newbie)

Use the test company with dummy data, `AUTH_DISABLED=true` in `accounting-service/.env`.

1. Run `npm run start:dev -w accounting-service` and `npm run dev -w platform-web`; open `http://localhost:3000/accounting`.
2. Go to **Month-End Close → Audit**.
3. **Make a pack**: choose last year (e.g. 2025-26) → **Prepare pack**. Wait for it to appear in the list. Click **Contents**: every check should say "Tied"; read the warnings (e.g. "Months not locked" if you never closed them — that is correct). Click **Download**, open the ZIP: 27 Excel files; open `01 Trial Balance.xlsx` and `03 Balance Sheet` and see the totals match the screens.
4. **Give an auditor access**: **Give an auditor access** → name "Test Auditor", email `audit@firm.in`, year 2025-26 → Save. It shows as Active.
5. **Try as this auditor** on that line. A yellow banner appears at the top: "Viewing as auditor …".
   - Open **Reports → Profit and Loss**: it opens on 1 Apr 2025 – 31 Mar 2026 with numbers.
   - Change Period to **This month**: a red message "audit.window: Your audit access covers …" — correct, it is outside the year.
   - Open **Sales → Invoices**: red message "audit.read_only …" — correct, auditors don't use those screens.
   - On a report click an amount → the ledger opens → click an entry: it opens (inside the year).
   - Back on **Audit**, the auditor sees only their pack(s) and can download.
6. Click **Stop viewing as auditor** in the banner. Everything works as before.
7. **End access** on the auditor's line → status Closed. Try as that auditor again: no engagements, reports refused.

## Questions for the CA (continuing the list)

45. Is the 26-file pack what your auditors ask for? Anything to add (fixed asset register, related-party transactions, stock statement for the bank) or drop?
46. Should auditors also open invoice and bill PDFs (documents), or are the registers and entries enough?
47. Internal auditors and GST/tax auditors: same read-only access for the year, or a narrower set (for example GST only)?
