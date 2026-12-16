# B4 — Purchases (backend)

Branch `satyam-books-b4-be` (from `satyam-feat` at `9002604`). One phase, Zoho Books style (lead decision): purchase orders, goods received, bills, vendor credits, payments made, expenses and payment runs, with three-way match, landed cost and TDS. Screens follow on their own branch.

## In plain words

| Document           | Number                                | What it is                                                                   | Accounts                                                                                |
| ------------------ | ------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Purchase order** | `PO/26-27/00001` (when issued)        | "Send us 1,000 bottles at ₹20"                                               | Nothing (like an estimate)                                                              |
| **Goods received** | `PR/26-27/00001`                      | "600 bottles arrived today" — typed in Books, or sent by the warehouse (WMS) | Dr Inventory, Cr **GRNI** (goods received, not invoiced) at the PO price                |
| **Bill**           | the vendor's own number, e.g. `PK-91` | The vendor's invoice. Draft, then posted                                     | Dr cost (or GRNI for received goods), Dr input GST, Cr Accounts payable, Cr TDS payable |
| **Vendor credit**  | `VC/26-27/00001`                      | Goods returned or a price reduced (our debit note)                           | Turns the bill round: Dr payable, Cr cost, Cr input GST                                 |
| **Payment made**   | `PAY/26-27/00001`                     | Money paid to a vendor                                                       | Dr payable per bill (extra = vendor advance), Cr bank                                   |
| **Expense**        | —                                     | Paid on the spot, no bill (card, cash, an employee)                          | Dr expense, Dr input GST, Cr bank / card / employee reimbursements                      |
| **Payment run**    | `PRUN/26-27/00001`                    | A batch of bills to pay together                                             | Nothing until **Pay**, which records one payment per vendor                             |

How they connect:

- **PO → goods received → bill.** "Receive" takes everything still to come (or the quantities given). "Convert to bill" makes a draft bill for what was received and not yet billed; services are billed against what was ordered.
- **Three-way match** when a bill line points to a PO line. Posting compares three things:
  - quantity billed (this bill plus earlier ones) against quantity received,
  - quantity billed against quantity ordered,
  - the bill's net price against the PO's.

  Any difference **refuses the posting**, listing every one. **Post accepting the differences** (with a note) records the bill as _variance accepted_, with the note kept on it. Settings → Purchases has price and quantity tolerances, and whether goods must be received before they are billed.

- **GRNI:**
  - Receiving books the goods into Inventory against GRNI.
  - The bill clears GRNI for what it bills (oldest receipts first), at the received cost. If the bill's price differs, the difference goes to **Purchase price variance**.
  - The GRNI balance per receipt is therefore exactly "received, not yet billed": the figure the CA needs at month end.
  - A receipt cannot be voided once a bill uses it.
- **Landed cost:** a freight, duty or clearing bill line can name a goods receipt. Its amount is then added to Inventory and spread over that receipt's lines by value, instead of going to freight expense.
- **Bill numbers** are the vendor's. The same number from the same vendor is refused (any letter case) unless the first one is void.
- **TDS** (B2 engine):
  - The vendor's TDS section is the bill's default; it can be changed per bill, or set to none.
  - TDS is worked out on the **taxable value, without GST** (CBDT circular 23/2017), with the yearly limits and lower-deduction certificates.
  - It is recorded in the TDS register against the bill. The vendor is owed total − TDS. Voiding the bill reverses the TDS entry.
- **GST:**
  - Input credit goes to Input CGST/SGST/IGST. Blocked credit (s.17(5)) goes to Ineligible GST.
  - **Intra- or inter-state is decided by the vendor's state** (from its GSTIN) against the place of supply, which is our state for purchases. The B2 engine compared our own state, which is right for sales only; that was fixed in this phase.
  - **Overseas services** (import of services) get IGST under **reverse charge** by default: the vendor is paid the value only, and we book the GST both ways (Dr input RCM, Cr GST payable RCM). Imported goods pay IGST at customs, so switch reverse charge off on such bills.
  - SEZ vendors are always inter-state.
- **MSME:** a bill from a micro or small vendor (Udyam number on the vendor) shows its **pay-by date**: the agreed terms, at most 45 days, or 15 days when none are agreed (MSMED Act s.15). Paying later loses the expense deduction until it is paid (Income-tax s.43B(h)). The bill list can filter to MSME bills.
- **Payments made:**
  - The oldest bills are paid first unless you choose which.
  - Extra money is a **vendor advance**; apply it to later bills, or record the vendor's **refund**.
  - Any application can be **undone**.
  - A payment or credit is voided only after its refunds are undone; voiding reverses every journal it made.
- **Payment runs:**
  1. Choose bills, or "everything due by a date". A bill already in an open run is refused.
  2. **Approve**. The approver must be someone other than the maker; until logins exist (B-14) this applies only to named users (`x-user-id`).
  3. **Bank file**: a CSV with one row per vendor; NEFT, or RTGS from ₹2 lakh. Vendors without bank details are listed and block the file.
  4. **Pay**: records the payments against exactly those bills, all or nothing.
- **Vendor bank details** (account name, number, IFSC, bank) are now on vendors, with checks on the format.

## For the warehouse team (WMS integration contract)

Books owns purchase orders and receiving, the Zoho Books way. The warehouse links in with **keys**, so neither side copies the other's data.

1. **Items:** put your SKU id on the Books item as `externalRefs: { "wms.skuId": "<your id>" }` (or use the same SKU). Receipts may name items by `sku`, which is matched to the item's SKU or its `wms.skuId`.
2. **Goods receipt (GRN):** `POST /books/purchase-receives` with header `x-organisation-id`:

   ```json
   {
     "entityId": "<Books company id>",
     "source": "wms",
     "externalId": "<your GRN id>",
     "purchaseOrderId": "<Books PO id, if received against a PO>",
     "vendorId": "<Books vendor id, if no PO>",
     "receiveDate": "2026-12-05",
     "externalRefs": { "wms.grnId": "<your GRN id>", "wms.warehouseId": "<…>" },
     "lines": [
       { "purchaseOrderLineId": "<Books PO line id>", "quantity": 600 },
       { "sku": "WMS-SKU-77", "quantity": 50, "unitCostPaise": 2000 }
     ]
   }
   ```

   - **Idempotent:** the same `source` + `externalId` is booked once. Sending it again returns the receipt already booked, with `"alreadyRecorded": true` and HTTP **200** instead of 201. Retries are safe.
   - Errors come back as HTTP 422 with every problem in `errors[]` (unknown SKU, more than the PO has left, a service item…).
   - Receipts from the warehouse are booked like late automatic postings: they are accepted into a soft-closed period, flagged late.

3. **Purchase orders:** `GET /books/purchase-orders?entityId=…&status=issued` lists the open orders, and `GET /books/purchase-orders/:id` returns each line's id, item, ordered, received and billed quantities. The warehouse receives against these line ids. Keep your own PO id on the Books PO with `externalRefs: { "wms.poId": "…" }`.
4. **What the warehouse never does:** bills, prices or accounts. Cost comes from the PO, or from `unitCostPaise` when there is no PO.

Interlinking (step 3 of the roadmap) can later move the same call onto a Bull queue with the same body.

## Where the code is

| Path                                                                                         | What                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/purchases/purchase-rules.ts` (+ spec)                                                   | Pure: treatment from the vendor, MSME date, display statuses, three-way match, receipts oldest first, landed-cost spread, every journal, bank-file rows       |
| `src/purchases/purchase-builder.ts`                                                          | Vendor and item defaults (purchase price, account: item's, else Inventory for goods, Other expenses for services), discounts, place of supply, GST through B2 |
| `src/purchases/purchases.entities.ts`, `purchases.dto.ts`                                    | Tables and request shapes                                                                                                                                     |
| `src/purchases/bills.service.ts`                                                             | Bills: drafts, duplicate check, posting (match, GRNI, PPV, landed cost, TDS, journal), void, list with tabs and outstanding total; purchase settings          |
| `src/purchases/payables.service.ts`                                                          | Payable side of payments and credits: open bills, apply, undo, vendor refund, void (mirrors receivables)                                                      |
| `src/purchases/vendor-credits.service.ts`, `payments-made.service.ts`, `expenses.service.ts` | The documents                                                                                                                                                 |
| `src/purchases/purchase-orders.service.ts`, `receives.service.ts`                            | Orders (status from received and billed quantities, receive, convert to bill) and goods received (manual and WMS)                                             |
| `src/purchases/payment-runs.service.ts`                                                      | Runs: create, approve, bank file, pay, cancel                                                                                                                 |
| `src/purchases/purchases.controller.ts`                                                      | The endpoints below                                                                                                                                           |
| migration `1766044800000-BooksPurchases`                                                     | 16 tables with forced row-level security; vendor bank columns on contacts; journal sources `vendor_credit`, `expense`, `purchase_receive`                     |
| `src/tax/gst-calculator.ts`                                                                  | Fix: purchases use the vendor's state for intra/inter                                                                                                         |
| `src/tax/tds.service.ts`                                                                     | `recordIn` / `reverseIn` (inside the bill's transaction), `enabledIn`                                                                                         |

Number series added: `purchase_order` (PO), `purchase_receive` (PR), `vendor_credit` (VC), `payment_made` (PAY), `payment_run` (PRUN).

## API (under `/books`, header `x-organisation-id`; `x-user-id` is recorded as the actor)

| Method and path                                                           | Purpose                                                                                                                                 |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `GET purchase-orders?entityId=`                                           | Tabs (draft, issued, partially_received, received, partially_billed, billed, closed, cancelled) with counts; vendor, search, dates      |
| `GET purchase-orders/:id`                                                 | Lines with received and billed quantities; receipts and bills; `actions` allowed now                                                    |
| `POST purchase-orders`, `PATCH …/:id`, `DELETE …/:id`                     | Draft (`issue: true` numbers it); edit while nothing is received or billed; delete drafts                                               |
| `POST purchase-orders/:id/issue`, `/close`, `/reopen`, `/cancel`          | Status (cancel only with nothing received or billed)                                                                                    |
| `POST purchase-orders/:id/receive`                                        | `{ date?, lines?: [{ lineId, quantity }] }`: goods received                                                                             |
| `POST purchase-orders/:id/convert-to-bill`                                | `{ billNo, date?, lines? }`: draft bill for what is left to bill                                                                        |
| `GET purchase-receives?entityId=`, `GET …/:id`                            | Receipts (`unbilled=true`: with goods not yet billed); lines with billed quantity                                                       |
| `POST purchase-receives`                                                  | Manual or warehouse receipt (contract above)                                                                                            |
| `POST purchase-receives/:id/void`                                         | `{ reason }`; refused once a bill uses it                                                                                               |
| `GET bills?entityId=`                                                     | Tabs (draft, open, overdue, partially_paid, paid, void) with counts and `outstandingPaise`; vendor, search, dates, `dueBy`, `msme=true` |
| `GET bills/:id`                                                           | Lines, payments and credits on it, receipts it cleared, landed cost, PO number                                                          |
| `POST bills`, `PATCH …/:id`, `DELETE …/:id`                               | Draft (`post: true` posts; with `acceptVariance` and `varianceNote`)                                                                    |
| `POST bills/:id/post`                                                     | `{ acceptVariance?, varianceNote? }`                                                                                                    |
| `POST bills/:id/void`                                                     | `{ reason }`; take payments and credits off first                                                                                       |
| `GET`, `POST vendor-credits`; `GET`, `PATCH`, `DELETE …/:id`              | `billId` without lines copies the bill's lines (received goods go back to Inventory)                                                    |
| `POST vendor-credits/:id/post`, `/apply`, `/refund`, `/void`              | Post (set against the bill), apply to bills, vendor refunds it, void                                                                    |
| `GET`, `POST payments-made`; `GET …/:id`                                  | Pays oldest first unless `allocations`; extra is an advance; `bankChargesPaise` on top                                                  |
| `POST payments-made/:id/apply`, `/refund`, `/void`                        | Advance to bills; vendor returns it; void                                                                                               |
| `POST payable-applications/:id/undo`                                      | Take a payment or credit off a bill (or reverse a vendor refund)                                                                        |
| `GET vendor-credits-available?entityId=&vendorId=`                        | Unused advances and vendor credits                                                                                                      |
| `GET`, `POST expenses`; `GET …/:id`; `POST …/:id/void`                    | Expenses; `taxCode` for GST, `reverseCharge`, `itcBlocked`                                                                              |
| `GET`, `POST payment-runs`; `GET …/:id`                                   | Bills or `dueBy`; items with vendor, bill, payment; `problems` = vendors missing bank details                                           |
| `POST payment-runs/:id/approve`, `/pay`, `/cancel`; `GET …/:id/bank-file` | Approve (another person), pay (`{ date?, referenceNo? }`), cancel (`{ reason }`), CSV                                                   |
| `GET`, `PUT purchase-settings`                                            | `priceToleranceBp`, `quantityToleranceBp` (100 = 1 %), `requireReceipt`                                                                 |

## Checked

- Unit tests: 192 (purchase rules 20, contacts bank details, tax engine purchase state). Integration tests on PostgreSQL: 92 (12 new in `test/purchases.int-spec.ts`), with the ledger's open items compared to every bill and every receipt after each step:
  - migration down and up;
  - PO → partial receipt → bill from PO (matched, GRNI cleared, MSME date);
  - match refusals: billed before received, price differs; accepted with a note posts the variance;
  - duplicate bill number refused;
  - TDS 194J(b) on the taxable value only, void reverses it, the number reusable;
  - import of a service under reverse charge;
  - landed cost into Inventory;
  - vendor credit for returned goods;
  - payments oldest first, advance, undo, apply, vendor refund, void refused after a refund;
  - expense on a company card;
  - payment run: maker-checker, missing bank details, bank file, a bill in two runs refused, pay;
  - warehouse receipt by SKU id, sent twice and booked once, billed without a PO;
  - settings, and other organisations seeing nothing.
- Repo lint, typecheck, tests and build. Upgrade on a database with data. Built service walk-through (PO → receive → bill → payment; warehouse receipt twice).

## Not in B4 (later phases)

- **Documents inbox with OCR:** needs an OCR provider (a new dependency, lead decision) and file storage (platform team).
- **Approval chains and permissions:** auth-service (B-14). Payment runs already keep maker and approver.
- **Recurring bills and expenses:** with the B4 screens or after; the recurring-invoice code is the model.
- **PO and payment-advice PDFs and sending:** the B3e PDF and outbox code can print and send them, to be wired with the screens.
- **TDS on advances (deducted when paid), 194Q on purchases of goods, TDS challans and returns:** 194Q and challans in B6; advances on the CA's answer.
- **Import IGST on goods (bill of entry):** B6 with GST returns.
- **GSTR-2B matching of bills:** B6.
- **Bank-specific payment file layouts:** when the client names its banks.

## Walk-through

`docs\accounting\try-purchases.ps1` (service running): PO, goods received, bill from the PO, a price difference refused, then accepted, payment, vendor credit, expense, payment run with bank file, and a warehouse receipt sent twice.
