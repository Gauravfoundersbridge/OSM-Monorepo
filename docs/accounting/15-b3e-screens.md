# B3e screens — PDFs, statements, sending, reminders, import/export

Branch `satyam-books-b3e-fe` (from `satyam-feat` at `1ddd66d`). Screens for the B3e backend (`14-b3e-documents-messaging.md`). With these, **B3 (sales) is complete**.

## Where the code lives

Under `app/frontend/platform-web/src/accounting/documents/`:

| Path                                                                                                    | What                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `documentTypes.ts`, `documentsApi.ts`                                                                   | Shapes and typed calls. PDFs and CSVs are fetched as files with the platform headers (a plain link cannot send `x-organisation-id`); errors inside a file response are read back as JSON |
| `documentLabels.ts` (+ test)                                                                            | Labels and colours; reminder rule names (same wording as the service); recipients from "a, b; c"; file name from the response; statement periods; "1 row / 3 rows"                       |
| `fileActions.ts`                                                                                        | Open a PDF in a new tab (opened before the download so pop-up blockers allow it; saved instead if blocked), save a file, read a chosen CSV                                               |
| `components/DocumentButtons.tsx`                                                                        | **PDF / Print**, **Download**, **Send** for a document's header                                                                                                                          |
| `components/SendModal.tsx`                                                                              | Send by Email or WhatsApp, starting from the filled-in template                                                                                                                          |
| `components/SentMessages.tsx`, `MessageModal.tsx`                                                       | A document's sending log; one message as recorded                                                                                                                                        |
| `components/RemindersCard.tsx`                                                                          | An invoice's reminders, with Stop (reason required) and Resume                                                                                                                           |
| `components/StatementCard.tsx`                                                                          | A customer's statement of account                                                                                                                                                        |
| `pages/SendingLogPage.tsx`, `ReminderRulesPage.tsx`, `MessageTemplatesPage.tsx`, `ImportExportPage.tsx` | The four new pages                                                                                                                                                                       |
| `pages/DocumentPages.test.tsx`                                                                          | Send (template, every address, refusals, WhatsApp), statement, reminder rules and run, stop reminders, templates, import check and import, file size limit                               |

Menu: a new group **Documents and messages**: Sending Log, Payment Reminders, Message Templates, Import and Export.

## Screens

| Where                                                         | What                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invoice, credit note, estimate, sales order, challan, payment | Header buttons **PDF / Print** (opens the PDF; print from the browser's viewer), **Download** (saved under the document number, e.g. `INV-26-27-00001.pdf`) and **Send** (posted or issued documents only). Drafts print with a DRAFT watermark. A **Sent messages** card lists what was sent.                                            |
| Send dialog                                                   | Email or WhatsApp tab. To (the customer's email or phone filled in), Cc and Subject (email only), the message from the template, "Attach the PDF". A line explains that messages stay **Queued** until delivery is connected. Every problem the service finds is listed.                                                                  |
| Invoice (posted, with a balance)                              | **Payment reminders** card: each reminder (date, rule, result; "No email address" says to add one) and **Stop reminders** (asks for a reason) / **Resume reminders**.                                                                                                                                                                     |
| Customer                                                      | **Statement of account**: period (this month, last month, this or last financial year, or any dates), summary (opening, invoiced, received and credited, balance due, unused credits), ageing (Current to Over 45 days), every movement with a running balance and links. **PDF / Print**, **Download CSV**, **Send statement**.          |
| `/accounting/sending-log`                                     | Every message, newest first, with tabs All / Queued / Sent / Failed, a link to each document, and the message itself.                                                                                                                                                                                                                     |
| `/accounting/settings/reminders`                              | Rules: before, on or after the due date, days, optional name; turn on/off, delete. **Send due reminders now** shows how many were queued and how many customers have no email. Nothing is sent until a rule exists.                                                                                                                       |
| `/accounting/settings/templates`                              | One template per document type: subject and message, the `{{fields}}` it may use, Save, **Reset to default**. Unknown fields are refused by name.                                                                                                                                                                                         |
| `/accounting/import-export`                                   | **Export**: invoices, payments received, credit notes (with dates), customers, items → CSV. **Import** customers or items: download the template, choose a CSV (1 MB at most), **Check file** (nothing saved; every problem by line, named by its column), then **Import N rows**, or **Import the N good rows** when some have problems. |

## Two fixes to the B3e backend found by these screens

- The browser hid the file name from the web app (CORS): downloads were all called `document.pdf`. The service now exposes `Content-Disposition` (`main.ts`).
- Import problems: a bad GST treatment was reported twice, field names were the code's (`gstTreatment`, `email`), and problems inside the address (e.g. a too-long pincode) were not reported at all. Each problem now appears once, named by its CSV column, nested ones included (integration test extended).

## Checked

- Web: 92 tests (14 new), type check, lint. Backend: 168 unit and 80 integration tests. Repo lint, typecheck, tests and build.
- Browser run (Chrome) against the built service: invoice PDF in a new tab and downloaded under its number; send by email and the sending log; stop and resume reminders; add a rule, refuse a duplicate, send due reminders; edit a template and refuse an unknown field; customer statement, CSV download and send; sending log and message view; import check and good-rows import; export and template downloads. The only console errors were the favicon 404 and the 409 and 422 the run caused on purpose.

## Try it

```powershell
npm run start:dev -w accounting-service
npm run dev -w platform-web
```

Open http://localhost:3000/accounting → an invoice (PDF / Print, Send), a customer (Statement of account), and the **Documents and messages** group in the menu. Add an email to the customer first, or the send dialog asks for one.
