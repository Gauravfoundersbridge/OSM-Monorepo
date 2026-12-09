# B2 — Tax engine (GST, TDS, TCS)

Branch `satyam-books-b2-be`. Spec 3 §8.1 (GST settings), §8.2 (TDS and TCS), §10 (tables), §11 (business rules). Returns, challans, e-invoice/e-way bill generation and 2B matching need documents and the GSP, so they come in B6.

## In plain words

Every sale and purchase later (B3 invoices, B4 bills) asks this module "how much tax?". B2 answers that question, and keeps the company's tax setup:

- **GST registrations**: the company's GSTINs (one per state it operates from), with e-invoice date, LUT for exports, round-off.
- **Taxes**: the GST rates the company uses (0, 0.25, 3, 5, 12, 18, 28, 40 %, exempt, nil, non-GST). A rate change gets a start date; old bills keep the old rate.
- **GST calculator**: CGST+SGST inside the state, IGST across states; B2B, B2C, SEZ, export with/without LUT, deemed export, reverse charge, cess, discount, round-off; tells the GSTR-1 table and whether an e-invoice or e-way bill is needed; gives the tax lines of the journal.
- **TDS**: sections with rates and limits; works out TDS on a payment counting what was already paid this year; register of deductions; threshold tracker; lower-deduction certificates; deductor settings (TAN).
- **TCS**: 206C(1H) (for years it applied) and marketplace GST TCS.

## Where the code is

`app/backend/accounting-service/src/tax/`

| File                                                       | What                                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `rules/effective.ts`                                       | Versioned rows (`from`/`to`), financial year, quarter, paise rounding         |
| `rules/gst-rules.ts`                                       | B2C-large limit, GST TCS rate, e-way bill limit, HSN digits, default rates    |
| `rules/tds-rules.ts`                                       | TDS sections 194C, 194H, 194I(a)/(b), 194J(a)/(b), 194Q, 194-O; s.206AA/206AB |
| `gstin.ts`                                                 | GSTIN format, state, PAN and check character                                  |
| `gst-calculator.ts`                                        | Pure GST computation for one document                                         |
| `tds-calculator.ts`, `tcs-calculator.ts`                   | Pure TDS and TCS computation                                                  |
| `*.spec.ts`                                                | One unit test (or more) per rule — 42 tests                                   |
| `gst.service.ts`, `tax-rates.service.ts`, `tds.service.ts` | Database side: registrations, rates, settings, register, certificates         |
| `tax.controller.ts`                                        | HTTP endpoints                                                                |

Migration `1765526400000-BooksTaxEngine`: `gst_registrations`, `tax_rates`, `tax_settings`, `tds_certificates`, `tds_deductions`, all with forced row-level security.

**Design decision (ADR-B010):** the law (section rates, limits, thresholds) is a versioned table **in code**, reviewed in PRs and unit-tested, not editable data. What a company chooses (its GSTINs, its rate list, its certificates) is **data**. When the law changes, add a row with the new `from` date and close the old one with `to`; never edit a row already in force.

## API (all under `/books`, header `x-organisation-id`)

| Method and path                                               | Purpose                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET gst/states`                                              | State codes for place of supply (96 = outside India)                               |
| `GET gst/validate-gstin?gstin=&pan=`                          | Check a GSTIN offline                                                              |
| `GET/POST gst/registrations`, `GET/PUT gst/registrations/:id` | GSTINs of a company; the first is primary; GSTIN must carry the company PAN        |
| `POST gst/compute`                                            | GST for a document (see below); nothing is saved                                   |
| `GET taxes?entityId=&asOf=&all=`                              | Rates in force (old versions with `all=true`); first call seeds the standard rates |
| `POST taxes`, `PUT taxes/:id`, `POST taxes/:id/revise`        | Add a rate, rename/deactivate, change the rate from a date                         |
| `GET tds/sections?asOf=`                                      | Sections, rates and limits in force on a date                                      |
| `GET/PUT tds/settings`                                        | TAN, responsible person, TDS on/off, 194Q buyer, 206C(1H) seller                   |
| `POST tds/compute`                                            | TDS on a payment with this year's history (nothing saved)                          |
| `GET/POST tds/deductions`, `POST tds/deductions/:id/reverse`  | Register (filters fy, quarter, section, search) with totals; record; reverse       |
| `GET tds/thresholds?entityId=&fy=`                            | Per deductee and section: paid this year, TDS, limit, below/crossed                |
| `GET/POST tds/certificates`, `PUT tds/certificates/:id`       | Lower/nil deduction certificates with used and remaining amount                    |
| `POST tds/tcs/206c1h`, `POST tds/tcs/gst`                     | TCS under 206C(1H); marketplace GST TCS (s.52)                                     |

`POST gst/compute` body: `entityId`, `date`, `direction` (sale/purchase), `treatment` (b2b, b2c, sez_with_payment, sez_without_payment, export_with_payment, export_under_lut, deemed_export), optional `gstRegistrationId` (default primary), `counterpartyGstin`, `placeOfSupply` (default: counterparty's state, 96 for exports, else own state), `reverseCharge`, and `lines` (`taxCode`, and `taxableValuePaise` or `quantity` × `unitPricePaise` − `discountPaise`; `hsnSac`, `isService`, `itcBlocked`). Answer: per-line and total CGST/SGST/IGST/cess, round-off, total, `gstr1Table`, `einvoiceRequired`, `ewayBillRequired`, `postingLines` with the entity's account ids, and `issues` (errors make `ok` false).

## Rules implemented (Spec 3 §11)

- Intra-state when the registration's state is the place of supply; SEZ and exports are always inter-state. Place of supply helper: goods by delivery state, services by the recipient's registration.
- Tax per line in paise (half away from zero); CGST = SGST = half the rate each; invoice total rounded to the rupee (setting per registration), difference to `round_off`.
- Cess ad valorem and per unit. Discount before tax reduces the taxable value.
- B2B needs a valid buyer GSTIN (4A; 4B under reverse charge); B2C inter-state above the limit is 5A, else 7; exports 6A; SEZ 6B; deemed exports 6C; exempt/nil/non-GST lines table 8.
- Zero-rated (export or SEZ under LUT) needs a valid LUT on the date.
- Composition registration cannot charge GST on sales.
- Purchases: input tax by head; blocked credit (s.17(5)) to "Ineligible input GST"; unregistered vendor charges no GST unless reverse charge; reverse charge posts Dr input (RCM) / Cr "GST payable - reverse charge".
- HSN: 4/6/8 digits; at least 4 digits up to ₹5 crore turnover (B2B), 6 above; SAC starts with 99.
- E-invoice for B2B/SEZ/export/deemed export from the registration's e-invoice date; e-way bill flag for goods above ₹50,000.
- TDS: thresholds per deductee per section per financial year across bills and advances; when a limit is crossed the earlier untaxed amounts are taxed too (catch-up); 194Q only on the part above ₹50 lakh; 194-O limit only for individuals/HUF with PAN; no PAN 20% (5% for 194Q/194-O); 206AB for dates before Apr 2025; certificate rate up to its limit, then normal rate; TDS rounded to the rupee; due date 7th of next month (30 April for March); PAN's 4th letter must match the deductee type. Recording is serialised per deductee and section (advisory lock) so two bills at once cannot both stay under the limit.

## Law changes after the spec was written (please confirm with the CA / Founders Bridge)

The spec text uses some older figures. The rule tables keep both, by date:

| Item                       | Spec says           | In the table                                                                                               |
| -------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------- |
| B2C large (GSTR-1 5A)      | above ₹2.5 lakh     | ₹2.5 lakh until 31 Jul 2024, ₹1 lakh from 1 Aug 2024                                                       |
| Marketplace GST TCS (s.52) | 1%                  | 1% until 9 Jul 2024, 0.5% from 10 Jul 2024                                                                 |
| TCS 206C(1H)               | collect above ₹50 L | in force 1 Oct 2020 – 31 Mar 2025 only (omitted by Finance Act 2025)                                       |
| 206AB non-filer rate       | applies             | until 31 Mar 2025 only                                                                                     |
| 194-O / 194H rates         | —                   | 1% → 0.1% and 5% → 2% from 1 Oct 2024                                                                      |
| 194J, 194H, 194I limits    | —                   | raised from 1 Apr 2025 (₹50,000; ₹20,000; ₹50,000 a month)                                                 |
| GST rates                  | —                   | 40% added to defaults (GST rationalisation 2025); 12% and 28% kept for older documents and remaining items |

These were set from the law as known on 9 Dec 2026, without a live check. Each row names its basis, so a reviewer can confirm or correct one row at a time.

## Verified (2026-12-09)

- 42 rule tests (`src/tax/*.spec.ts`) plus migration test; all 80 unit tests pass.
- Integration (`test/tax.int-spec.ts`, real PostgreSQL, non-superuser role): rates seeded; registrations with PAN check, primary switch, duplicate GSTIN 409, LUT date check; compute with real accounts; rate revision by date; TDS 194C catch-up across bills, register totals, thresholds, reversal; certificate partly used; settings and TDS off; organisation isolation; migration down/up. Whole suite: 34 integration tests pass.
- Existing database upgraded with the migration; the B1 company got its rates on first use; Swagger lists all 18 endpoints.
- `docs/accounting/try-tax.ps1` walk-through (13 steps).

## Next

- B2 screens (`satyam-books-b2-fe`): Settings → GST registrations, Taxes, TDS deductor and certificates; TDS register and threshold tracker; GST and TDS calculator.
- B3 sales documents call `GstService.compute` when saving invoices; B4 bills call `TdsService.record` when posting.
