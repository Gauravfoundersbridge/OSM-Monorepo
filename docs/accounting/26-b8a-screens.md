# B8a screens — Reports home, report viewer, scheduled reports

Branch `satyam-books-b8a-fe` (from `satyam-books-b8a-be`). Screens for the B8a backend (`25-b8a-reports.md`).

## Where the code lives

Under `app/frontend/platform-web/src/accounting/reports/`:

| Path                       | What                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `reportsApi.ts`            | Shapes and one call per endpoint (catalogue, run, export, views, schedules, runs)                                     |
| `reportsForm.ts` (+ test)  | Choices and the URL they live in, where a number leads (drill-down), cell text, schedule and choice wording           |
| `pages/ReportsHomePage`    | Every report by group with a search box, and the saved views                                                          |
| `pages/ReportViewerPage`   | The one screen every report opens in: choices, table, drill-down, checks, Explain, Save view, Schedule, Excel/PDF/CSV |
| `pages/SchedulesPage`      | Scheduled reports: when, to whom, next date, last status; Send now, Files sent (download), Edit, Pause, Delete        |
| `components/ScheduleModal` | Email a report weekly or monthly                                                                                      |
| `test/B8aPages.test.tsx`   | Home and search, viewer (URL choices, ledger links, checks, Explain, compare, Excel), schedule, send now              |

Also changed: the **Reports** menu (All Reports, Profit and Loss, Balance Sheet, Cash Flow Statement, AR Ageing, AP Ageing, Trial Balance, General Ledger, Scheduled Reports); the Sending Log shows scheduled reports as "Scheduled report".

Two backend changes came with the screens (on `satyam-books-b8a-be`, integration test updated):

- A parent account with nothing of its own shows no amount (its "Total for" row follows), as in Zoho.
- On the balance sheet, "compare with the previous period" means the end of the month before (30 Nov compares with 31 Oct).

## Checked

- Web: 167 tests (9 new), `tsc`, lint, prettier, build.
- Browser run (Chrome, 1366 px) against the built service with the B8a integration-test data: every report in each format and comparison, no sideways scroll. Clicked through: AR summary → a customer's details → the invoice; P&L amount → general ledger for that month; Excel download opened back; a schedule created from the viewer and sent now.

## Try it — a testing guide

**What these screens are for, in real life.** At the end of a month the founder wants to know whether the business made money (**Profit and Loss**), what it owns and owes (**Balance Sheet**) and why the bank balance went down even with a profit (**Cash Flow**). The accounts person wants to know who to call for money (**AR ageing**) and whom to pay first (**AP ageing**). The CA wants all of it in Excel, every month, without asking.

### 1. Start

B8a adds tables, so build and migrate first:

```powershell
npm run build -w accounting-service
npm run migration:run -w accounting-service
npm run start:dev -w accounting-service
npm run dev -w platform-web
```

Open http://localhost:3000/accounting/reports. Use a company that has a few invoices, bills and payments (any test company from B3–B7 is fine).

### 2. Profit and Loss

1. **Reports → Profit and Loss.** It opens on this month. Pick **Last month**.
2. Read it top down: Operating Income (sales), Cost of Goods Sold, **Gross Profit**, Operating Expense (rent, salaries…), **Operating Profit**, then non-operating items and **Net Profit/Loss**.
3. ✅ Under the table: **Tied · Ties to the trial balance**.
4. Click any amount: the **general ledger** opens for that account and month, with every entry behind the number. Go back.
5. **Compare with → Previous period**: a second column and **% change**. **Columns → By month** with Period **This financial year**: one column per month and a Total (compare switches off; the two cannot be on together).
6. **Format → Schedule III**: the same profit in the format the Companies Act asks for.
7. **Explain these numbers**: how each figure is made, in plain words.

### 3. Balance Sheet

1. **Reports → Balance Sheet**, As of **Today**.
2. ✅ **Total Assets** equals **Total Liabilities & Equities**, and the check says **Tied**.
3. Under Equities: **Retained earnings** (profit of earlier years) and **Current Year Earnings** (this year's profit so far, the same number as the P&L from 1 April to today).
4. Try **Schedule III** and **Compare with → Same date last year**.

### 4. Cash Flow Statement

1. **Reports → Cash Flow Statement**, **Last month**.
2. It starts from net profit, adds back depreciation, then shows money stuck in customers and stock (negative) or kept from vendors (positive), then fixed assets and loans.
3. ✅ The last three lines: the net change, cash at the beginning, cash at the end; the check says **Tied** (beginning + change = end).

### 5. AR and AP ageing

1. **Reports → AR Ageing**: each customer with what is **Not yet due** and how much is 1–30, 31–60… days overdue.
2. ✅ The check: **Equals the accounts receivable balance**.
3. Click a customer: their unpaid invoices with days overdue. Click an invoice: it opens.
4. **Age → By invoice date** counts from the invoice date instead. **As of → End of last month** shows what was open then.
5. **AP Ageing** is the same for vendors and bills.

### 6. Downloads, saved views and schedules

1. On any report: **Excel**, **PDF**, **CSV**. Open the Excel file: title, company, period, then the table with amounts as numbers.
2. **Save view**, name it "Monthly P&L, Schedule III". It appears in **All Reports → Saved views** and in the report's **Saved view** list.
3. **Schedule**: Period in each email **Last month**, Every month on day **1**, Excel, your email. **Create schedule**.
4. **Reports → Scheduled Reports**: the schedule with its next date. **Send now** → "made and sent to the Sending Log". **Files sent → Download** gives the file.
5. **Documents → Sending Log**: the email is there as **Scheduled report**, waiting to send (real email starts when the platform notification service is connected).
