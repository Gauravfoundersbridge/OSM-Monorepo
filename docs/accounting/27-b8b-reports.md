# B8b — The rest of the report catalogue (backend and screens)

Branches `satyam-books-b8b-be` (backend) and `satyam-books-b8b-fe` (screens, from the backend branch). Spec 3 §16. Builds on the B8a viewer (`25-b8a-reports.md`, `26-b8a-screens.md`): every new report opens in the same viewer, with the same choices, drill-down, Explain, checks, saved views, schedules and Excel/PDF/CSV.

## In plain words

B8a gave the main statements. B8b adds the everyday reports a CA and an accounts team use, about 60 of them, listed under **Reports → All Reports** by group. In real life:

- **Sales** — what sold, to whom, where: by customer, by item, by state (place of supply), every invoice and credit note with its GST (registers), estimates and sales orders and where they stand, delivery challans, repeating invoices, payments received, refunds.
- **Receivables** — who owes what: customer balances today, a balance summary (opening, invoiced, received, closing — it must equal the receivable account), credits not yet used, when money is expected (collections forecast), reminders sent.
- **Purchases and payables** — the same for vendors: by vendor and item, bill and vendor-credit registers, expenses (each and by category), vendor balances and summary, payments made, payment runs, **MSME outstanding** (small vendors must be paid within 45 days, or the expense is not deductible for income tax that year), purchase order status, **goods received not billed**, three-way-match differences, landed cost.
- **Banking** — **bank book** and **cash book** (every receipt and payment with the running balance), **bank reconciliation statement** (why the Books balance differs from the bank's: cheques not yet cleared, deposits not yet credited), uncategorised statement lines, who matched what, loan EMI schedules, cheques received and issued.
- **Accountant** — every ledger line (account transactions), the **day book** (every entry of a day), the journal report (entries with their lines), the trial balance month by month, automatic postings by rule, the **audit trail** (who posted, reversed, voided, closed or reopened what), foreign exchange gains and losses.
- **Business overview** — **P&L on cash basis** (income when the customer pays, costs when you pay — small businesses and some tax checks look at this), **P&L by channel** (website, marketplaces, B2B side by side), **business ratios** (margins, can we pay our bills, how fast customers pay), **movement of equity**.
- **GST** — HSN summaries (sales and purchases), **GST liability month by month** with the GSTR-3B status, marketplace TCS credits, and a **GSTR-9 data pack** for the annual return.
- **TDS** — every deduction by section with its challan.
- **Inventory** (values come from the warehouse system) — stock value by warehouse, cost of goods sold by warehouse, stock written off.

Reports built in earlier phases (GSTR-1, tie-outs, close status, TDS returns…) stay on their own screens and are listed in the same catalogue.

## How it decides (rules Books follows)

- **Registers** (lists and grouped sums) read the documents: approved (posted) ones only; drafts and voided ones are left out. Credit notes and vendor credits are taken off sales and purchases in their own period.
- **Ledger-based reports** (balance summaries, expenses by category, bank and cash book, account transactions, TCS, inventory) read posted journal lines, so their totals tie to the trial balance. The customer and vendor balance summaries check their closing total against the receivable or payable account.
- **Today reports** (customer and vendor balances, unapplied credits, collections forecast, MSME outstanding, recurring invoices, loan schedules) use today's balances and have no date choice.
- **Cash basis P&L**: an invoice's income counts when the customer pays it, in proportion (₹5,000 paid on an ₹11,800 invoice brings in 5,000/11,800 of its ₹10,000 sales); a bill's cost when you pay it (on what is payable after TDS); a credit note or vendor credit when refunded; every other entry (journals, expenses, bank entries, automatic postings) on its date. Orders collected by a gateway, COD courier or marketplace count on the invoice date. Voided documents count nothing. It cannot be filtered by GSTIN.
- **P&L by channel**: sales go to a channel by their sales account (Sales - Website, Sales - Marketplaces, Sales - B2B, Sales - Quick commerce, or a sub-account of one); any line whose posting event names a `channel` dimension goes there; the rest is "Not by channel".
- **Bank reconciliation**: an entry is in the bank once it is matched to a statement line dated on or before the date; opening balances count as in the bank. Books balance + payments not yet out − deposits not yet in = what the bank should show; compared with the last statement balance on or before the date.
- **GST liability**: from the GST accounts in the ledger, without the GSTR-3B set-off entries (they only move balances between GST accounts).
- **Cess** columns are left out of a register when nothing in it has cess.
- Long lists stop at 5,000 lines (8,000 for the journal report), with a note: choose an account or shorter dates.

## Where the code is

`app/backend/accounting-service/src/reports/`:

| File                           | What                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registers.ts` (+ spec)        | 47 registers: one SQL query and its columns each (parameters $1–$6, drill and style columns)                                                                  |
| `financial-reports.service.ts` | The register runner, cash basis, P&L by channel, ratios, equity, bank and cash book, bank reconciliation, trial balance by period, GST liability, GSTR-9 pack |
| `report-catalogue.ts`          | The catalogue: groups, names, options (dates, account picker, cash basis) and Explain texts                                                                   |

Screens (`platform-web/src/accounting/reports/`): the viewer gains an **Account** picker (bank book, bank reconciliation, account transactions…), **Basis** (accrual or cash) on the P&L, no period for today reports, notes under the table, compact tables for wide registers, and links to journals, expenses, estimates, purchase orders and the other documents.

No new tables, no new dependency. New report parameters: `accountId`, `accounting` (`accrual` or `cash`).

## Checked

- Backend: 351 unit tests (registers checked against the catalogue), 142 integration tests in 13 suites. `b8b.int-spec.ts` runs **every runnable report** (and its CSV) on a small company and requires all their checks to tie; cash basis, P&L by channel, ratios, equity, bank book, bank reconciliation, trial balance by period, GST liability and several registers checked by hand.
- Web: 169 tests, `tsc`, lint, prettier, build.
- Browser run (Chrome, 1366 px) of the new reports on the integration-test data. Found and fixed: wide registers (invoice register, account transactions) scrolled sideways — they now use compact columns, text wraps, and an all-zero Cess column is left out; the bank book showed an "All accounts" total for one account.

## Not in B8b

- COGS by channel and SKU: the WMS cost events carry the warehouse only (question for the WMS team: add channel and SKU to `wms.package.packed`). Built as COGS by warehouse.
- GSTR-8 (marketplace TCS) comparison: Books cannot read GSTR-8 from the portal yet; the report shows Books' side.
- Fixed asset register (Phase 2) and related party transactions (needs an inter-company flag on contacts).
- B8c: auditor pack and auditor access. B8d: acceptance scenarios and performance.

## Try it — a testing guide

Use the same test company as for B8a (an invoice, a bill and a rent journal in November). Build and start as usual (`npm run build -w accounting-service`, `npm run start:dev -w accounting-service`, `npm run dev -w platform-web`). There are no new tables this time.

1. **Reports → All Reports.** The groups now include Sales, Banking and Inventory. Search "bank".
2. **Sales by Customer** (Last month): your customer with the invoice count and net sales. Click the name: their invoices in the **Invoice Register**; click an invoice to open it.
3. **Customer Balance Summary**: opening, invoiced, received, closing. ✅ **Tied** — the closing total equals accounts receivable.
4. **Profit and Loss → Basis: Cash**: income only for what customers have paid. Record a part payment on an invoice and watch the cash figure grow in proportion.
5. **Bank Book**, Account: your bank. Opening balance, each receipt and payment with the running balance, closing balance — the same as the bank account's balance.
6. **Bank Reconciliation Statement**, As of today: Books balance, payments not yet out of the bank, deposits not yet in, and the balance the bank should show. Import a statement and match its lines (Banking), then open it again: the outstanding items disappear and the check turns **Tied**.
7. **MSME Outstanding**: mark a vendor as micro or small (Contacts → vendor → MSME type), enter a bill for them; it shows with its 45-day pay-by date.
8. **GST Liability and Payment** (This financial year): output GST, credit and GST to pay, month by month, and whether GSTR-3B was filed.
9. **Audit Trail** (This month): every entry you posted, with your name; void an invoice and it appears as "Invoice voided" with the reason.
10. **Business Performance Ratios**: gross margin, current ratio, days to collect — each with how it is worked out.
11. Any report: **Excel / PDF / CSV**, **Save view**, **Schedule** work as in B8a.

## Questions for the CA (to send with the Points to Align)

42. Cash basis P&L: is "income in proportion to the amount paid" what they expect, and should automatic marketplace and gateway orders count at settlement instead of at invoice?
43. Business ratios: which ratios does their auditor or lender look at, and should days be on 365 days for a full year?
44. MSME: is 45 days the agreed term for all their micro and small vendors, or do some have a shorter written agreement (Books can store a per-bill pay-by date)?
