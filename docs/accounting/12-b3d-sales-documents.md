# B3d — Estimates, sales orders, delivery challans, recurring invoices (backend)

Branch `satyam-books-b3d-be` (from `satyam-feat` at `f4eefa1`). Fourth part of B3 (ADR-B011).

## In plain words

These are the papers **before** a bill, plus bills that **repeat**. Estimates, sales orders and challans **write nothing to the accounts**, because nothing is sold yet. The invoice they turn into does, and it is made by the same invoice code as always, so the GST, numbering and posting rules live in one place.

| Document              | Number                          | What it is                                                                                                                     | Statuses                                                                                                                                                |
| --------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estimate** (quote)  | `EST/26-27/00001`               | "10 serums will cost ₹59,000, valid till 25 Dec"                                                                               | Draft → Sent → Accepted / Declined → Converted. A sent estimate past its valid-till date shows **Expired**.                                             |
| **Sales order**       | `SO/26-27/00001`                | "Nykaa confirmed 10 serums, PO 4521, ship by 20 Dec"                                                                           | Draft → Confirmed → Partly invoiced → Invoiced. Can also be **Closed** (nothing more will be billed) or **Cancelled** (only while nothing is invoiced). |
| **Delivery challan**  | `DC/26-27/00001`                | Goods leaving **without a sale yet**, under CGST Rule 55: on approval, job work, stock transfer, exhibition, liquid gas, other | Draft → Delivered → Partly invoiced / Invoiced, or **Returned** (the goods came back), or Closed                                                        |
| **Recurring invoice** | (makes normal `INV/…` invoices) | "Bill ₹25,000 + GST on the 1st of every month"                                                                                 | Active, Paused, Ended                                                                                                                                   |

How they connect:

- **Estimate → invoice** or **estimate → sales order**, in one click with nothing retyped. The estimate then shows Converted, and both documents link to each other.
- **Sales order or challan → invoice**, in full or **in part** (e.g. 6 of 10 now, 4 later). Each invoice line remembers the order line it bills.
  - What is invoiced is **worked out from those invoices**, not stored. Voiding an invoice frees its quantity again.
  - Every invoice not void counts, drafts included (as in Zoho).
  - An overall discount is shared by quantity, so the parts add up to the order.
- Invoices made this way are **ordinary invoices**: they can be edited while draft, posted, paid and credited. A converted draft cannot be edited to bill more than the order has left.
- A manual invoice cannot claim an order line.
- **Recurring invoices:**
  - Every morning at 00:45 India time, Books makes the invoices that are due, dated on their run date.
  - Depending on the schedule's setting, they are left as **drafts** to check or **posted** straight away. If posting is refused (credit limit, locked period), the invoice stays as a draft and the reason is saved on the schedule.
  - If even the draft is refused (e.g. the customer was made inactive), the run **waits**: the reason is shown and the next morning tries again.
  - Missed days are caught up, up to 24 runs. A run date can never make two invoices, even with two servers running.
  - **Pause** then **Resume** skips the dates missed while paused (as Zoho does). **Run now** makes what is due today without waiting for the morning.

## Where the code is

| Path                                          | What                                                                                                                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/sales/sales-document-rules.ts` (+ spec)  | Pure: statuses and what each shows, which actions are allowed when, lines to invoice (all or part, checked against what is left), dates                                                                                               |
| `src/sales/sales-documents.entities.ts`       | `SalesDocument` (one table for all three, `kind` decides the rules), `SalesDocumentLine`                                                                                                                                              |
| `src/sales/sales-documents.service.ts`        | List with tab counts per kind, get (lines with invoiced quantity, allowed actions, linked invoices), create, update, delete, issue, accept, decline, close, reopen, cancel, mark returned, convert to invoice, convert to sales order |
| `src/sales/recurring-invoices.*`              | Entity, DTOs, service (CRUD, pause, resume, stop, run now, daily run), scheduler                                                                                                                                                      |
| `src/sales/sales-documents.controller.ts`     | `/books/sales-documents`, `/books/recurring-invoices`                                                                                                                                                                                 |
| `src/invoices/*`                              | `InvoicesService.createIn` / `postDraftIn` (create or post inside a caller's transaction); invoices record `source_document_id` and `recurring_profile_id`, lines record `source_line_id`; checks on linked lines; source `challan`   |
| `src/common/savepoint.ts`                     | Shared by recurring journals and recurring invoices                                                                                                                                                                                   |
| migration `1765872000000-BooksSalesDocuments` | The three tables with forced row-level security (plus the scheduler's read across organisations); invoice link columns; one invoice per schedule and run date                                                                         |

## API (under `/books`, header `x-organisation-id`)

| Method and path                                                                   | Purpose                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET sales-documents?entityId=&kind=`                                             | `kind` = estimate, sales_order or challan. `status` tab is any display status, with `counts`; also `customerId`, `search` (number, reference, customer), `from`, `to`, pages                         |
| `GET sales-documents/:id`                                                         | With lines (`invoicedQuantity`), `actions` allowed now, `invoices` made from it, source and converted document numbers                                                                               |
| `POST sales-documents`                                                            | A draft (`kind`, customer, date, lines…; `challanType` for challans; `expiryDate` for estimates; `expectedDate`). `issue: true` numbers it at once                                                   |
| `PATCH …/:id`, `DELETE …/:id`                                                     | Edit (version required) while allowed; delete drafts                                                                                                                                                 |
| `POST …/:id/issue`                                                                | Number it: estimate sent, order confirmed, challan issued                                                                                                                                            |
| `POST …/:id/accept`, `/decline`, `/close`, `/reopen`, `/cancel`, `/mark-returned` | Status changes; `note` where it makes sense                                                                                                                                                          |
| `POST …/:id/convert-to-invoice`                                                   | `{ invoiceDate?, lines?: [{ lineId, quantity }], post? }` returns the invoice                                                                                                                        |
| `POST …/:id/convert-to-sales-order`                                               | Estimates: returns the draft sales order                                                                                                                                                             |
| `GET recurring-invoices?entityId=`                                                | `status` (active, paused, ended), `customerId`                                                                                                                                                       |
| `GET recurring-invoices/:id`                                                      | With the invoices it made (latest 50)                                                                                                                                                                |
| `POST recurring-invoices`                                                         | `name`, customer, `frequency` (daily, weekly, monthly, quarterly, half_yearly, yearly), `every`, `startDate`, `endDate?`, `action` (draft or post), lines… Checked like an invoice on its start date |
| `PATCH …/:id`, `DELETE …/:id`                                                     | Edit (version); delete only before it has made an invoice (otherwise stop it)                                                                                                                        |
| `POST …/:id/pause`, `/resume`, `/stop`, `/run`                                    | As described above                                                                                                                                                                                   |

## Decisions

- **One table for the three documents.** They share the shape of an invoice (customer, GST, lines). The kind decides the statuses and actions, and the database enforces which statuses each kind may have.
- **Numbered when issued**, like invoices: drafts have no number, so deleting a draft leaves no gap. Rule 55 wants challans serially numbered.
- **Invoiced quantity is calculated from the invoice lines**, never stored, so it can't drift (void → freed).
- A sales order/challan with invoices cannot be edited or cancelled; close it instead. A closed one can be reopened.
- Challans show GST for information (Rule 55 asks for the rate and tax when goods move for supply). No tax is booked.

## Questions for the CA (add to the list)

23. **Stock transfer challans** between our own branches with **different GSTINs** are a taxable supply and need an invoice, not a challan. Should Books refuse a stock-transfer challan when the customer's GSTIN differs from ours, or only warn?
24. **Goods on approval** not returned within 6 months become a supply (s.31(7)). Should Books flag challans of type "on approval" older than 6 months?

## Verified (2026-12-10)

- **Unit tests:** 125, 12 of them new (the rules and the migration).
- **Integration** (`test/sales-documents.int-spec.ts`, real PostgreSQL), 7 tests:
  - migration down/up;
  - estimate: numbered on send, shown expired after its validity, accepted, converted to an invoice once;
  - estimate → sales order → 6 of 10 invoiced and posted, with the overall discount shared;
  - too much refused; edits blocked; the rest as a draft;
  - editing a converted draft beyond the order refused, within it accepted;
  - void frees the quantity; a manual invoice cannot claim an order line; close/reopen;
  - challans: type required, returned, another invoiced in full; tabs and counts;
  - recurring invoice catches up three months, never twice, then ends after its end date;
  - a refused run waits with the reason shown; pause/resume skips; stop ends; delete only when unused;
  - organisation isolation.
- **Bugs found and fixed by the tests:**
  - dates read in plain SQL shifted a day (now read as text);
  - a refused run with several problems was not recorded.
- **Whole suite:** 72 integration tests. Root lint, typecheck, test and build pass.
- **Upgrade:** the migration ran on a database already holding invoices, payments and credit notes.
- **Walk-through:** `try-sales-documents.ps1`, run against the service with the same calls; Swagger lists all 17 new paths.

## Next

- B3d screens: Estimates, Sales Orders, Delivery Challans (list, form, view with convert and status actions; part-invoicing dialog), Recurring Invoices (list, form, view with its invoices); "made from" links on invoices.
