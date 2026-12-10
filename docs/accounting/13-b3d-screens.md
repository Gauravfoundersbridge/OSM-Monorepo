# B3d screens — Estimates, sales orders, delivery challans, recurring invoices

Branch `satyam-books-b3d-fe` (from `satyam-feat` at `fb54eb0`). Screens for the B3d backend (`12-b3d-sales-documents.md`). With these, B3d is complete.

## Where the code lives

Under `app/frontend/platform-web/src/accounting/salesdocs/`:

| Path                                  | What                                                                                                                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `salesDocTypes.ts`, `salesDocsApi.ts` | Shapes and typed calls for `/books/sales-documents` and `/books/recurring-invoices`                                                                                                                                                                                     |
| `salesDocForm.ts` (+ test)            | Per-kind settings (titles, paths, tabs, "Mark as sent / Confirm / Issue", second date); status labels and colours; challan types; form → API input with all problems; what is left to invoice; the convert dialog's quantities; the recurring form and schedule wording |
| `pages/SalesDocsPage.tsx`             | One list for the three kinds (tabs with counts, search, dates)                                                                                                                                                                                                          |
| `pages/SalesDocFormPage.tsx`          | One form for the three kinds, with live GST                                                                                                                                                                                                                             |
| `pages/SalesDocDetailPage.tsx`        | One view for the three kinds: status actions, convert dialog, invoices made from it                                                                                                                                                                                     |
| `pages/RecurringInvoicePages.tsx`     | Recurring invoices: list, form, view                                                                                                                                                                                                                                    |
| `pages/SalesDocPages.test.tsx`        | Part invoicing from a sales order, challan list and form, recurring "Run now"                                                                                                                                                                                           |

Shared: `invoices/useGstPreview.ts` is the live GST hook used by the new forms. Invoice rows now carry `sourceLineId`, so **editing a converted draft keeps its link to the order line**, and the service refuses billing beyond the order.

Menu (Sales, in Zoho's order): Customers, **Estimates**, **Sales Orders**, **Delivery Challans**, Invoices, **Recurring Invoices**, Payments Received, Credit Notes.

## Screens

| Route                                                            | Screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/accounting/estimates` · `/sales-orders` · `/delivery-challans` | Tabs per kind with counts. Estimates: Draft, Sent, Accepted, Declined, Expired, Converted. Orders: Draft, Confirmed, Partly invoiced, Invoiced, Closed, Cancelled. Challans: Draft, Delivered, Partly invoiced, Invoiced, Returned, Closed. Plus search and dates. Columns: date, number, reference / PO, customer, (challan type), status, (valid until / expected shipment), amount.                                                                                                                   |
| `…/new`, `…/:id/edit`                                            | Customer, (challan type), date, valid until / expected shipment / expected return, reference or customer PO. The same items grid as invoices, with **live totals**; notes and terms. Save as Draft, or Save and Send / Confirm / Issue. A line under the header says nothing is booked until it becomes an invoice.                                                                                                                                                                                      |
| `…/:id`                                                          | Number and status, customer, date, challan type. The actions offered are only those the service allows now: Edit, Delete (drafts), Mark as sent / Confirm / Issue, Mark accepted / declined, **Convert to sales order** (opens the new order), **Convert to invoice**, Close, Reopen, Cancel order, Mark returned (with an optional note). Shows details (PO, dates, "Made from" / "Became" links), tax, lines with an **Invoiced** column (orders and challans), the invoices made from it, and totals. |
| Convert to invoice (dialog)                                      | Invoice date; "Post it now" or a draft to check. Orders and challans list each line with ordered, invoiced, and **Invoice now**, which defaults to what is left and can be changed for a part invoice. Opens the new invoice.                                                                                                                                                                                                                                                                            |
| `/accounting/recurring-invoices`                                 | Tabs All, Active, Paused, Ended; name (with "Last run had a problem"), customer, repeats, next invoice, drafts or posted, status, amount                                                                                                                                                                                                                                                                                                                                                                 |
| `/accounting/recurring-invoices/new`, `/:id/edit`                | Name, customer, repeat every N day / week / month / quarter / half year / year, starts on, ends on (empty = never), payment terms, reference, each invoice a draft or posted at once; the items grid with live totals                                                                                                                                                                                                                                                                                    |
| `/accounting/recurring-invoices/:id`                             | Schedule (next and last invoice, how many made, draft or posted), the last problem if any, the invoices made. Actions: Edit, Pause / Resume, **Run now** (when an invoice is due), Stop (with a warning), Delete (only before any invoice)                                                                                                                                                                                                                                                               |
| `/accounting/invoices/:id` (changed)                             | "Made from" links to the estimate, sales order or challan, and "Made by" to the recurring invoice                                                                                                                                                                                                                                                                                                                                                                                                        |

## Verified (2026-12-10)

- **Web tests:** 78 pass, 11 of them new:
  - the form rules for all three kinds;
  - the convert quantities;
  - the recurring form;
  - part invoicing from an order, including the over-limit message;
  - the challan list and its type check;
  - recurring "Run now".
- **Repo checks:** root lint, typecheck, test and build pass.
- **Browser run** against the real service and a fresh database, every step checked:
  - **Estimate to sales order:** an estimate is made with live totals, sent as `EST/26-27/00001` and accepted. It becomes a sales order, which is edited (PO and shipment date) and confirmed as `SO/26-27/00001`.
  - **Billing the order:** 6 of 10 are invoiced and posted, and the invoice links back to the order. The order shows Partly invoiced.
  - **Editing a converted draft:** the rest (4) becomes a draft invoice. Editing it to 5 is refused with the service's message; 3 is accepted, and the order shows 9 invoiced.
  - **Challan:** issued as `DC/26-27/00001` (Delivered), then marked returned with a note.
  - **Recurring invoice:** created, "Run now" made three monthly invoices, then paused.
  - **Console:** no errors, apart from the intended 422 for the refused edit.

## Next

- B3e: customer statements, payment reminders, PDFs, sending by email, import/export. Libraries to approve first: pdfmake, ExcelJS, papaparse.
