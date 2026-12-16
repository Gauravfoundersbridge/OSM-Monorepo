# B1 screens — `platform-web` `/accounting`

Branch `satyam-books-b1-fe` (from `satyam-feat` at `1bfe1cb`). Frontend for everything B1's backend offers, laid out like Zoho Books' Accountant menu.

## Where the code lives

One web app hosts every module (CLAUDE.md), so Books screens are a section of `app/frontend/platform-web`, not a new app.

| Path                | What                                                                                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/api/client.ts` | `accountingClient` (base URL `ACCOUNTING_API_BASE_URL`, default `http://localhost:3006`). Both clients send `x-request-id`, the token and `x-organisation-id`.                                                                                            |
| `src/shared/`       | Helpers any module can reuse: `format.ts` (paise ↔ rupees, Indian grouping, dates, financial year), `errors.ts`, `useAsync.ts`, `ui.tsx/.css` (ErrorList, Loading, EmptyState, Badge, PageHeader, Tabs, Modal, Pager).                                    |
| `src/accounting/`   | `AccountingSection.tsx` (company switcher, sidebar, routes), `api.ts` (one typed function per `/books/*` endpoint), `types.ts`, pure logic (`journalLines.ts`, `accountTree.ts`), `components/`, `pages/`, `accounting.css` (scoped under `.accounting`). |
| `src/App.tsx`       | `/accounting/*` → `AccountingSection`; the placeholder list skips built modules (`BUILT`).                                                                                                                                                                |

## Screens

| Route                                  | Screen                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `/accounting` (no company yet)         | Set up your books: company, PAN/CIN, state, financial-year start, books start date. Creates the D2C chart and periods. |
| `/accounting`                          | Overview: cash and bank, drafts waiting, open posting exceptions, recurring due, current period, report shortcuts.     |
| `/accounting/accounts`                 | Chart of accounts tree by group with sub-accounts, balances rolled up, search, show inactive, new/edit account modal.  |
| `/accounting/journals`                 | Manual journals: All/Draft/Posted/Reversed tabs with counts, filters, bulk post/delete with per-row result.            |
| `/accounting/journals/new`, `:id/edit` | Journal form: line grid with live totals and difference, start from template, Save as Draft / Save and Post.           |
| `/accounting/journals/:id`             | Journal detail: post, edit/delete draft, clone, reverse (date + reason).                                               |
| `/accounting/templates`                | Journal templates: create/edit; Use → amounts, date, post now.                                                         |
| `/accounting/recurring`, `new`, `:id`  | Recurring journals: list, Run due now, form, detail with pause/resume/stop, auto-post toggle, run history.             |
| `/accounting/periods`                  | Periods and locks by financial year: soft close, lock, reopen (reason), create next year.                              |
| `/accounting/exceptions`               | Posting exceptions: open/resolved/ignored, replay (optional date), ignore (reason); read-only Posting rules tab.       |
| `/accounting/reports/trial-balance`    | Trial balance by group with opening/period/closing, period presets, balanced check, account → general ledger link.     |
| `/accounting/reports/general-ledger`   | General ledger for one account: opening balance, running balance, links to journals. Filters live in the URL.          |

## Rules the UI follows

- Money is typed in rupees and sent as whole paise (`parseRupees`); nothing is sent while a row is invalid (more than 2 decimals, negative, both sides).
- The server is the source of truth for balance and locks; the UI checks first only to give a fast message, and shows the server's `errors[]` as returned.
- The selected company is kept in `localStorage['books.entityId']`.
- Lint rule `react-hooks`: functions that are not hooks must not start with `use` (hence `applyTemplate`).

## Verified (2026-12-09)

- `npm run test -w platform-web`: 27 tests (format, journal grid checks, account tree, JournalFormPage, TrialBalancePage, AccountingSection).
- `npm run build`, lint (`--max-warnings=0`), typecheck, prettier.
- Browser run against a real `accounting-service` and fresh database: set up a company → capital journal (difference shown, then balanced and posted as `JV/26-27/000001`) → draft rent → bulk post → reverse → template → use template and post → recurring profile → Run due now → trial balance balanced at ₹4,60,000 per side → general ledger. No backend errors.

## Not in this phase

- Auth/permissions (waits for B-14); every user can do everything.
- Export to Excel/PDF (needs the ExcelJS/Playwright approval).
- Attachments on journals.
