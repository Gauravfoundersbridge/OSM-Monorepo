# B3c — Payments received and credit notes (backend)

Branch `satyam-books-b3c-be` (from `satyam-feat` at `34a47d3`). Third part of B3 (ADR-B011).

## In plain words

**Payment received** (`RCPT/26-27/00001`): a customer paid you.

- You enter the date, the amount, how it came (bank transfer, UPI, cheque with its number, cash, card, gateway) and which bank or cash account it went into.
- It settles invoices: the ones you pick, or **oldest due first** if you don't pick. The invoices go to Partly paid or Paid.
- **Bank charges** the bank kept go to the Bank charges expense; they are our cost, so the customer still gets the full amount on their invoices.
- **TDS** the customer deducted goes to TDS receivable, and the invoice counts it as paid. (We claim that TDS back against our income tax.)
- Anything extra is an **advance** (Customer advances). Later you **apply** it to new invoices or **refund** it.
- A payment is posted as soon as it is saved. It is corrected by **voiding** it, which puts its invoices back to unpaid.

```
Dr Bank / Cash          amount − bank charges
Dr Bank charges (6600)  bank charges
Dr TDS receivable (1282)  TDS
   Cr Accounts receivable (1200)   per invoice (clears that invoice's open item)
   Cr Customer advances (2130)     the extra (open item of this payment)
```

**Credit note** (`CN/26-27/00001`): you owe the customer money back, for example after a return, a discount given after the sale, or a price correction.

- Usually it is made **against an invoice**. Books copies that invoice's lines, customer, GST treatment and place of supply, so the GST is reversed exactly as it was charged. You can then change quantities or prices.
- It starts as a draft. **Posting** numbers it and puts the credit on that invoice; whatever is left can be applied to other invoices or refunded.
- The credit notes on one invoice can never add up to more than that invoice.
- The accounts it hits depend on the reason:
  - **Sales return:** Dr Sales returns (4100).
  - **Discount, price correction and others:** Dr the item's sales account, or Sales (4000).
- Output GST is debited back in every case.

```
Dr Sales returns (4100) or Sales    taxable value
Dr Output IGST / CGST / SGST / cess
   Cr Accounts receivable (1200)    on the invoice (its open item) and/or as open credit of this note
```

**Write-off**: an invoice that will not be collected. What is left goes to Bad debts (6500), and the invoice shows Paid with the write-off listed on it.

**Undo**: each use of a payment or credit (on an invoice, a refund, a write-off) is listed on the invoice and the document. Each one can be undone by itself, and Books writes a journal for the undo.

Every move is a journal against the open items of the invoice, payment or credit note. The integration test checks after every step that each invoice's receivable open item equals its balance, and that each payment's advance or credit note's open credit equals what is left on it.

## Where the code is

| Path                                           | What                                                                                                                                                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/sales/sales-builder.ts`                   | Shared by invoices and credit notes: customer and item defaults, discounts, place of supply, GST through the B2 engine. Moved out of `invoices.service.ts` (no behaviour change)                                                                 |
| `src/receivables/receivable-rules.ts` (+ spec) | Pure: auto-allocation (oldest due first), allocation checks, journals for payment, credit note, apply, undo, refund, write-off; GST credit note deadline; GSTR-1 table                                                                           |
| `src/receivables/receivables.entities.ts`      | `PaymentReceived`, `CreditNote`, `CreditNoteLine`, `ReceivableApplication`                                                                                                                                                                       |
| `src/receivables/receivables.service.ts`       | Apply, undo, refund, write-off, void; customer credits; invoice balances kept in step                                                                                                                                                            |
| `src/receivables/payments-received.service.ts` | List with tab counts, get, record (posts), apply, refund, void                                                                                                                                                                                   |
| `src/receivables/credit-notes.service.ts`      | List with tab counts, get, create (copies invoice lines), update draft, delete draft, post, apply, refund, void                                                                                                                                  |
| `src/receivables/receivables.controller.ts`    | `/books/payments-received`, `/books/credit-notes`, `/books/receivables`                                                                                                                                                                          |
| `src/invoices/*`                               | Invoice view lists its applications; `POST invoices/:id/write-off`                                                                                                                                                                               |
| `src/ledger/numbering.service.ts`              | Series `payment_received` `RCPT/{fy}/00001` and `credit_note` `CN/{fy}/00001` (seeded on first use)                                                                                                                                              |
| migration `1765785600000-BooksReceivables`     | The four tables with forced row-level security; journal source `credit_note`. Checks: amount + TDS = applied + refunded + unapplied; credit note total = applied + refunded + balance; cheque needs a number; credit note not before its invoice |

## API (under `/books`, header `x-organisation-id`)

| Method and path                                   | Purpose                                                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `GET payments-received?entityId=`                 | `status` tab (posted, void, unapplied), `customerId`, `search` (number, reference, customer), `from`, `to`, pages; `counts` |
| `GET payments-received/:id`                       | Payment with its applications (invoice, refund), deposit account name, journal number                                       |
| `POST payments-received`                          | Records and posts. No `allocations` → oldest due first; `allocations: []` → all as advance; every problem returned together |
| `POST payments-received/:id/apply`                | `{ date?, allocations: [{ invoiceId, amountPaise }] }` — use the advance                                                    |
| `POST payments-received/:id/refund`               | `{ date, amountPaise, accountId, mode, referenceNo?, note? }`                                                               |
| `POST payments-received/:id/void`                 | `{ reason }`; refused while a refund stands                                                                                 |
| `GET credit-notes?entityId=`                      | `status` tab (draft, open, closed, void), `customerId`, `invoiceId`, `search`, dates, pages; `counts`                       |
| `GET credit-notes/:id`                            | With lines, applications, GST warnings (deadline, no invoice for a B2B note)                                                |
| `POST credit-notes`                               | Draft; with `invoiceId` and no lines the invoice's lines are copied; `post: true` to post at once                           |
| `PATCH credit-notes/:id`, `DELETE …/:id`          | Drafts only (send `version` on PATCH)                                                                                       |
| `POST credit-notes/:id/post`                      | Number + journal + credit on the invoice                                                                                    |
| `POST credit-notes/:id/apply`, `/refund`, `/void` | As for payments                                                                                                             |
| `POST invoices/:id/write-off`                     | `{ date, reason }` — the balance to Bad debts                                                                               |
| `GET receivables/credits?entityId=&customerId=`   | A customer's unapplied payments and open credit notes                                                                       |
| `POST receivables/applications/:id/undo`          | `{ date? }` — takes back one application, refund or write-off                                                               |

## Decisions

- **Payments post on save** (Zoho does the same), so there are no payment drafts. Mistakes are voided, and the void journal stays visible.
- **Inline allocations** sit inside the payment's or credit note's own journal. Applying later and undoing each write a small journal of their own. Voiding reverses the document's journal and every later apply/undo journal, so they net to nothing, and the invoices are owed again.
- An invoice must be dated on or before the payment to be paid inline. An advance applied later is dated on or after both.
- Advances sit in **Customer advances** with the payment as the open item. A credit note's spare credit stays in **Accounts receivable** with the note as the open item, which is how Zoho shows "credits" against the customer.
- Credit note default account: Sales returns for returns, otherwise the sales account. This is for the CA to confirm (question 19 below).
- A payment cannot be voided while part of it has been refunded; the refund must be undone first. Otherwise a void could undo money that actually left the bank.

## Questions for the CA (add to the list)

19. Credit notes for discounts or price corrections: should they go to Sales returns (4100) or reduce Sales (4000)? We use Sales returns only for returns.
20. GST on **advances received**: for services, GST is due when the advance is received. Do we need to tax advances (and issue receipt vouchers), or are all advances for goods? Books does not tax advances yet.
21. Credit notes after **30 November** following the year of the invoice cannot reduce GST (CGST s.34). Books only warns. Should it block, or post with tax as a "financial credit note" without GST?
22. Customer TDS: do we need a Form 16A tracker per payment (TDS deducted versus certificates received) now, or at year end?

## Verified (2026-12-10)

- 113 unit tests, 13 of them new: the receivable rules, the migration, and the shared builder through the invoice tests.
- Integration (`test/receivables.int-spec.ts`, real PostgreSQL, non-superuser):
  - migration down/up, with the enum rebuilt without `credit_note`;
  - a payment with TDS and bank charges settling two invoices oldest first, with the exact journal lines;
  - all problems listed together (cheque without number, deposit to a non-bank account, over-allocation, more than available);
  - an advance applied later, both applications undone, a refund, void refused while the refund stands, the refund undone, then the void;
  - void of a paid invoice refused; write-off to bad debts and its undo;
  - a credit note copied from an invoice, partly edited, posted as `CN/26-27/00001` with output IGST debited and the invoice reduced;
  - a credit note above the invoice total refused;
  - a general CGST+SGST credit applied to another invoice, refunded from cash, then voided;
  - organisation isolation;
  - ledger open items equal document balances after every step.
- The whole integration run is 65 tests (the invoice migration test now undoes later phases first). Root lint, typecheck, tests and build pass.
- `docs/accounting/try-payments.ps1` walk-through.

## Next

- B3c screens: Payments received list, record payment (with invoice allocation table), payment detail (apply, refund, void); credit notes list, form (from an invoice), detail; a "Record payment" button and the applications list on the invoice; write-off.
