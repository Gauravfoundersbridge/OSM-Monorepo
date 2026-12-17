# B7 — Automatic postings, close, foreign currency, opening balances, Tally (backend)

Branch `satyam-books-b7-be`. Spec 3 §8.3 (period close), §9 (automatic postings), §10 (data model), §11 (multi-currency, opening balances), §12–§14 (Tally), acceptance scenarios 1, 2, 7, 12, 13 and 16. One phase (lead decision 17 Dec): full foreign currency, TallyPrime XML both ways. ADR-B019 in the README.

## In plain words

- **Automatic postings.** When OMS, WMS or Recon tell Books something happened (an order was invoiced, a parcel came back, Amazon paid), Books writes the accounting entry itself. B1 built the engine; B7 ships the **default rules** of Spec 3 §9.
  - Install them once per company (Accountant › Automatic Postings › Install).
  - The accountant may change which accounts a rule uses (a new version); the events stay fixed.
- **Orders become invoices.** A website or marketplace order is a GST invoice. When its rule posts, Books also records the invoice, from OMS's own figures and number. GSTR-1 and e-invoicing see it like any other invoice.
  - The money is not owed by the shopper but by the gateway, the COD courier or the marketplace. So the invoice shows **Collected via** that channel with nothing to collect.
  - The amount sits in that channel's control account, order by order, until the settlement clears it.
- **Returns become credit notes.** Cancellations after invoice, RTOs and returns become credit notes against the order's invoice, numbered in Books' credit-note series.
- **Control tie-outs.** Each control account (each marketplace, gateway and COD courier, GRNI, freight accrual, advances, receivables, payables) shows its open items with their age. It is **tied** when every rupee belongs to a named order, AWB, document or settlement, and when invoices and bills agree with their own balances.
- **Close checklist.** The Spec 3 §8.3 list per month.
  - Books checks most items itself: banks reconciled, nothing uncategorised, no posting exceptions, controls tied, unbilled goods, old freight accruals, recurring journals, FX revaluation, GST returns, TDS paid, MSME bills.
  - The rest are ticked by a person, with an owner and a note.
  - **Soft close** only when everything is done. **Lock** after that. **Reopen** with a reason.
- **Foreign currency.** A customer or vendor can deal in USD, EUR, GBP, AED and others.
  - Their invoices and bills are typed in that currency. Books converts at the document's rate and keeps every rupee figure, so GST, reports and ageing stay in INR.
  - A payment in that currency settles the documents fully. The **realised gain or loss** (rupees received minus rupees the documents carried) goes to _Exchange gain or loss_.
  - At month end, **revaluation** restates what is still open at the closing rate and reverses itself the next day.
- **Opening balances.** The trial balance on the day the books start.
  - Customer and vendor balances are entered **bill by bill**, and each becomes an invoice or bill that can be paid like any other.
  - Debits must equal credits. Posting makes one opening journal on the books-begin date.
  - A later batch never overwrites: it posts only the difference (a **correction**).
- **Tally.** Read a TallyPrime masters export (XML), see where every ledger will go and change it, then create the customers, vendors and accounts and an opening-balance draft. Out: a period's vouchers, and the ledgers they use, as Tally XML for a CA who still works in Tally.

## How it decides (rules Books follows)

### Automatic postings (Spec 3 §9)

| Event                                               | Journal (default)                                                                                                           | Notes                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `oms.order.invoiced` prepaid / COD / marketplace    | Dr Gateway / COD / Marketplace receivable (per order) · Cr Sales (by channel), Shipping charges · Cr Output GST             | Invoice recorded; revenue at delivery (setting) puts website prepaid and COD revenue on Deferred revenue |
| `oms.shipment.delivered`                            | Dr Deferred revenue · Cr Sales, Shipping charges                                                                            | Only when revenue is at delivery; otherwise the event is recorded and posts nothing                      |
| `oms.shipment.picked_up`                            | Dr Courier freight (expected) · Cr Freight accrual (per AWB)                                                                |                                                                                                          |
| `oms.order.cancelled`, `oms.shipment.rto_delivered` | Credit note: Dr Sales (or Deferred revenue), Output GST · Cr the order's control; prepaid: Cr refund owed to customer       | RTO also: Dr RTO cost · Cr Freight accrual                                                               |
| `wms.return.received`                               | Credit note: Dr Sales returns, Output GST · Cr refund owed (website) or Marketplace receivable                              |                                                                                                          |
| `oms.refund.executed`                               | Dr refund owed · Cr Gateway receivable (through the gateway) or Bank clearing                                               | Marketplace refunds post nothing (in its settlement)                                                     |
| `wms.package.packed`                                | Dr Cost of goods sold · Cr Inventory (FIFO cost from WMS)                                                                   | Warehouse as a dimension                                                                                 |
| `wms.return.graded`                                 | Restock: Dr Inventory · Cr COGS; scrap: Dr Damaged stock · Cr COGS                                                          |                                                                                                          |
| `wms.stock.adjusted`                                | Loss: Dr Shrinkage (or Damaged) · Cr Inventory; gain: the reverse                                                           | Signed value                                                                                             |
| `wms.transfer.dispatched` / `received`              | Dr Stock in transit · Cr Inventory; then Dr Inventory · Cr Stock in transit                                                 | Not between companies                                                                                    |
| `recon.settlement.matched` (marketplace)            | Dr Bank clearing · Dr fees by type · Dr Input GST · Dr GST TCS · Dr TDS 194-O · Dr/Cr Fee true-up · Cr receivable per order |                                                                                                          |
| `recon.settlement.matched` (gateway)                | Dr Bank clearing · Dr MDR · Dr Input GST · Dr Chargebacks · Cr Gateway receivable per order                                 |                                                                                                          |
| `recon.cod_remittance.matched`                      | Dr Bank clearing · Dr COD fee · Dr Input GST · Cr COD receivable per order                                                  | Short remittances stay open                                                                              |
| `recon.courier_invoice.matched`                     | Accrual reversed per AWB · Dr Courier freight · Dr Freight dispute receivable · Dr Input GST · Cr Accounts payable          |                                                                                                          |
| `recon.recovery.realised`                           | Dr Bank clearing or Marketplace receivable · Cr Recovery income (or the original expense, setting)                          | Memo recoveries post nothing                                                                             |
| `recon.variance.accepted`                           | Dr Fee true-up · Cr the control (reason code as a dimension)                                                                |                                                                                                          |
| `wms.grn.posted`                                    | A Goods Received note (B4 contract): Dr Inventory · Cr GRNI at PO cost                                                      | Built in: the GRN owns its journal                                                                       |
| Bill against GRN, landed cost, payment run paid     | Books' own documents (B4)                                                                                                   | Listed in the catalogue, no rule                                                                         |

- **A rule only posts nothing on purpose.** A rule may be marked "posts nothing"; the event is then kept as `skipped`. Everything else follows the B1 engine: one event, one journal; amounts from the event; nothing plugged (an event that does not balance or cannot be recorded becomes an exception to fix and replay).
- **Conditions can read the company's settings** (`settings.revenue_recognition`, `settings.recovery_posting`).
- **Hand-made rules post journals only.** Documents (invoices, credit notes) come only with the shipped defaults and the accountant's later versions of them.
- **OMS invoice checks:**
  - lines must add up to the totals, head by head;
  - HSN/SAC must be 4–8 digits;
  - GST rates must be real ones;
  - the seller GSTIN must be one of the company's registrations;
  - the invoice number must be new.
- **Credit notes** never exceed their invoice.

### Tie-outs and close

- **Open items.** Posted journal lines up to the date are summed per reference (`sub_ledger_kind` + id). An open item is a reference that does not net to zero.
- **When a control is tied:**
  - _items_ mode: nothing without a reference, and invoices or bills equal their balances (compared only for today or later);
  - _balance_ mode, for tax receivables and inventory: the balance is shown, and the tie is done elsewhere (26AS, the GST portal, WMS).
- **Close checklist (15 items).**
  - Three are blocking and cannot be ticked by hand: banks reconciled, no uncategorised bank lines, no posting exceptions.
  - The other automatic checks can be ticked as reviewed with a note. Manual items need a tick, or "not applicable".
  - The P&L review needs a note.
  - Soft close is refused with the list of what is missing. The lock needs a soft close first. A locked month's checklist cannot change.

### Foreign currency (Spec 3 §11)

- **Rates.** INR per unit, up to 8 decimals, entered by hand per currency and day. A document takes the latest rate on or before its date unless one is typed on it. All arithmetic is exact decimal: no floating-point money.
- **Invoices and bills.** Prices are typed in the party's currency and converted to rupees before GST is computed. The document keeps `exchange_rate`, `fc_total_paise` and `fc_balance_paise`, and lines keep `fc_unit_price_paise` and `fc_amount_paise`. A draft re-converts from its foreign prices when the date or rate changes.
- **Foreign payments.** The amount in the currency, plus the rupees the bank shows; the effective rate is shown. The payment must settle documents fully (allocated to the cent). Each document gives up the rupees it carries for the part paid. The realised gain is received − carried (a payment: carried − paid). Voiding restores both balances.
- **Revaluation.**
  - Open foreign invoices and bills, at the closing rate, give one journal on the date with lines per document (party, reference) against Exchange gain or loss, and its reversal on the next day.
  - One per date; undoing it cancels both days.
- **Kept in rupees in B7.** Credit notes and vendor credits for foreign parties are refused with a message (record a journal for now). Conversions from estimates, orders and recurring profiles are refused too; foreign invoices are made directly. Foreign bank accounts are not revalued. Payment runs pay rupee bills only.

### Opening balances (Spec 3 §11)

- **When Books opens a document.** Lines on Accounts receivable or payable need the customer or vendor and become opening invoices or bills (number, date, due date). Without a number, Books gives `OB-<date>-n`. A credit on receivable, or a debit on payable, belongs on advances.
- **Posting.** Debits must equal credits; the difference can go on Opening balance adjustments (3200) only by choice. The journal is dated the books-begin date, type and source `opening`.
- **Corrections.** Each later batch posts the difference per account and party against all opening journals posted (including bank openings from Banking), and creates only documents not opened before. An opening document cannot change amount (void and reopen it).
- **What opening documents are.** Opening invoices and bills carry no GST and are left out of GSTR-1, 2B matching, the ITC register and GSTR-3B.

### Tally

- **Import.** A TallyPrime masters export (XML, UTF-8 or UTF-16).
  - Ledgers are placed by their Tally group, read through user groups to the reserved ones:
    - Sundry Debtors and Creditors become customers and vendors (GSTIN, PAN, state, address);
    - tax ledgers map to the GST, TDS and TCS accounts by name;
    - Capital, Stock, Sales, Purchases and Suspense map to their Books accounts;
    - other groups become a new account of the matching type, in the D2C code blocks.
  - An account with the same name, or a ledger seen before, is reused.
  - Bill-wise details become opening invoices and bills; the rest of a party's balance is one opening document; credit balances of customers (debit of vendors) become advances.
- **Export.** Ledgers (Import › Masters first) and vouchers (Import › Transactions) of a period.
  - Debit amounts are negative, as Tally expects.
  - Receivable and payable lines are posted to the party's own ledger.
  - Names follow the Tally ledger map, else Books names, kept unique.

## Event contract for OMS, WMS and Recon

The sample events, one per rule, are in `src/automation/event-contracts.ts`. Teams can see a company's version with `GET /books/automation/defaults/<key>/sample?entityId=…`. Conventions:

- **Money** is whole paise.
- **GST** is split by the sender.
- **Dates** are `YYYY-MM-DD`.
- **Channel, gateway, courier and platform** are lower-case codes. An unknown code falls back to the parent account.
- **Clearing events list what they clear**, per order (`orders: [{ order_id, amount_paise }]`) or per AWB.
- **Warehouse GRNs** use the B4 receive body (`16-b4-purchases.md`).

Until the modules send events (roadmap step 3), **Send a test event** (refused in production) runs a sample through the engine for a test company.

## Where the code is

| Path                                                     | What                                                                                                                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/automation/event-contracts.ts`                      | Event shapes and the sample events                                                                                                                    |
| `src/automation/default-rules.ts` (+ spec, 51 tests)     | The §9 rules, built-in events; each sample chosen by its rule, balanced, accounts in the D2C chart                                                    |
| `src/automation/event-documents.service.ts`              | OMS invoice and credit-note writers, the warehouse GRN handler                                                                                        |
| `src/automation/automation.service.ts`, `…controller.ts` | Catalogue, install, settings, samples                                                                                                                 |
| `src/posting/*` (changed)                                | Rules that post nothing (`skipped`), `settings.*` in conditions, document hooks, `default_key` on rules                                               |
| `src/close/close-rules.ts` (+ spec)                      | Checklist, readiness, ageing, tie modes                                                                                                               |
| `src/close/tie-outs.service.ts`, `close.service.ts`      | Tie-out report and items; checklist, soft close, lock, reopen                                                                                         |
| `src/fx/fx-rules.ts` (+ spec)                            | Exact conversion, settlement split, revaluation, journal lines                                                                                        |
| `src/fx/fx.service.ts`, `fx-guard.ts`                    | Rates, document conversion, foreign receipts and payments, revaluation; refusal for foreign credit notes                                              |
| `src/opening/opening-rules.ts` (+ spec)                  | CSV template and reading, the opening plan (first batch and corrections)                                                                              |
| `src/opening/opening.service.ts`                         | Drafts, CSV import, posting with opening invoices and bills                                                                                           |
| `src/tally/xml.ts`, `tally-rules.ts` (+ spec)            | XML reader (UTF-16 aware), masters parsing, suggestions, XML export                                                                                   |
| `src/tally/tally.service.ts`                             | Import preview, mapping, commit, export                                                                                                               |
| Changed                                                  | invoices, bills, payments received and made, credit notes, vendor credits, contacts (currency), GST queries (no openings), `main.ts` body limit 25 MB |
| Migration `1766304000000-BooksAutomationClose.ts`        | Tables and columns above, `fx` journal source, `skipped` inbox status, `opening` source on invoices and bills                                         |
| `test/b7.int-spec.ts`, `test/fixtures/tally-masters.xml` | 13 integration tests; a sample Tally file                                                                                                             |

## API (under `/books`, header `x-organisation-id`)

| Endpoint                                                                                                                            | What                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET automation/defaults?entityId=`; `POST automation/defaults/install`                                                             | Catalogue with installed rules; install the missing defaults          |
| `GET automation/defaults/:key/sample`; `POST …/:key/send-sample`                                                                    | A rule's sample event; send it through the engine (not in production) |
| `GET`, `PUT automation/settings`                                                                                                    | Revenue at dispatch or delivery; recoveries as income or expense      |
| `GET close/tie-outs?entityId=&asOf=`; `GET close/tie-outs/:accountId/items`                                                         | Tie-out report; open items of one control                             |
| `GET close/periods?entityId=`; `GET close/periods/:id`                                                                              | Months with checklist progress; one month's checklist                 |
| `PATCH close/periods/:id/items/:key`; `PUT …/notes`                                                                                 | Status, owner, note                                                   |
| `POST close/periods/:id/soft-close`, `/lock`, `/reopen` `{ reason }`                                                                | Period moves                                                          |
| `GET fx/currencies`; `GET`, `PUT fx/rates`; `DELETE fx/rates/:id`                                                                   | Currencies; exchange rates                                            |
| `GET fx/revaluations`; `GET`, `POST fx/revaluations/preview`; `POST fx/revaluations`; `GET …/:id/lines`; `POST …/:id/undo`          | Revaluation                                                           |
| `GET opening-balances`; `GET …/template`; `POST opening-balances`; `POST …/import-csv`                                              | Batches; CSV template; create; import                                 |
| `GET`, `DELETE opening-balances/:id`; `PUT …/:id/lines`; `POST …/:id/post`                                                          | View with preview; edit; post                                         |
| `GET`, `POST tally/imports`; `GET …/:id`; `PUT …/:id/mapping`; `POST …/:id/commit`                                                  | Tally import                                                          |
| `GET tally/export?entityId=&from=&to=&kind=masters\|vouchers`                                                                       | Tally XML                                                             |
| Changed: `POST invoices`, `bills` (`exchangeRate`), `payments-received`, `payments-made` (`fcAmountPaise`), `contacts` (`currency`) |                                                                       |

## Checked

- **Unit tests: 328.** New:
  - default rules: 51;
  - FX: 6;
  - close: 6;
  - opening: 7;
  - Tally: 5.
- **Integration tests: 128 in 11 suites.** `b7.int-spec.ts` has 13:
  - the defaults installed once;
  - three OMS orders as invoices in GSTR-1;
  - settlements clearing three controls order by order;
  - a return as a credit note, a refund, a skipped delivery and memo recovery, an over-credit refused;
  - a return before its invoice waiting and replaying;
  - a warehouse GRN;
  - the deferral rule chosen when revenue is at delivery;
  - a USD invoice revalued at month end, paid with a ₹850 gain, voided, its revaluation undone on both days;
  - a USD bill paid with a ₹375 loss;
  - opening balances from CSV, an opening invoice paid, a correction posting only the change;
  - a Tally file (UTF-16) imported, posted, imported again with remembered names, exported and read back;
  - a close checklist blocking, then soft close, lock and reopen.
- **Repo:** lint, typecheck, build.
- **Fixed on the way:** the B6 suite assumed B6 was the last migration; it now undoes until its tables go.

## Not in B7

- **RBI reference rates fetched daily.** Books has no internet access to RBI; rates are entered by hand.
- **Foreign-currency bank accounts**, and their revaluation.
- **Foreign credit notes, vendor credits and opening balances.**
- **Tally day-book import (history)**, and a live XML bridge (Phase 3).
- **Opening stock by location** reconciled with WMS counts (the inventory value is one line).
- **Inter-company transfers** as sales and purchases.
- **Courier invoices as bills for GST matching.** They post as journals; see question 36.
- **Events Books publishes** (`books.*`, Spec 3 §13), and approval chains for the lock (Finance head): with the platform event bus and permissions.

## Questions for the CA (to send with the Points to Align)

34. Website prepaid and COD revenue: recognise at dispatch (the default) or at delivery?
35. Recon recoveries: book as recovery income (default) or as a reduction of the original expense?
36. Courier invoices from Recon post as journals today. Should they also be bills so they appear in 2B matching and the ITC register?
37. Opening balances: which date do they want the books to start (the opening journal is dated the books-begin date)? Will they give a Tally export or the CSV template?
38. Foreign currency: which currencies do they invoice or pay in, and which rate do they use (RBI reference, bank's TT rate)?
