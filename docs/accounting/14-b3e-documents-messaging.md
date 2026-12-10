# B3e — PDFs, statements, sending, payment reminders, import/export (backend)

Branch `satyam-books-b3e-be` (from `satyam-feat` at `7cb7a4e`). Last part of B3 (ADR-B011). With the B3e screens, B3 (sales) is complete.

## In plain words

Everything that turns the books into **paper, messages and files**:

- **PDFs** of every sales document: tax invoice, credit note, estimate, sales order, delivery challan and payment receipt. The tax invoice has every field CGST Rule 46 asks for (both GSTINs and addresses, place of supply, HSN/SAC, rate, CGST + SGST or IGST, cess, reverse charge, total in words, signatory).
- **Customer statement** for any period: opening balance, every invoice, payment, credit note, refund and write-off with a running balance, closing balance, and how old the unpaid amount is (current, 1–15, 16–30, 31–45, over 45 days). On screen, as a PDF, or as a CSV for Excel.
- **Send by email or WhatsApp**: a message made from a template (each company can change the wording), recorded in a **sending log**.
  - Delivery itself is not connected yet: messages stay **Queued**. See "Sending" below.
- **Payment reminders**: rules such as "3 days before the due date" or "7 days after". Every morning at 08:15 India time Books queues a reminder for each unpaid invoice a rule matches, **once per invoice per rule**. Reminders can be stopped for one invoice (with a reason) and resumed.
- **Export** invoices, payments, credit notes, customers and items to CSV (opens in Excel, ₹ and Indian names intact).
- **Import** customers and items from CSV: **check first** (every row is tested with the same rules as the screens, nothing is saved), then import. If any row has a problem nothing is imported, unless you choose to import only the good rows.

## Libraries (lead decision: only trusted libraries)

| Library            | Use         | Why                                                                                                                                      |
| ------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pdfmake` ^0.3.16  | PDFs        | MIT, widely used, maintained, no browser needed (Playwright/Chrome would add a 300 MB browser to the container), 0 known vulnerabilities |
| `papaparse` ^5.7.1 | Reading CSV | MIT, no dependencies, the standard CSV parser for JavaScript, 0 known vulnerabilities                                                    |
| _(none)_           | Writing CSV | A few lines in `csv.ts` (quoting, Excel BOM, formula guard)                                                                              |
| ~~ExcelJS~~        | rejected    | 8 known vulnerabilities including 2 high in its zip reader (the part that would read uploaded files), no release since 2024              |

So "Excel" means CSV that Excel opens directly. Real `.xlsx` can come later if the CA needs it.

Safety:

- PDFs: pdfmake may not read files or URLs except its own fonts (tested).
- CSV export: a cell starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading `'`, so Excel never runs a formula from a customer's name (CSV injection).
- CSV import: at most 1 MB and 2,000 rows per file; the API takes JSON bodies up to 2 MB for this.

## Sending (email and WhatsApp)

The platform's `notification-service` (platform team) only records jobs for now; it does not send email or WhatsApp. Books therefore keeps its **own outbox** (`books.outbound_messages`) and hands each message to a `MessageSender`.

- Today the sender is `NoProviderSender`: the message is saved with status **queued** and provider `none`. Nothing leaves the system.
- An invoice is marked **sent** only when a message really went (status `sent`), not while queued.
- When the platform's email/WhatsApp delivery is ready, one new `MessageSender` (calling notification-service) replaces it; screens, log and reminders stay as they are. The PDF is attached at that point (`attachPdf`).

Checks before a message is recorded: every address is a valid email (or a phone number with 10–15 digits for WhatsApp), at most 10 recipients, no copies on WhatsApp, and the document must be issued or posted. All problems are listed together.

## Where the code is

| Path                                                        | What                                                                                                                                            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/documents/amount-in-words.ts` (+ spec)                 | "Indian Rupee Fifty Nine Thousand Only" (lakh and crore, paise)                                                                                 |
| `src/documents/pdf.service.ts`                              | pdfmake with Roboto (prints ₹), file and URL access locked                                                                                      |
| `src/documents/pdf-layouts.ts` (+ spec)                     | Pure page layouts: document, receipt, statement                                                                                                 |
| `src/documents/print.service.ts`                            | Loads a document, seller and buyer and makes its PDF                                                                                            |
| `src/documents/statement-rules.ts` (+ spec)                 | Pure: opening balance, running balance, same-day order, ageing                                                                                  |
| `src/documents/statements.service.ts`                       | Statement from posted invoices, payments (with TDS), credit notes, refunds, write-offs; PDF and CSV                                             |
| `src/documents/templates.ts`                                | Template keys, the fields each may use, default wording, filling in                                                                             |
| `src/documents/messaging.service.ts`                        | Templates (save, reset), draft, send, sending log; `MessageSender` and `NoProviderSender`                                                       |
| `src/documents/reminders.service.ts`                        | Reminder rules, daily run (`BOOKS_SCHEDULER_ENABLED`), stop/resume, log per invoice                                                             |
| `src/documents/csv.ts`                                      | `toCsv` (BOM, CRLF, quoting, formula guard) and `readCsv` (papaparse, header names matched loosely, size limits, row errors)                    |
| `src/documents/transfer.service.ts`                         | Exports; customer and item imports (checked with the API's own validation, created with `ContactsService.createIn` / `ItemsService.createIn`)   |
| `src/documents/documents.controller.ts`, `documents.dto.ts` | The endpoints below                                                                                                                             |
| migration `1765958400000-BooksMessaging`                    | `message_templates`, `outbound_messages`, `reminder_rules`, `reminder_log` (forced row-level security); `invoices.reminders_stopped` and reason |
| `test/shims/binary-trie.ts`, Jest config                    | Jest only: pdfmake's font code is ESM; Node 22 loads it natively, Jest needs it compiled and one data loader replaced                           |

## API (under `/books`, header `x-organisation-id`)

| Method and path                                                                                        | Purpose                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET invoices/:id/pdf`, `credit-notes/:id/pdf`, `sales-documents/:id/pdf`, `payments-received/:id/pdf` | The PDF (`inline`, named after the document number). Drafts print with a DRAFT watermark                                                                                                           |
| `GET statements/:customerId?entityId=&from=&to=`                                                       | Statement: `openingPaise`, `rows` (with `balancePaise`), `invoicedPaise`, `receivedPaise`, `closingPaise`, ageing, unused credits                                                                  |
| `GET statements/:customerId/pdf`, `/csv`                                                               | Same, as PDF or CSV                                                                                                                                                                                |
| `GET messages/draft?entityId=&channel=&documentKind=&documentId=`                                      | What the send dialog starts with. `documentKind`: invoice, credit_note, estimate, sales_order, challan, payment_receipt, statement (documentId = customer, with `periodFrom`/`periodTo`), reminder |
| `POST messages`                                                                                        | Send: same fields plus optional `to`, `cc`, `subject`, `body`, `attachPdf`                                                                                                                         |
| `GET messages?entityId=`                                                                               | Sending log; `documentId`, `status`, pages                                                                                                                                                         |
| `GET message-templates?entityId=`                                                                      | All templates (own wording or default, `isDefault`) with the fields each may use                                                                                                                   |
| `PUT message-templates/:key`, `DELETE message-templates/:key?entityId=`                                | Save own wording (unknown `{{fields}}` refused) / back to default                                                                                                                                  |
| `GET`, `POST reminder-rules`; `PATCH`, `DELETE reminder-rules/:id`                                     | Rules: `daysOffset` from −60 to 365 (negative = before the due date), one rule per offset (409 otherwise)                                                                                          |
| `POST reminders/run`                                                                                   | Queue the reminders due now (`asOf` optional)                                                                                                                                                      |
| `GET invoices/:id/reminders`; `POST invoices/:id/reminders/stop` (`reason`), `/resume`                 | Reminder log of one invoice; stop and resume                                                                                                                                                       |
| `GET exports/:kind?entityId=&from=&to=`                                                                | CSV: invoices, payments, credit_notes, customers, items                                                                                                                                            |
| `GET imports/:kind/template`                                                                           | Empty CSV with the right columns and one example (customers, items)                                                                                                                                |
| `POST imports/:kind`                                                                                   | `{ entityId, csv, commit, skipInvalid? }`: report per line; `commit: false` saves nothing                                                                                                          |

Import columns (header names are matched without case, spaces or punctuation; `*` required):

- Customers: Display Name\*, Company Name, GST Treatment\* (registered, composition, unregistered, consumer, overseas, sez, deemed_export; Zoho words such as "Registered Business" work too), GSTIN, PAN, Email, Phone, Place of Supply, Address Line 1, Address Line 2, City, State Code, Pincode, Payment Terms Days, Credit Limit (₹), Is Vendor.
- Items: Name\*, Type\* (goods or service), SKU, Unit, HSN/SAC, Tax Code (GST18, or 18%), Selling Price (₹), Sales Description, Purchase Price (₹).

## Reminders in detail

- A rule matches an invoice when the invoice is posted, has a balance, is not stopped, and `due date + offset` falls in the last 7 days (so a missed morning is caught up).
- The reminder log has one row per invoice and rule (unique), written before the message: two servers running the job cannot send twice.
- A customer without an email address gets outcome **no contact** (shown on the invoice) instead of an error.
- Zoho's defaults are a reminder before and after the due date; Books starts with **no rules**, so nothing is sent until a company adds them.

## Checked

- Unit tests: 168 (41 new: words, layouts and real rendering, statement, templates, CSV).
- Integration tests on PostgreSQL: 80 (8 new in `test/documents.int-spec.ts`: migration down/up, PDFs and other organisations refused, statement figures, sending checks and log, templates, reminders once each with stop/resume, exports, imports with check/commit/skip). `sales-documents.int-spec.ts` now undoes migrations in a loop like the others.
- Repo lint, typecheck, tests and build.
- Built service (`node dist/main.js`, which loads pdfmake the way production does): invoice and statement PDFs looked at page by page, send, reminder run, import.

## Not in B3e (later phases)

- Real email/WhatsApp delivery: waits for the platform notification service (team).
- Payment links on invoices and reminders: payment gateway decision.
- PDF templates the user can design (logo upload, colours): with the screens or later; today the layout is fixed and company details come from Books.
- IRN / QR code on the PDF: B6 (e-invoice).
- Bulk import of invoices or opening balances: B7.

## Changed with the screens (`15-b3e-screens.md`)

- CORS exposes `Content-Disposition`, so the web app can name downloaded files.
- Import problems appear once each, named by their CSV column, and problems inside the address are reported too.

## Walk-through

`docs\accounting\try-documents.ps1` (service running): invoice PDF, receipt PDF, statement (screen, PDF, CSV), email draft and send, reminder run, invoice export, customer import. Files go to `%TEMP%\books-try`.
