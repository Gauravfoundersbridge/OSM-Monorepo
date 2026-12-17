# B6 screens — GST filing and TDS returns

Branch `satyam-books-b6-fe` (from `satyam-books-b6-be`). Screens for the B6 backend (`21-b6-gst-compliance.md`). With these, **B6 works end to end with files**. Talking to the government directly waits for a GSP (ADR-B018).

## Where the code lives

Under `app/frontend/platform-web/src/accounting/gst/`:

| Path                        | What                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `gstTypes.ts`, `gstApi.ts`  | Shapes and one typed call per B6 endpoint (returns, 2B, ITC, RCM, e-invoices, e-way bills, calendar, TDS challans, 26Q, 26AS, TCS)  |
| `gstForm.ts` (+ test)       | Labels and status tones, period and quarter helpers, GSTR-3B sums, e-way bill validity text, the 24-hour cancel window, form checks |
| `useGstinPeriod.ts`         | The GSTIN and month chosen at the top of every GST page (kept while moving between pages); saving and reading files                 |
| `components/GstinPeriodBar` | GSTIN and month pickers                                                                                                             |
| `components/FileModal`      | Upload a portal file (2B JSON, 26AS CSV) with a preview of what will be read                                                        |
| `components/ReasonModal`    | Reason for a change (accept a 2B difference, void an ITC adjustment)                                                                |
| `components/CancelModal`    | Cancel an IRN or an e-way bill: reason code and remark, only inside 24 hours                                                        |
| `components/EInvoiceStatus` | The e-invoice line on an invoice page: status, IRN and Ack, Generate / Record / Cancel                                              |
| `pages/*`                   | 12 pages (below)                                                                                                                    |
| `pages/GstPages.test.tsx`   | Calendar, GSTR-1 empty and with problems, GSTR-3B sums, 2B actions, e-invoice failure guidance                                      |

Also changed: menu group **GST Filing** (Filing Calendar, GSTR-1, GSTR-3B, GSTR-2B Matching, ITC Register, Reverse Charge, E-Invoices, E-Way Bills) and four entries under **GST & TDS** (TDS Challans, Form 26Q, Form 26AS, TCS Register); GST registration form gets a **Returns** section (strict ITC, portal user name); the invoice page shows the e-invoice line.

Two backend changes came with the screens (on `satyam-books-b6-be`, unit test updated):

- The filing calendar leaves out months before the company's **Books start date** (they were filed outside Books, so they are not "late").
- The GSTR-3B late-fee estimate stops at the legal cap: ₹10,000 (above ₹5 crore turnover) or ₹5,000, and ₹500 for a nil return. Below ₹1.5 crore the cap is ₹2,000, which Books cannot know; the CA enters the real amount when filing.

## Screens

| Where            | What                                                                                                                                                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filing Calendar  | Tiles: next due, open, late, filed this year. Every GSTR-1, GSTR-3B, TDS payment and 26Q for the year with due date, status (Due, Prepared, Filed, late by N days), ARN or paid-on date, late-fee estimate; Open goes to it                    |
| GSTR-1           | Prepare for the month; sections (B2B, B2CL, B2CS, exports, credit notes, nil, HSN, documents issued) with counts and tax; problems to fix with a link to each document; Download JSON; Mark as filed (ARN, date) which locks the month's sales |
| GSTR-3B          | Tables 3.1, 4 and 5 worked out from Books; tax payable per head, credit used (IGST first) and cash to pay; interest and late fee; Mark as filed posts the set-off (one journal)                                                                |
| GSTR-2B Matching | Upload the month's 2B JSON; each line matched, different, missing in Books or missing in 2B; Create bill, Link to a bill, Accept, Dispute (with a reason), Undo                                                                                |
| ITC Register     | Credit for the month per head: claimed, waiting for 2B, reversed; manual adjustments (rule 42/43, reversals) with void                                                                                                                         |
| Reverse Charge   | Bills and expenses under reverse charge; tax to pay in cash, credit to take; Number self-invoices                                                                                                                                              |
| E-Invoices       | Tabs All, IRN pending, Failed, Generated, Cancelled; per document: Generate IRN, Download JSON for the IRP bulk tool, Record IRN by hand, Cancel inside 24 hours. A failure says what to fix                                                   |
| E-Way Bills      | Invoices and challans of ₹50,000 or more; Generate (Part A + vehicle), Update vehicle, Extend (in the 8-hour window), Cancel, validity left                                                                                                    |
| TDS Challans     | Challans paid (section, quarter, BSR, serial, date, amount) and the deductions they cover; posts Dr TDS payable / Cr bank                                                                                                                      |
| Form 26Q         | Quarter summary, problems (missing PAN, unpaid deductions), the two CSV files for the RPU                                                                                                                                                      |
| Form 26AS        | Upload the 26AS / AIS CSV; each deductor's TDS matched to customer payments, or not                                                                                                                                                            |
| TCS Register     | TCS collected per month                                                                                                                                                                                                                        |

While `BOOKS_GSP_MODE=mock`, every page shows a yellow **TEST mode** notice and every made-up IRN or e-way bill carries a red **TEST** badge; the invoice PDF prints "TEST IRN — NOT VALID, DO NOT SEND".

## Checked

- Web: 146 tests (12 new: 6 helpers, 6 pages), `tsc`, lint. Repo lint, typecheck, tests and build; backend 253 unit and the 9 B6 integration tests after the calendar change.
- Browser run (Chrome) against the built service with the integration-test data (mock mode): every B6 page at 1440 px.
- Found by the browser run and fixed: dates and 2B differences wrapping onto two lines; e-invoice and e-way bill tables scrolling sideways (their buttons now stack); the calendar listing months before the Books start date as late; an uncapped late fee (July showed far above ₹5,000).

## Try it — a testing guide

**What these screens are for, in real life.** Every month a GST-registered company tells the government (1) what it sold — **GSTR-1**, due the 11th — and (2) how much tax it owes after taking credit for tax it paid on purchases — **GSTR-3B**, due the 20th, with the payment. The credit can be taken only for purchases the vendor has also reported; the government shows those in **GSTR-2B**. Big B2B invoices need an **IRN** (e-invoice) from the government, and moving goods over ₹50,000 needs an **e-way bill**. For TDS, tax cut from vendor payments is paid by **challan** and reported each quarter in **26Q**; tax customers cut from _our_ payments shows in **26AS**.

### 1. Start in TEST mode

In `app/backend/accounting-service/.env` set `BOOKS_GSP_MODE=mock` (never on a real server — the service refuses it in production). Then:

```powershell
npm run start:dev -w accounting-service
npm run dev -w platform-web
```

Open http://localhost:3000/accounting.

### 2. Set up the GST registration

**GST & TDS → GST Registrations** → edit your GSTIN. Under **Returns**, keep **Claim ITC in GSTR-3B only for bills the vendor reported** ticked (the safe default) and type the GST portal user name. For e-invoices, set **E-invoicing from** (under Invoicing) to a date before your test invoices.

### 3. GSTR-1 (what you sold)

1. Make two or three invoices for the month: one to a registered customer (with GSTIN), one to a consumer.
2. **GST Filing → GSTR-1**, choose the GSTIN and month, **Prepare GSTR-1**.
3. You should see the B2B invoice under B2B, the consumer one under B2CS, the HSN summary and document numbers. If a customer has no state or an item no HSN, it is listed under **Problems** with a link — fix it and click **Prepare again**.
4. **Download JSON**. (In real life the CA uploads it in the government's offline tool; you can skip this.)
5. **Mark as filed**: any ARN (e.g. `AA271126000001X`) and a date on or after the month end.
6. Test the lock: open one of those invoices and try to edit it — Books refuses because the month is filed. Changing an invoice after preparing (before filing) makes **Mark as filed** ask you to prepare again.

### 4. E-invoice and e-way bill

1. **GST Filing → E-Invoices**, set **From** to the month. The B2B invoice shows **IRN pending**.
2. **Generate IRN**: in TEST mode you get a made-up IRN with a red TEST badge. The invoice page and its PDF now show IRN, Ack and the QR.
3. Try a customer without a PIN code: it shows **Failed** with what to fix.
4. **E-Way Bills**: an invoice of ₹50,000 or more shows **Needed** → **Generate**, enter vehicle number and distance (e.g. 840 km → 5 days validity). Try **Update vehicle** and **Cancel**.
5. Try voiding the invoice while its e-way bill is live — refused until the e-way bill is cancelled.

### 5. GSTR-2B matching and ITC (credit on purchases)

1. Enter one or two bills from a registered vendor in the month.
2. **GSTR-2B Matching** → **Upload GSTR-2B JSON** with a JSON like the one below (put your GSTIN, the vendor's GSTIN and the bill number you used):

   ```json
   {
     "data": {
       "gstin": "YOUR_GSTIN",
       "rtnprd": "112026",
       "docdata": {
         "b2b": [
           {
             "ctin": "VENDOR_GSTIN",
             "trdnm": "Vendor name",
             "inv": [
               {
                 "inum": "BILL-NO",
                 "dt": "05-11-2026",
                 "val": 10900,
                 "pos": "27",
                 "rev": "N",
                 "itcavl": "Y",
                 "typ": "R",
                 "txval": 10000,
                 "igst": 0,
                 "cgst": 450,
                 "sgst": 450,
                 "cess": 0
               }
             ]
           }
         ]
       }
     }
   }
   ```

3. Matching bills turn **Matched**; change an amount in the file to see **Different** and **Accept** it with a reason; a line with no bill is **Missing in Books**.
4. **ITC Register** shows the credit claimed (only matched or accepted bills, because strict ITC is on).

### 6. GSTR-3B (tax to pay)

1. **GSTR-3B**, same GSTIN and month, **Prepare GSTR-3B**: sales tax from GSTR-1, credit from the ITC register, and how the credit is used (IGST credit first, as the law says) and what is left to pay in cash.
2. **Mark as filed** with an ARN, the date and the bank account the cash went from: Books posts the set-off as one journal entry (the page links to it; source GST).

### 7. TDS

1. Make a vendor payment with TDS (e.g. a contractor, section 194C).
2. **GST & TDS → TDS Challans** → **Record challan** for that section and quarter; the deduction is now paid.
3. **Form 26Q** for the quarter: no problems, **Download** the two CSV files.
4. Record a customer payment where the customer cut TDS, then **Form 26AS** → **Upload 26AS / AIS (CSV)** with a file like:

   ```
   Name of Deductor,TAN of Deductor,Section,Transaction Date,Status of Booking,Amount Paid / Credited,Tax Deducted,TDS Deposited
   CUSTOMER NAME,ABCD12345E,194Q,10-Dec-2026,F,"51,200.00",1200.00,1200.00
   ```

   The line matches the payment; if the name differs, **Link customer** joins that deductor to the customer.

### 8. Filing Calendar

**GST Filing → Filing Calendar** shows everything above: filed months with their ARN, what is due next, what is late and an estimated late fee.

When done, set `BOOKS_GSP_MODE=none` again.
