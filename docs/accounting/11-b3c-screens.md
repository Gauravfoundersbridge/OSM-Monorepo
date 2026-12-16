# B3c screens — Payments received and credit notes

Branch `satyam-books-b3c-fe` (from `satyam-feat` at `1eaf32e`). Screens for the B3c backend (`10-b3c-payments-credit-notes.md`). With these, B3c is complete.

## Where the code lives

Under `app/frontend/platform-web/src/accounting/receivables/`:

| Path                                                                              | What                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receivableTypes.ts`, `receivablesApi.ts`                                         | Shapes and typed calls for `/books/payments-received`, `/books/credit-notes`, `/books/receivables`, invoice write-off                                                                                                             |
| `paymentForm.ts` (+ test)                                                         | Labels (modes, reasons, credit note status); bank/cash accounts; open invoices; oldest-due-first allocation (same rule as the service); payment form → API input with every problem and the running summary; apply-dialog amounts |
| `creditNoteForm.ts` (+ test)                                                      | Credit note form state, lines copied from an invoice, form → API input (accounts left to the reason)                                                                                                                              |
| `components/ReceivableParts.tsx`                                                  | Applications list with Undo, apply dialog, open-invoices table with amount boxes, refund dialog, reason dialog (void, write-off)                                                                                                  |
| `pages/PaymentsPage.tsx`, `PaymentFormPage.tsx`, `PaymentDetailPage.tsx`          | Payments received list, record payment, payment view                                                                                                                                                                              |
| `pages/CreditNotesPage.tsx`, `CreditNoteFormPage.tsx`, `CreditNoteDetailPage.tsx` | Credit notes list, form, view                                                                                                                                                                                                     |
| `pages/ReceivablePages.test.tsx`                                                  | Record payment, prefill from an invoice, apply an advance, invoice record payment / credit note / write-off                                                                                                                       |

Shared with invoices (moved out of the invoice form, no change in behaviour): `invoices/components/SalesLines.tsx` (items grid and live totals box) and `salesLinesInput` / `rowsFromLines` in `invoices/invoiceForm.ts`.

Menu: Sales → **Payments Received**, **Credit Notes**.

## Screens

| Route                                       | Screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/accounting/payments-received`             | Tabs All, With advance, Recorded, Void with counts; search (number, reference, customer); dates; columns date, number, reference, customer, mode, amount, unused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/accounting/payments-received/new`         | Customer, amount received, bank charges, TDS deducted by the customer, date, mode (cheque asks for its number and date), deposit to (bank or cash accounts), reference. Below it, the customer's unpaid invoices dated on or before the payment, each with an amount box and "Pay in full". The amount is spread **oldest due first** while you type it, until you type against an invoice yourself; "Fill oldest first" and "Clear" are also there. A summary shows the amount received, TDS (counts as paid), the amount applied, the **advance** (excess), and what goes into the bank. If the customer already has unused credit, a note says so. From an invoice's **Record payment**, the form starts with that invoice's balance on it. |
| `/accounting/payments-received/:id`         | Number, status (Recorded, Advance left, Void), customer, date, mode; deposit account, reference, cheque, journal link; the amounts; the invoices paid and any refunds, each with **Undo**. Actions: **Apply to invoices** and **Refund** (while an advance is left), **Void** (refused with the reason shown while a refund stands)                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/accounting/credit-notes`                  | Tabs All, Draft, Open, Closed, Void with counts; search; dates; columns date, number, invoice number, customer, reason, status, amount, balance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/accounting/credit-notes/new`, `/:id/edit` | Customer, against invoice (the customer's posted invoices, or none for a general credit), reason, date, reference. Picking an invoice copies its lines and overall discount and locks the customer; the GST treatment and place of supply come from the invoice. A line under the header says which account it books to (Sales returns for returns). The same items grid as invoices, with **live totals**. Save as Draft or Save and Post. From an invoice's **Create credit note**, the invoice is already picked.                                                                                                                                                                                                                           |
| `/accounting/credit-notes/:id`              | Number, status, customer, date, reason and original invoice; GST warnings (s.34 deadline, B2B without an invoice); tax (treatment, GSTIN, place of supply, GSTR-1 9B), original invoice, journal; lines; totals with used, refunded and credit left; "Where the credit went" with **Undo**. Actions: draft → Edit, Post, Delete; posted → **Apply to invoices**, **Refund** (while credit is left), **Void**                                                                                                                                                                                                                                                                                                                                   |
| `/accounting/invoices/:id` (changed)        | New actions: **Record payment** and **Write off** (while something is due), **Create credit note**. A note lists the customer's unused advances and credit notes with links. A "Payments and credits" section lists each payment, credit note and write-off on the invoice, with **Undo**.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Every undo opens a small dialog with its date (default: the original date) and says what will happen; the service writes a journal for it.

## Verified (2026-12-10)

- **Web tests:** 67 pass, 12 of them new:
  - payment form rules and checks;
  - credit note form rules;
  - record payment with oldest-first spread and the advance;
  - prefill from an invoice;
  - applying an advance;
  - invoice record payment / credit note / write-off.
- **Repo checks:** root lint, typecheck, test and build pass.
- **Browser run** against the real service and a fresh database, run twice, each step checked:
  - a payment with bank charges and TDS, spread over two invoices;
  - a second payment from an invoice with an advance;
  - a refund; void refused while the refund stands;
  - the advance applied to a new invoice, then that application undone;
  - a credit note from an invoice with 4 of 10 returned, posted, applied to another invoice and the rest refunded in cash;
  - a write-off with the unused-credit note shown, then undone;
  - both lists.
  - The only console errors are the existing favicon 404 and the intended 422 (void refused).
- **Bug found and fixed in the browser run:** after Apply, opening Refund straight away could pre-fill the old balance. The detail pages now show the updated document the service returns, and the refund amount follows the available credit until typed.

## Next

- B3d: estimates, sales orders, delivery challans, recurring invoices (backend, then screens).
