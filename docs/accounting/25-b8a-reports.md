# B8a — Report viewer, main statements and ageing (backend)

Branch `satyam-books-b8a-be`. Spec 3 §16 (reports) and acceptance scenario 15 (statements tie to the trial balance; AR ageing equals the receivable control). B8 is built in four parts (lead decision 17 Dec): **B8a** the viewer with Profit and Loss, Balance Sheet, Cash Flow and AR/AP ageing; B8b the rest of the §16 catalogue; B8c the auditor pack and auditor access; B8d acceptance scenarios and performance.

## In plain words

- **One report viewer for every report.** A report is a table: a column of names, one or more columns of amounts, rows that are headings, accounts, subtotals and totals. Every report returns that same shape, so the screen, the CSV, the Excel file and the PDF are all made from it.
- **Profit and Loss** (did we make money?): income minus costs for a period. Same layout and names as Zoho Books: Operating Income, Cost of Goods Sold, **Gross Profit**, Operating Expense, **Operating Profit**, Non Operating Income and Expense, **Net Profit/Loss**. Or the **Schedule III** format the Companies Act requires (Revenue from operations, Other income, the expense lines, Profit before tax, Profit for the period), using the Schedule III line each account has in the chart.
- **Balance Sheet** (what we own and owe on a date): assets = liabilities + equity, always. Profit of earlier years shows in **retained earnings**, this year's profit so far as **Current Year Earnings** (Zoho and Tally show it the same way, without a year-end closing entry). Standard or Schedule III.
- **Cash Flow Statement** (where the cash came from and went): indirect method. Start from net profit, add back depreciation, adjust for money stuck in receivables and stock or held back from payables (operating), then fixed assets (investing), then loans and capital (financing). The total always equals the change in cash and bank. Opening balances are the starting point, not "cash received".
- **AR and AP ageing** (who owes us, whom we owe, for how long): one line per unpaid invoice or bill, in buckets of Not yet due, 1–30, 31–60, 61–90, 91–180 and above 180 days, by due date or by invoice date. The total always equals the receivable (or payable) account.
- **Choices on every report**: a period (today, this week, this month, last month, this quarter, last quarter, this or last financial year, or dates); **compare** with the previous period or the same period last year (with % change); or **split** into months or quarters with a Total. Show accounts with no amount or not. For the P&L, only one GSTIN.
- **Drill-down**: every account row opens its general ledger for the column's dates; ageing summary rows open the customer's details; detail rows open the invoice or bill.
- **Explain**: each report says in plain words how its numbers are made, and each total says its formula ("Gross profit = operating income − cost of goods sold").
- **Checks** shown with the report: the P&L ties to the trial balance; assets equal liabilities and equity; cash at the start plus the change equals cash at the end; ageing equals the control account.
- **Exports**: CSV, Excel (.xlsx) and PDF, named like `Profit and Loss - Glow Labs Private Limited - Nov 2026.xlsx`.
- **Saved views**: a name for a set of choices ("Monthly P&L, Schedule III").
- **Scheduled reports**: a report emailed weekly (a weekday) or monthly (a day 1–28) as CSV, Excel or PDF to up to 10 addresses. The period moves ("last month" on 1 January is December). Each file is kept and can be downloaded again; the email goes through the **sending log** and waits there (queued) until the platform notification service sends email, like every other Books message.

## How it decides (rules Books follows)

- **Source**: posted journal lines in rupees (base currency). Drafts are left out; a reversed journal and its reversal both count and cancel, as in the trial balance. Accrual basis (cash basis comes with B8b's tax reports).
- **Signs**: income, liabilities and equity are shown credit-positive; assets and expenses debit-positive. An account with the "wrong" balance shows negative.
- **Sub-accounts** sit under their parent with a "Total for" row; totals add each account once.
- **Schedule III lines**: the account's own `schedule3_line`, else by account type (income → Revenue from operations, expenses → Other expenses, cash and bank → Cash and cash equivalents, payables → Trade payables, and so on).
- **Earnings on the balance sheet**: profit before the date's fiscal year goes to the retained-earnings account (system key `retained_earnings`, else the first equity account, else a "Retained earnings" row); profit from the fiscal year start to the date is Current Year Earnings (in Schedule III, under Reserves and surplus).
- **Cash flow lines**: every balance sheet account's change lands on exactly one line by its type: receivables (accounts receivable, and other current assets mapped to Trade receivables such as marketplace receivables), inventories, other current assets, payables, other current liabilities and taxes, depreciation (accounts under Accumulated depreciation), deferred tax, fixed and intangible assets, other non-current assets, borrowings, equity. Opening-balance journals (type `opening`) count as the starting position.
- **Ageing**: open items are read from the ledger on the date, grouped per document (the sub-ledger reference), so a past date shows what was open then. Lines with no document (an opening balance typed without a bill number) show as "On account". Customer advances and vendor advances are not in AR/AP (they are separate accounts).
- **Columns**: compare **or** split, not both; at most 13 columns. The P&L adds a Total column when split; the balance sheet uses each month (or quarter) end.
- **Balance sheet comparison**: "previous period" is the end of the month before the date (30 Nov with 31 Oct); "previous year" the same date a year earlier.
- **Parent accounts** with nothing of their own show no amount; their "Total for" row follows.
- **Comparison periods**: whole months compare with the same number of whole months before (Nov with Oct, a quarter with the quarter before); other ranges with the same number of days before; "previous year" is the same dates a year earlier (29 Feb becomes 28 Feb).
- **Scheduled reports**: need a moving period (a preset), refused with fixed dates; first run tomorrow at the earliest; the daily job (07:10 India time, off with `BOOKS_SCHEDULER_ENABLED=false`) sends what is due and moves to the next date; two replicas never send the same schedule twice (row lock). Files up to 10 MB.

## Where the code is

`app/backend/accounting-service/src/reports/`:

| File                                | What                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `report-model.ts`                   | The shape every report returns: columns, rows (level, style, cells, drill, formula), checks, explain |
| `report-period.ts` (+ spec)         | Presets, comparison periods, month and quarter columns, labels                                       |
| `statements.ts` (+ spec)            | P&L, balance sheet and cash flow layouts (standard and Schedule III), pure                           |
| `ageing.ts`                         | Buckets, ageing and the per-party summary, pure (tested in `statements.spec.ts`)                     |
| `report-catalogue.ts`               | The Reports home: groups, names, options and Explain texts; earlier screens listed with their path   |
| `financial-reports.service.ts`      | Reads the ledger (one pass per set of columns) and builds each report                                |
| `export/zip.ts`, `export/xlsx.ts`   | A small ZIP and Excel writer (see ADR-B020)                                                          |
| `export/report-export.ts` (+ spec)  | CSV, Excel and PDF from a report                                                                     |
| `report-views.entities.ts`          | `report_views`, `report_schedules`, `report_runs`                                                    |
| `report-schedule-rules.ts` (+ spec) | Next run date, schedule checks                                                                       |
| `report-library.service.ts`         | Exports, saved views, schedules, runs, sending                                                       |
| `report-schedules.scheduler.ts`     | Daily 07:10 job                                                                                      |
| `reports.controller.ts`             | Endpoints below                                                                                      |

Migration `1766390400000-BooksReports` (three tables with row-level security; `report` allowed as a sending-log document kind). Integration test `test/b8a.int-spec.ts`.

## API (under `/books/reports`, header `x-organisation-id`)

| Method and path                                    | What                                                                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET catalogue`                                    | Groups and every report (runnable in the viewer, or the screen that has it)                                                                                           |
| `GET run/:code?entityId&…`                         | A report. Codes: `profit_and_loss`, `balance_sheet`, `cash_flow`, `trial_balance`, `ar_ageing_summary`, `ar_ageing_details`, `ap_ageing_summary`, `ap_ageing_details` |
| `GET run/:code/export?…&fileFormat=csv\|xlsx\|pdf` | The same report as a file                                                                                                                                             |
| `GET/POST views`, `PUT/DELETE views/:id`           | Saved views                                                                                                                                                           |
| `GET/POST schedules`, `PUT/DELETE schedules/:id`   | Scheduled reports                                                                                                                                                     |
| `POST schedules/:id/send-now`                      | Make and send it now (the next date does not move)                                                                                                                    |
| `GET schedules/:id/runs`, `GET runs/:id/file`      | Files made, and one of them                                                                                                                                           |

Report parameters: `preset` (`today`, `this_week`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_fy`, `last_fy`, `custom`), `from`, `to` (for as-of reports the date is `to`), `compare` (`none`, `previous_period`, `previous_year`), `columns` (`total`, `month`, `quarter`), `format` (`standard`, `schedule3`), `showZero`, `basis` (`due_date`, `invoice_date`), `partyId`, `gstRegistrationId` (also `locationId`, `costCentreId` for the API).

## Checked

- 349 unit tests (21 new: periods, statements, ageing, exports with the Excel file read back, schedules, migration).
- 137 integration tests in 12 suites; `b8a.int-spec.ts` (9): statements on a small company (opening balances, last year's sales, two invoices part paid, a bill, rent, a computer and its depreciation), every number checked by hand; exports; views private to the organisation; a schedule sent now and by the daily job.
- The Excel file opened in openpyxl and LibreOffice; lint, prettier, typecheck.

## Not in B8a (comes next)

- B8b: the rest of the §16 catalogue (sales and purchase registers, day book, journal report, bank and cash book, GST and TDS summaries, inventory, ratios, movement of equity, P&L by channel, cash basis).
- B8c: auditor pack and auditor access. B8d: acceptance scenarios end to end, partitioned journal tables and the 10-million-line performance test.
- Trade payables split into MSME and others on the Schedule III balance sheet (needs B8b's MSME report).

## Questions for the CA (to send with the Points to Align)

39. Schedule III: Division I (Indian GAAP, "Reserves and surplus") as built, or Division II (Ind AS, "Other equity")? Only companies above the Ind AS thresholds need Division II.
40. Ageing buckets: 1–30, 31–60, 61–90, 91–180, above 180 days by due date (as the spec). Does the client want other buckets (Zoho's default is 1–15, 16–30, 31–45, above 45)?
41. Cash flow: are the indirect-method line names right for their auditor, and should interest paid and taxes paid be shown separately (needs B8b)?
