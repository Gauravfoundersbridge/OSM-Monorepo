# B4 screens — purchases

Branch `satyam-books-b4-fe` (from `satyam-feat` at `c2109ba`, after the B4 backend PR #21). Screens for the B4 backend (`16-b4-purchases.md`). With these, **B4 (purchases) is complete**.

## Where the code lives

Under `app/frontend/platform-web/src/accounting/purchases/`:

| Path                                  | What                                                                                                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `purchaseTypes.ts`, `purchasesApi.ts` | Shapes and one typed call per B4 endpoint (POs, goods received, bills, vendor credits, payments made, expenses, payment runs, settings). The bank file is fetched as a file with the platform headers |
| `purchaseForm.ts` (+ test)            | Labels and colours; purchase treatment from the vendor (same rule as the service); form state, checks and API input for every form; oldest-due-first allocation; tolerance % ↔ basis points           |
| `usePurchaseSetup.ts`                 | Vendors, purchase items, GST registrations, tax rates and accounts for the forms                                                                                                                      |
| `components/PurchaseLines.tsx`        | The lines grid: item (fills purchase price, description and account), account, qty, rate, discount, tax, **ITC blocked**, live taxable amount; on bills, "Landed cost on" a goods receipt             |
| `components/PurchaseView.tsx`         | Read-only lines (optionally with received / billed columns), tax facts and totals                                                                                                                     |
| `components/PayableParts.tsx`         | Payments and credits on a bill (with Undo), apply to bills, open bills with amounts, delete-draft dialog                                                                                              |
| `components/VendorBillsCard.tsx`      | Bills, outstanding and unused credit on a vendor's page                                                                                                                                               |
| `pages/*`                             | 22 pages (below)                                                                                                                                                                                      |
| `pages/PurchasePages.test.tsx`        | Bills list and MSME filter, post accepting differences, payment from a bill, receive on a PO, payment run problems and pay                                                                            |

Shared pieces changed: the live GST preview takes `direction: 'purchase'`; the totals box takes its empty text; the refund dialog takes its account label ("Deposited to" for money back from a vendor). Vendors get **Bank details (for payment runs)** on their form (account number 6–18 digits, IFSC checked, both or neither) and their page.

Menu **Purchases**: Vendors, Expenses, Purchase Orders, Goods Received, Bills, Payments Made, Vendor Credits, Payment Runs, Purchase Settings.

## Screens

| Where                    | What                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Purchase Orders          | Tabs Draft, Issued, Partly received, Received, Partly billed, Billed, Closed, Cancelled with counts; search and dates. Form with live GST (place of supply = our state, imports 96; reverse charge automatic or set), **Save and Issue**. Order page: lines with Received and Billed, its receipts and bills, and only the actions the service allows: Issue, **Receive goods**, **Convert to bill**, Close, Reopen, Cancel, Edit, Delete. |
| Receive goods (dialog)   | Date and quantity per goods line, starting with what is left to receive. Opens the new receipt.                                                                                                                                                                                                                                                                                                                                            |
| Convert to bill (dialog) | The vendor's bill number, date, quantities (starting with received but not billed). Makes a draft bill and opens it for checking against the vendor's bill.                                                                                                                                                                                                                                                                                |
| Goods Received           | Tabs All, Waiting for a bill, Void; vendor, order, and where it came from (entered here or the warehouse). **Record goods received** without an order. Receipt page: lines with billed quantity, journal, Void (only while not billed).                                                                                                                                                                                                    |
| Bills                    | Tabs with counts, **outstanding payables**, search, dates, **Due by** and **MSME vendors only**; the MSME pay-by date beside the due date. Form: vendor, the vendor's bill number, terms and due date, TDS (vendor default, none, or a section), reverse charge, lines, overall discount, live tax. Bill page below.                                                                                                                       |
| Bill page                | Tax (treatment, GSTIN, place of supply, reverse charge, TDS, input credit), MSME pay-by date, purchase order, match result and note, journal; lines; goods received it clears and landed cost; totals with TDS, payable, paid and balance; payments and credits with Undo; unused vendor credit notice. Actions: Post, Edit, Delete, **Record payment**, **Create vendor credit**, Void.                                                   |
| Three-way match          | When posting is refused, the differences are listed with **Post accepting differences**, which asks for a note (kept on the bill; price differences go to purchase price variance).                                                                                                                                                                                                                                                        |
| Payments Made            | Tabs All, Recorded, Advance left, Void. Form: vendor, amount, bank charges, date, mode, paid through (bank, cash or card), UTR, cheque; unpaid bills dated on or before the payment, filled oldest due first; summary of applied, advance and what leaves the bank. From a bill it starts with that bill's balance. Payment page: Apply to bills, Vendor refund, Void, bills paid with Undo.                                               |
| Vendor Credits           | Tabs Draft, Open, Closed, Void. From a bill (**Create vendor credit**) the lines start from the bill to cut down; item lines take the service's account (the bill's, or Inventory for received goods). Credit page: input credit reversed, Apply to bills, Refund from vendor, Void.                                                                                                                                                       |
| Expenses                 | List with the total for the filter. Form: date, expense account, amount before GST, paid through (bank, cash, card or Employee reimbursements), vendor, GST, HSN/SAC, service, ITC blocked, reverse charge, with the tax shown live. Expense page with Void.                                                                                                                                                                               |
| Payment Runs             | New run: bills due by a date (all ticked, untick to leave out), payment date, bank account. Run page: bills by vendor, **Fix before the bank file** (vendors without bank details), Approve (a second person), **Download bank file**, **Mark as paid** (one payment per vendor, bank batch reference), Cancel.                                                                                                                            |
| Purchase Settings        | Price and quantity tolerance (%), "Goods must be received before they are billed".                                                                                                                                                                                                                                                                                                                                                         |
| Vendor page              | Bank details (account shown as ••last 4), bills with outstanding, unused advances and credits, Record payment, New bill.                                                                                                                                                                                                                                                                                                                   |

## Found by the browser run and fixed

- A vendor credit made from a bill copied the bill line's account; for received goods that is GRNI, which a credit cannot use. Item lines now leave the account to the service (unit test added).
- A draft bill tied to an order said "No purchase order" under Match; it now says the match is checked when posted.
- `npx tsc -p .` checks nothing in platform-web (its `tsconfig.json` only lists references); the project's `npm run typecheck` (`tsc -b`) is the one that counts, and found a wrong import and a too-wide filter type.

## Checked

- Web: 107 tests (15 new), `tsc -b`, lint. Repo lint, typecheck, tests and build.
- Browser run (Chrome) on a fresh database against the built service: PO for 1,000 bottles → issue → receive 600 → convert to bill → rate changed to ₹21 → posting refused with the difference → posted accepting it with a note → payment from the bill → bill Paid; expense with GST; direct bill for an unregistered vendor; payment run showing the missing bank details → approve; every list; vendor page; vendor credit for 50 bottles from the bill. The only console errors were the dev `env.js` 404 and the 422 of the refused match (on purpose). Service log: no errors.

## Try it

```powershell
npm run start:dev -w accounting-service
npm run dev -w platform-web
```

Open http://localhost:3000/accounting → **Purchases**. Add a vendor (with bank details for payment runs) and an item with a purchase price, then Purchase Orders → New. `try-purchases.ps1` fills the same flow through the API.
