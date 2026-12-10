# B3b screens — Invoices

Branch `satyam-books-b3b-fe` (from `satyam-feat` at `caf3370`). Screens for the B3b backend (`08-b3b-invoices.md`).

## Where the code lives

All under `app/frontend/platform-web/src/accounting/invoices/`:

| Path                                | What                                                                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invoiceTypes.ts`, `invoicesApi.ts` | Shapes and typed calls for `/books/invoices`                                                                                                                                  |
| `invoiceForm.ts`                    | Form state, item → line defaults, due date from terms, treatment from the customer, discount spread, form → API input with all problems, the GST preview lines; status labels |
| `pages/InvoicesPage.tsx`            | List with tabs and counts                                                                                                                                                     |
| `pages/InvoiceFormPage.tsx`         | New invoice / edit draft, with live GST                                                                                                                                       |
| `pages/InvoiceDetailPage.tsx`       | One invoice with its actions                                                                                                                                                  |

Also: Sales → **Invoices** in the menu; the customer page lists the customer's invoices with "+ New invoice".

## Screens

| Route                                   | Screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/accounting/invoices`                  | Tabs All, Draft, Unpaid, Overdue, Partially paid, Paid, Void with counts; search (number, reference, customer); date range; columns date, number, reference, customer, status, due date (red when overdue), amount, balance due                                                                                                                                                                                                                                                                                                               |
| `/accounting/invoices/new`, `/:id/edit` | Customer (with GSTIN), invoice date, terms (from the customer) and due date (follows date and terms until typed), reference/PO, our GSTIN (when more than one), place of supply (automatic or chosen); a line per item (item fills description, HSN/SAC, unit, rate, tax, account), quantity, rate, discount, GST rate; overall discount; notes and terms; **live totals**: taxable, CGST+SGST or IGST, cess, round-off, total, GST warnings, e-invoice note. Save as Draft or Save and Post. Without a GSTIN the page asks to add one first. |
| `/accounting/invoices/:id`              | Number (or "Draft invoice"), status and Sent badges, customer link, dates; bill to / ship to, tax treatment, customer GSTIN, place of supply, GSTR-1 table, reference, terms, journal link, e-invoice note; lines with discount, taxable, GST and amount; totals with balance due. Actions: draft → Edit, Post, Delete; posted → Mark as sent, Void (with reason), Clone. When posting goes over the credit limit, **Post anyway** appears.                                                                                                   |

Live GST: the form computes the taxable value of each line after line and overall discounts (same rule as the service) and asks `POST /books/gst/compute` a moment after typing stops. The service recomputes everything again on save and on posting, so the stored figures always come from the backend.

## Verified (2026-12-10)

- Tests: `invoiceForm.test.ts` (item defaults, input in paise, preview after both discounts, all problems with line numbers, due date / treatment / spread rules), `InvoicePages.test.tsx` (customer and item fill the form, live GST called with the right treatment, place of supply and taxable values, total shown, draft saved without posting; problems shown before saving; credit-limit refusal → Post anyway). Web total 55 tests.
- Root `lint`, `typecheck`, `test`, `build` pass.
- Browser run against a real `accounting-service` and fresh database: invoice page asks for a GSTIN first → customer and item fill a two-line Delhi invoice; live IGST and round-off; draft saved and shown with the draft notice → edited (quantity 120, ₹500 overall discount) → Post refused over the ₹50,000 credit limit → Post anyway → `INV/26-27/00001` (₹70,070, IGST), Mark as sent, journal `JV/26-27/000001` opened from the link → Clone opened as a draft, customer changed to Walk-in (CGST+SGST), Save and Post → `INV/26-27/00002` → voided with a reason → another draft → list tabs show All 3, Draft 1, Unpaid 1, Void 1 → Nykaa's customer page lists its invoice. No console or server errors except the expected credit-limit 422.

## Next

- B3c: payments received (allocated to invoices, oldest first; advances, bank charges, TDS deducted by the customer) and credit notes (returns and discounts; applied to invoices or refunded).
