# B3b — Invoices (backend)

Branch `satyam-books-b3b-be` (from `satyam-feat` at `9bf0a29`). Second part of B3 (ADR-B011).

## In plain words

An invoice is the bill to a customer. You pick the customer and items, and Books fills in everything else:

- **From the item:** description, HSN/SAC, GST rate, price, sales account (each can be changed on the line).
- **From the customer:** GST treatment (registered → B2B, consumer → B2C, overseas → export, SEZ…), place of supply (shipping state, else their state), due date (their payment terms), addresses.
- **Discounts:** per line, plus one on the whole invoice, spread over the lines before tax.
- **GST:** computed by the B2 engine on every save (CGST+SGST or IGST, cess, round-off, GSTR-1 table, e-invoice and e-way bill flags).

A **draft** can change freely and has no number. **Posting** gives the next number (`INV/26-27/00001`, no gaps) and writes the journal by itself:

```
Dr Accounts receivable (1200)   total        ← open item of this invoice, for the customer
   Cr Sales (4000 or item's)    taxable value per account
   Cr Output IGST / CGST / SGST / cess
   Cr/Dr Round off
```

Posting is refused when the customer is inactive or on **credit hold**, when the total would take the customer above their **credit limit** (unless `overrideCreditLimit`), when GST has errors (e.g. B2B without a buyer GSTIN), when the total is zero, or when the month is **locked**. After posting the invoice cannot be edited or deleted; it can be **voided** (with a reason; the journal is reversed, only while nothing has been paid) and **cloned** into a new draft. **Mark as sent** records when it went out.

Status shown to users: Draft, Unpaid, Overdue (past the due date), Partially paid, Paid, Void. Payments and credit notes arrive in B3c and reduce `balancePaise`.

## Where the code is

| Path                                     | What                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/invoices/invoice-rules.ts` (+ spec) | Pure: treatment from the customer, due date, quantity × price, discount spread, status, journal lines                                                                     |
| `src/invoices/invoice.entities.ts`       | `Invoice`, `InvoiceLine`                                                                                                                                                  |
| `src/invoices/invoices.service.ts`       | List with tab counts, get, create (optionally post), update draft, delete draft, post, void, clone, mark sent                                                             |
| `src/invoices/invoices.controller.ts`    | `/books/invoices`                                                                                                                                                         |
| `src/tax/gst.service.ts`                 | `computeIn` added: GST inside the invoice's transaction                                                                                                                   |
| `src/ledger/numbering.service.ts`        | `invoice` series `INV/{fy}/00001` added to the defaults (seeded on first posting for existing companies)                                                                  |
| migration `1765699200000-BooksInvoices`  | `books.invoices`, `books.invoice_lines`, forced row-level security; checks: posted needs number and journal, void needs a reason, due ≥ invoice date, 0 ≤ balance ≤ total |

## API (under `/books`, header `x-organisation-id`)

| Method and path               | Purpose                                                                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET invoices?entityId=`      | `status` tab (draft, unpaid, overdue, partially_paid, paid, void), `customerId`, `search` (number, reference, customer), `from`, `to`, pages; returns `counts` per tab |
| `GET invoices/:id`            | Invoice with lines, customer name, status, journal number                                                                                                              |
| `POST invoices`               | Draft (`post: true` to post at once); every problem returned together                                                                                                  |
| `PATCH invoices/:id`          | Change a draft (send `version`); lines replaced when given                                                                                                             |
| `DELETE invoices/:id`         | Drafts only                                                                                                                                                            |
| `POST invoices/:id/post`      | Number + journal; body `{ overrideCreditLimit?: true }`                                                                                                                |
| `POST invoices/:id/void`      | `{ reason }`; reverses the journal                                                                                                                                     |
| `POST invoices/:id/clone`     | New draft dated today                                                                                                                                                  |
| `POST invoices/:id/mark-sent` | Records `sentAt`                                                                                                                                                       |

## Verified (2026-12-10)

- 97 unit tests (6 new invoice rules, migration).
- Integration (`test/invoices.int-spec.ts`, real PostgreSQL, non-superuser): draft B2B to Delhi (item defaults, IGST, place of supply 07, Net 30 due date, round-off), overall discount spread, stale version 409, credit limit refusal and override, number `INV/26-27/00001` and journal lines (1200 Dr total as open item, 4000 Cr, IGST Cr), posted invoice locked, save-and-post intra-state with CGST+SGST, export under LUT with no tax, all line problems at once, credit hold, void reverses the journal, clone, mark sent, locked month refused, tab counts and search, organisation isolation, migration down/up. Whole suite 57 tests pass (the B3a migration test now undoes later phases first).
- An existing database upgraded; the first invoice of an existing company posted as `INV/26-27/00001` with journal `JV/26-27/000001`; a company without a GSTIN gets "add a GST registration first".
- `docs/accounting/try-invoices.ps1` walk-through (7 steps).

## Not yet (later parts)

- Payments received, credit notes, write-off: B3c. Estimates and sales orders converting into invoices, recurring invoices: B3d. PDF, email/WhatsApp sending, reminders: B3e. IRN and e-way bill generation: B6. OMS-sourced invoices: B7.
- Separate number series per GSTIN or channel: waiting for the CA's answer on numbering (question 16).

## Next

- B3b screens (`satyam-books-b3b-fe`): invoice list with tabs, invoice form (customer, items grid with live GST, discounts, totals), invoice view with journal, post, void, clone.
