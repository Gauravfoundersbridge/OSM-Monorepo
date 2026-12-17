# B6 — GST and compliance outputs (backend)

Branch `satyam-books-b6-be` (from `satyam-feat`). Spec 3 §8.1 (GST screens), §8.2 (TDS and TCS), §10 (tables), §11 (rules), §14 (GSP), build order item 6. Lead decisions (16 Dec):

- **one phase** (backend, then screens on `satyam-books-b6-fe`);
- **files now, GSP later.** No GST Suvidha Provider is chosen yet, so:
  - GSTR-1 is downloaded as the portal's JSON and uploaded on the GST portal by hand;
  - GSTR-2B is the JSON downloaded from the portal and uploaded into Books;
  - e-invoices and e-way bills: the IRP/EWB JSON is downloaded for the government's bulk-upload tools, and the IRN or e-way bill number they return is recorded back in Books.
  - Everything that will call a GSP goes through one `GstAdapter`. A stand-in (`BOOKS_GSP_MODE=mock`, never in production) gives test IRNs and e-way bill numbers for demos and tests. They are clearly marked "TEST" and print "not valid" on the PDF.

Screens: `22-b6-screens.md` (`satyam-books-b6-fe`).

## In plain words

Books already knows the tax on every invoice, credit note, bill and expense (B2–B5). B6 turns that into what the government needs each month, and records what was filed.

| Thing                    | What it is                                                                                                                                                                                                                                                                                                                    | Accounts                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **GSTR-1**               | Monthly (or quarterly, QRMP) return of **sales**. Built from posted invoices and credit notes, table by table (B2B 4A/4B, B2C large 5A, B2C small 7, exports 6A, SEZ 6B, deemed exports 6C, credit notes 9B, nil/exempt 8, HSN 12, documents 13)                                                                              | None                                                                                                                     |
| **Mark GSTR-1 filed**    | Enter the ARN the portal gave. The month's sales documents of that GSTIN are then **locked**: they cannot be posted, edited or voided (a correction is a credit note in an open month)                                                                                                                                        | None                                                                                                                     |
| **GSTR-2B**              | The government's statement of what your **vendors reported** they sold you. Uploaded as JSON; each line is matched to a posted bill                                                                                                                                                                                           | None                                                                                                                     |
| **2B matching**          | Buckets: matched · amount or tax differs · in books, not in 2B (vendor hasn't filed: follow up) · in 2B, not in books (missing bill: create it). Accept or dispute each line                                                                                                                                                  | None                                                                                                                     |
| **ITC register**         | Input tax credit by month: eligible, ineligible (blocked s.17(5)), claimable now (strict: only 2B-matched), reversed, reclaimed, with reasons                                                                                                                                                                                 | Reversal: Dr Ineligible input GST, Cr Input GST (head); reclaim the other way                                            |
| **Reverse charge (RCM)** | Purchases where **you** pay the GST (freight by GTA, legal, foreign ad platforms, unregistered vendors where it applies). Books numbers a **self-invoice** for each                                                                                                                                                           | Already at the bill: Dr Input GST - RCM, Cr GST payable - RCM                                                            |
| **GSTR-3B**              | Monthly summary and tax payment: tax on sales, RCM, ITC (4A), reversals (4B), net tax by head, and how ITC is used (IGST first, CGST never for SGST). Interest and late fee entered by the CA                                                                                                                                 | On filing: Dr output GST (liability), Cr input GST (credit used), Cr bank (cash paid); interest and late fee to expenses |
| **E-invoice (IRN)**      | For B2B, SEZ, export and deemed-export invoices and their credit notes once the GSTIN is above the threshold (`einvoice_from`). IRN, ack number and signed QR stored and printed; cancel within 24 hours only                                                                                                                 | None                                                                                                                     |
| **E-way bill**           | For goods above ₹50,000 being moved: invoices and delivery challans. Part A from the document, Part B transporter or vehicle; validity 1 day per 200 km; update vehicle, extend, cancel                                                                                                                                       | None                                                                                                                     |
| **Filing calendar**      | Due dates per GSTIN and per return (GSTR-1 11th / 13th, GSTR-3B 20th / 22nd–24th, TDS 7th, 26Q quarterly), with status, ARN and days late. Months before the company's Books start date are left out; the GSTR-3B late fee is an estimate up to its cap (₹10,000 above ₹5 crore turnover, else ₹5,000; ₹500 for a nil return) | None                                                                                                                     |
| **TDS challans**         | Tax deducted is paid to the government by challan (BSR code, date, serial). Deductions are allocated to the challan                                                                                                                                                                                                           | Dr TDS payable (+ interest), Cr bank                                                                                     |
| **Form 26Q data**        | Quarterly TDS return data (deductees, challans) as files for the return utility                                                                                                                                                                                                                                               | None                                                                                                                     |
| **26AS reconciliation**  | Upload the 26AS / AIS extract: TDS customers deducted from you, matched to TDS receivable entries in Books                                                                                                                                                                                                                    | None                                                                                                                     |
| **TCS register**         | TCS collected (206C(1H)) and TCS receivable (marketplace GST TCS, 206C) by month, from the ledger                                                                                                                                                                                                                             | None                                                                                                                     |

## How it decides (rules Books follows)

- **GSTR-1** covers numbered invoices and credit notes of one GSTIN dated in the period (a quarter under QRMP, keyed by its last month). Drafts are not in it; void documents only count as cancelled in table 13.
  - B2B, SEZ (`SEWP`/`SEWOP`) and deemed exports (`DE`) are the JSON's `b2b`; B2C invoices above the table 5A limit (₹1 lakh from Aug 2024) are `b2cl`; other B2C sales are summed by type, state and rate in `b2cs`, **net of their credit notes**.
  - Credit notes to registered buyers are `cdnr`; to unregistered buyers of a 5A invoice or exports, `cdnur`.
  - Nil, exempt and non-GST lines go to table 8 (`nil`) by inter/intra and B2B/B2C. The HSN summary (12) is split into B2B and B2C tabs, as the portal asks since 2025.
  - **Checked before preparing:** missing GSTIN, invalid place of supply, HSN digits.
  - **Compared with the ledger:** output GST posted by anything other than invoices and credit notes (a manual journal) is flagged.
- **Filing GSTR-1** needs the ARN and a date after the period. It is refused if anything changed since it was prepared, so the lock covers exactly what was uploaded. After filing, sales documents of that GSTIN and period cannot be posted or voided.
- **GSTR-2B matching** uses the same vendor GSTIN plus the invoice number written any way (`PRB/0118` = `PRB-118`), plus the date and amounts. Amounts within ₹1 per head are equal. If no number matches, a bill with the same date and amounts matches, with the number difference shown.
  - Each bill matches once across all periods.
  - Re-importing a period keeps the accept and dispute decisions.
  - Once that period's GSTR-3B is filed, its 2B can't be changed.
- **ITC in GSTR-3B (strict, the default):**
  - A bill's ITC is claimed in the month its 2B line is matched, or accepted at the lower of 2B and books per head.
  - Disputed lines and lines the portal marks "ITC not available" are not claimed.
  - Bills of the month not yet in 2B are listed as "held back".
  - Expenses with GST are claimed by their date (one-off receipts are not matched against 2B).
  - Vendor credit notes reduce ITC in their month.
  - With strict off, every bill of the month is claimed.
- **GSTR-3B opening credit** is the last filed 3B's closing credit. For the first return in Books, the CA enters the credit ledger balance from the portal.
- **Set-off journal on filing GSTR-3B**, one journal (source `gst`):
  - output tax of the month is cleared;
  - reverse-charge credit claimed moves from _Input GST - RCM_ to the input heads;
  - the credit used is taken out of the input heads;
  - the reverse-charge tax is paid;
  - interest goes to _Interest expense_ and the late fee to _Other expenses_;
  - the cash comes from the bank chosen.

  The ITC held back stays in the input accounts until its month.

- **E-invoice:**
  - **Who needs one:** B2B, SEZ, export and deemed-export invoices and their credit notes, from the GSTIN's `einvoice_from` date.
  - **Before sending:** invoice Mark as sent and Send are refused for an invoice that needs an IRN and has none. Reminders are not checked.
  - **Checks before generating:** buyer GSTIN, PIN codes (6 digits, and the PIN belongs to the state), addresses, HSN format and digits, SAC for services, zero lines. A document that would fail is not sent; the attempt is kept as **failed** with what to fix.
  - **Cancelling:** an IRN can be cancelled for 24 hours, and not while an e-way bill is active. Voiding a document with a live IRN or e-way bill is refused.
  - **The PDF** prints the IRN, acknowledgement and signed QR. A TEST IRN prints "TEST IRN — NOT VALID, DO NOT SEND" in red.
- **E-way bill:**
  - **Which documents:** posted invoices and issued delivery challans with goods above ₹50,000.
  - **Validity:** one day per 200 km (20 km over-dimensional), to midnight IST of the last day. It starts when the first vehicle (Part B) is given; an e-way bill with only a transporter has no validity yet.
  - **Extend:** in the 8 hours around expiry.
  - **Cancel:** within 24 hours.
- **TDS challan:** one section, deductions of one quarter, not more than the challan's tax. The quarter is the deductions' (March TDS paid in April is Q4). With a bank account it posts Dr TDS payable (+ interest, fee) and Cr bank. Voiding it frees the deductions and reverses the journal.
- **26Q data:** two CSV files (challans, deductee rows) with the RPU's section codes (`94C`, `4JB`…). Problems are listed first: TAN missing, TDS not allocated to a challan, PAN missing, more allocated than deposited.
- **26AS:** the TDS part saved as CSV. Each row is matched per deductor and quarter to the TDS customers deducted on payments received (by a TAN linked before, else by name without Pvt/Ltd). Linking a TAN to a customer once matches all its rows.

## Where the code is

| Path                                                                       | What                                                                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `src/gst/gstr1-rules.ts` (+ spec)                                          | Pure: GSTR-1 tables, validations, portal JSON                                                                 |
| `src/gst/gstr2b-rules.ts` (+ spec)                                         | Pure: reading the 2B JSON, number normalising, matching                                                       |
| `src/gst/gstr3b-rules.ts` (+ spec)                                         | Pure: 3B workings, ITC netting, set-off order (s.49, rule 88A), period ranges                                 |
| `src/gst/einvoice-rules.ts` (+ spec)                                       | Pure: IRP 1.1 JSON, e-way bill JSON, checks with guidance, IRN hash, validity, cancel and extend windows      |
| `src/gst/filing-calendar.ts` (+ spec)                                      | Pure: due dates (GSTR-1, 3B monthly/QRMP, TDS, 26Q), days late, late fee estimate                             |
| `src/tax/tds-return-rules.ts` (+ spec)                                     | Pure: 26Q CSVs, 26AS CSV reading and matching                                                                 |
| `src/gst/gst-adapter.ts`                                                   | The GSP door: `none` refuses with what to do, `mock` gives TEST numbers (refused in production)               |
| `src/gst/gst-support.service.ts`                                           | Shared: sales documents as GSTR-1 reads them, the filed-period lock, IRN / e-way bill checks on void and send |
| `src/gst/gst-returns.service.ts`                                           | GSTR-1, GSTR-3B, filing (lock, set-off journal), filing calendar                                              |
| `src/gst/gstr2b.service.ts`                                                | 2B import and matching, accept/dispute/link, ITC register and adjustments, RCM register and self-invoices     |
| `src/gst/einvoice.service.ts`                                              | E-invoices and e-way bills: lists, JSON, generate, record, cancel, Part B, extend                             |
| `src/tax/tds-returns.service.ts`                                           | TDS challans and allocation, 26Q data, 26AS import and matching, TCS register                                 |
| `src/gst/gst-compliance.controller.ts`, `…dto.ts`, `…entities.ts`          | Endpoints, request shapes, tables                                                                             |
| migration `1766217600000-BooksGstCompliance`                               | 11 tables with forced row-level security; 3 columns on `gst_registrations`; journal sources `gst`, `tds`      |
| `src/invoices`, `src/receivables/credit-notes.service.ts`, `src/documents` | Hooks: lock after GSTR-1, IRN / e-way bill before void, IRN before send, IRN and QR on the PDF                |
| `src/config/config.ts`, `.env.example`                                     | `BOOKS_GSP_MODE` (`none` default; `mock` refused when `NODE_ENV=production`)                                  |

## API (under `/books`, header `x-organisation-id`; `x-user-id` is recorded as the actor)

| Method and path                                                                 | Purpose                                                                            |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET gst/returns?entityId=&gstRegistrationId=&returnType=`; `GET …/:id`         | Returns with due dates; one with its GSTR-1 sections                               |
| `POST gst/returns/gstr1` `{ gstRegistrationId, period }`                        | Prepare (again, until filed)                                                       |
| `GET gst/returns/:id/json`                                                      | GSTR-1 JSON file for the offline tool / portal                                     |
| `POST gst/returns/gstr3b` `{ …, openingCredit?, interest?, lateFee? }`          | Prepare the workings                                                               |
| `POST gst/returns/:id/file` `{ arn, filedOn, paidFromAccountId? }`              | Mark filed: GSTR-1 locks the period; GSTR-3B posts the set-off                     |
| `GET gst/calendar?entityId=&date=`                                              | Returns and TDS dues of the year with status, ARN, days late                       |
| `POST gst/gstr2b/import`; `GET gst/gstr2b?gstRegistrationId=&period=`           | Upload the 2B JSON; buckets, not-in-2B bills and vendor follow-up texts            |
| `POST gst/gstr2b/entries/:id/action` `{ action, note? }`; `…/link` `{ billId }` | Accept, dispute (needs a note), back to pending; link to a bill by hand            |
| `GET gst/itc?…`; `POST gst/itc`; `POST gst/itc/:id/void`                        | ITC register; reversal or reclaim (journal); void it                               |
| `GET gst/rcm?…`; `POST gst/rcm/self-invoices`                                   | Reverse-charge purchases; number their self-invoices                               |
| `GET gst/einvoices/status`; `GET gst/einvoices?entityId=&from=&to=`             | GSP mode; documents needing an IRN with status                                     |
| `GET gst/einvoices/json?documentKind=&documentId=`                              | IRP JSON and what would fail                                                       |
| `POST gst/einvoices/generate`, `/bulk`, `/record`; `POST …/:id/cancel`          | Generate one or many, record from the portal, cancel `{ reasonCode 1–4, remarks }` |
| `GET gst/eway-bills/candidates?…`; `GET gst/eway-bills?entityId=`               | Documents needing an e-way bill; e-way bills                                       |
| `POST gst/eway-bills/json`, `gst/eway-bills`, `…/record`                        | JSON for the bulk tool; generate; record from the portal                           |
| `POST gst/eway-bills/:id/part-b`, `/extend`, `/cancel`                          | Vehicle or transporter; extend near expiry; cancel within 24 hours                 |
| `GET tds/payable?entityId=&fy=&quarter=&unallocated=`                           | Deductions with TDS and the challan that paid each                                 |
| `GET`, `POST tds/challans`; `POST …/:id/allocate`, `/void`                      | Challans; pay deductions; void                                                     |
| `GET tds/form26q?entityId=&fy=&quarter=`                                        | 26Q data: two CSV files, totals, problems                                          |
| `POST tds/form26as/import`; `GET tds/form26as?…`; `POST …/:id/link`             | 26AS rows matched to TDS receivable; link a TAN to a customer                      |
| `GET tds/tcs?entityId=&from=&to=`                                               | TCS collected and receivable from the ledger                                       |

## Checked

- **Unit tests:** 253 in all; 44 new (GSTR-1 10, 2B 6, 3B 7, e-invoice and e-way bill 9, calendar 4, 26Q and 26AS 4, migration 2, all pure).
- **Integration tests on PostgreSQL:** 115 in all; 9 new in `test/gst.int-spec.ts`:
  - migration down and up;
  - scenario 3: IRN required before sending; TEST IRN; a document without a PIN kept as failed with guidance; void refused with a live IRN; cancel; an IRN recorded by hand;
  - scenario 4: e-way bill for an 840 km inter-state invoice (5 days); Part B on the way; extend refused early; IRN cancel refused while the e-way bill is live; a job-work challan, transporter first, then the vehicle; cancel;
  - scenario 9: foreign advertising under reverse charge; self-invoice `SI/26-27/00001`, numbered once;
  - scenario 10: 2B with one matched, one with lower tax, one not in books; one bill not in 2B with a follow-up email; dispute needs a note; re-import keeps decisions; an ITC reversal (rule 37);
  - scenario 11 and GSTR-1: the tables, the void invoice in table 13, the JSON file; filing refused after a change, refused before the period ends; the month locked after filing, December open;
  - GSTR-3B: outward tax, RCM in cash, ITC only from 2B (₹450 + ₹450 held back), the reversal; filing posts a set-off that clears output IGST and the RCM accounts; December starts from November's closing credit; 2B decisions final after filing;
  - TDS: 194C deducted on a bill, a challan of the wrong section refused, the right one paid from the bank, a duplicate challan refused, 26Q data without problems; 26AS matched by name, another deductor linked to a customer;
  - calendar and isolation between organisations.
- B5's migration test now undoes migrations until its tables are gone (B6 is the last migration now).
- **Repo checks:** lint, typecheck and build.
- **Fixed on the way:** IRP error codes are longer than 16 characters (`einv.buyer_pincode`): the column is 32.

## Not in B6

- **Amendments** (GSTR-1 tables 9A, 9C, 10): Books locks filed months, so corrections are new credit notes; amendments to filed invoices come later if the CA needs them.
- **E-invoice auto-populated data compared with GSTR-1:** needs the GSP.
- **Marketplace GST TCS matched to GSTR-8:** comes with Recon (B7). 194-O and Amazon settlements: B7.
- **Consolidated e-way bills** for a trip and **WMS transfers** generating challans and e-way bills: B7 (warehouse events).
- **Rule 42/43 apportionment** of ITC for exempt supplies: Phase 2 per the spec (inputs captured).
- **Import IGST (bill of entry), GSTR-9 data:** later, on the CA's answer.
- **Late fee caps by turnover and interest:** Books shows an estimate (₹50 a day); the CA enters the actual amounts on the GSTR-3B.
- **The JSON schemas** (GSTR-1 offline tool, IRP 1.1, EWB bulk, 26Q RPU codes) follow the published formats as of Dec 2026. Upload one real file in each government tool before the first live filing.

## Questions for the CA (to send with the Points to Align)

30. GSTR-3B: claim ITC only for bills matched in 2B (strict, the default), or for all eligible bills of the month?
31. QRMP: does the client file monthly or quarterly? Do they use IFF in the first two months?
32. E-invoice: from which date is the client above the threshold (₹5 crore)? Which GSP will they use?
33. 26Q: which return utility file format do they use today (the NSDL RPU, or their CA's software)?
