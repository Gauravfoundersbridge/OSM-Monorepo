# B7 screens — automatic postings, month-end close, foreign currency, opening balances, Tally

Branch `satyam-books-b7-fe` (from `satyam-books-b7-be`). Screens for the B7 backend (`23-b7-automation-close.md`, ADR-B019). With these, **B7 works end to end**.

## Where the code lives

Under `app/frontend/platform-web/src/accounting/`:

| Path                                               | What                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `automation/automationApi.ts`, `AutomationPage`    | The §9 default rules by source (OMS, WMS, Recon), install, sample event, send a test event, settings                  |
| `close/closeApi.ts`, `closeForm.ts` (+ test)       | Tie-outs, checklist and close calls; labels, `lastMonthEnd`, control groups                                           |
| `close/pages/CloseMonthsPage`                      | Every month with its close status and progress                                                                        |
| `close/pages/ClosePeriodPage`                      | One month's checklist: what Books found, owner, note, Mark done / reviewed / not applicable; soft close, lock, reopen |
| `close/pages/TieOutsPage`                          | Control accounts as of a date, grouped, with age buckets; open items per account                                      |
| `fx/fxApi.ts`, `fxForm.ts` (+ test)                | Rates and revaluation calls; currencies, rate checks, foreign amounts, settlement preview                             |
| `fx/components/ForeignSettlementForm`              | Payment received or made for a foreign customer or vendor: amount in their currency, rupees received, gain or loss    |
| `fx/pages/ExchangeRatesPage`                       | Enter and delete rates                                                                                                |
| `fx/pages/RevaluationsPage`                        | Currency Adjustments: preview at a month end with rates, post, history, undo with a reason                            |
| `opening/openingApi.ts`, `openingForm.ts` (+ test) | Opening balance calls; the line editor's rows and checks                                                              |
| `opening/pages/OpeningListPage`                    | Download the CSV template, upload it, or type balances in; all batches                                                |
| `opening/pages/OpeningDetailPage`                  | A draft: lines editor, totals, problems, Post, Delete; a posted batch read-only                                       |
| `tally/tallyApi.ts`, `pages/TallyPage`             | Upload a TallyPrime XML; download ledgers and vouchers XML for a date range; all imports                              |
| `tally/pages/TallyImportPage`                      | What each Tally ledger becomes (customer, vendor, existing account, new account, leave out); Save, Commit             |
| `test/B7Pages.test.tsx`                            | Revaluation post and missing rate, opening draft post and unbalanced, Tally commit with a changed choice              |

Also changed:

- Contacts: a **Currency** for overseas customers and vendors (locked once used).
- Invoices and bills: an exchange rate for foreign parties, amounts in their currency, the rupee preview; detail pages show currency, collected via (OMS) and opening balance.
- Payments received and made: the foreign settlement form when the party's currency is not INR.
- Menu: under **Accountant**, Automatic Postings, Opening Balances, Exchange Rates, Tally Import and Export; new group **Month-End Close** with Close Checklist, Control Tie-outs, Currency Adjustments.

## Checked

- Web: 158 tests (12 new), `tsc`, lint, prettier, build.
- Browser run (Chrome) at 1366 px against the built service with the B7 integration-test data: every B7 page, no sideways scroll; Tally upload with `test/fixtures/tally-masters.xml` through the screen.
- Found by the browser run and fixed: posted opening balances showed raw numbers (`11800`) instead of rupees.

## Try it — a testing guide

**What these screens are for, in real life.**

- **Automatic postings.** When the order system invoices an order, a courier brings back a parcel (RTO), or a marketplace pays a settlement, the accountant should not type a journal. Books does it from the event, with rules the CA can read.
- **Tie-outs.** "Amazon receivable ₹4.2 lakh" means nothing unless you can say which orders make it up. A tie-out lists those orders and how old they are.
- **Month-end close.** A checklist of things to check before the month is final: bank reconciled, nothing stuck, controls tied. A soft close stops ordinary edits; a lock stops all of them.
- **Foreign currency.** A US customer owes **$1,000**. The books are in rupees, so the invoice is booked at that day's rate (say ₹83.25 = ₹83,250). When the money arrives at ₹84 you received ₹84,000: the ₹750 extra is an **exchange gain**. At a month end with the dollar still unpaid, its value in rupees is "restated" at that day's rate (an **unrealised** gain or loss), reversed the next day.
- **Opening balances.** The day a company starts using Books, it already has a bank balance, customers who owe money, vendors to pay and capital. These come from the old system's last trial balance.
- **Tally.** Most Indian companies and CAs use TallyPrime. Import brings the ledger list and balances in; export gives the CA a file Tally can read.

### 1. Start

Build and migrate once (new tables), then run both:

```powershell
npm run build -w accounting-service
npm run migration:run -w accounting-service
npm run start:dev -w accounting-service
npm run dev -w platform-web
```

Open http://localhost:3000/accounting. Use a **test company**: "Send test event" posts real journals.

### 2. Automatic postings

1. **Accountant → Automatic Postings → Install default rules**. Every rule in Spec 3 §9 appears with what it debits and credits.
2. **Posting settings**: keep website revenue **At dispatch** for now.
3. Click **Sample** on "Order invoiced (website prepaid)" to see the event OMS will send. **Send test event**: Books shows what it did. Open **Sales → Invoices**: a new invoice from OMS (source OMS, already paid through the gateway).
4. Send "Order cancelled (website prepaid)": a credit note against that invoice.
5. Send "Delivered (revenue already at dispatch)": nothing is posted (that is correct, and it says so).
6. Send "Gateway settlement": it clears the gateway receivable for that order.
7. Anything that cannot post (for example a return for an order Books never invoiced) goes to **Posting Exceptions**, where it can be fixed and replayed.

### 3. Control tie-outs

**Month-End Close → Control Tie-outs**, as of today. Each control account shows its balance, how many open items make it up and how old they are. **Tied** means every rupee belongs to an order, document or settlement. Click an account to see its open items. Tax receivables and inventory show **Tied elsewhere** (they tie to 26AS, the GST portal and the warehouse valuation).

### 4. Foreign currency

1. **Accountant → Exchange Rates**: add USD for an invoice date, e.g. `83.25`, and for the month end, e.g. `84`.
2. **Sales → Customers → New**: an overseas customer (country outside India), **Currency USD**, no GSTIN.
3. **New invoice** for that customer: the rate fills from step 1 (you can type another). Enter prices in dollars; the preview shows rupees. Save and approve.
4. **Month-End Close → Currency Adjustments**, month end = the date with rate 84: the invoice shows a ₹750 gain. **Post the adjustment**. Open the journal; on the 1st there is its reversal. Try **Undo** (needs a reason).
5. **Payments Received → New**, choose the customer: the form asks for the dollars allocated and the **rupees that reached the bank** (e.g. ₹84,500): it shows the gain (₹1,250) before you save.
6. Credit notes for foreign customers are refused for now (it says so).

### 5. Opening balances

1. **Accountant → Opening Balances → Download the template**. Open it in Excel. Columns: Account code, Account name, Debit, Credit, Customer or vendor, Document no, Document date, Due date, Description.
2. Keep the three example rows (bank ₹2,50,000, one customer invoice ₹11,800, capital ₹2,61,800) — debits equal credits. The customer name must exist in Books (create "Acme Retail Pvt Ltd" first, or change the name).
3. **Upload CSV**: the draft opens with totals and anything to fix. Change a line on screen and **Save draft** to check again.
4. **Post**: one opening journal on the Books start date; the customer line becomes invoice `INV-2425-0412` which can be paid normally.
5. Upload again with the bank changed to ₹2,60,000 and capital ₹2,71,800: it becomes a **correction** that posts only the ₹10,000 difference.

### 6. Tally

1. **Accountant → Tally Import and Export → Upload Tally XML**. For a test use `app/backend/accounting-service/test/fixtures/tally-masters.xml`. (From a real TallyPrime: List of Accounts → Export → XML, with closing balances.)
2. Each ledger shows what it becomes: Acme Retail as a **Customer** (with its open bill), HDFC Bank as a **new Bank account**, Output CGST and Capital mapped to existing accounts. "Mystery" sits in a group Books does not know — choose what it is, or **Leave out**.
3. **Commit**: the customer and accounts are created and an **opening balances draft** is filled. Open it, check, Post.
4. Export: pick a date range, **Download ledgers**, then **Download vouchers**. In TallyPrime: Import → Masters (ledgers file), then Import → Transactions (vouchers file).

### 7. Close the month

1. **Month-End Close → Close Checklist**, open last month. Each line says what Books found; red **Must fix** lines (bank reconciled, uncategorised bank lines, posting exceptions) block the soft close.
2. Mark the manual ones **Done** or **Not applicable**, write the P&L note (required), add owners.
3. **Soft close**: ordinary edits to that month are refused. **Lock**: nothing can post. **Reopen** needs a reason and is recorded.
