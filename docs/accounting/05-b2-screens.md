# B2 screens — tax in `platform-web` `/accounting`

Branch `satyam-books-b2-fe` (from `satyam-feat` at `9d544b7`). Screens for the B2 tax engine (`04-b2-tax.md`).

## Where the code lives

All under `app/frontend/platform-web/src/accounting/tax/`:

| Path                            | What                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| `taxTypes.ts`, `taxApi.ts`      | Shapes and one typed function per `/books/gst`, `/books/taxes`, `/books/tds` endpoint    |
| `taxLabels.ts`                  | Words for codes (treatments, sections, reasons), % ↔ basis points, PAN type, FY lists    |
| `deductee.ts`, `gstLines.ts`    | Form → API input with checks (pure, tested)                                              |
| `components/DeducteeFields.tsx` | Who is paid / section / date / amount — shared by register and calculator; PAN sets type |
| `components/TdsResultPanel.tsx` | TDS explained: amount, history, limit, catch-up, rate, certificate, due date, net pay    |
| `pages/*.tsx`                   | The seven screens below                                                                  |

Menu (left sidebar): **Tax** → Tax Calculator, TDS Register, TDS Limits by Vendor, TDS Certificates; **Tax settings** → GST Registrations, Taxes, TDS Settings.

## Screens

| Route                              | Screen                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `/accounting/tax/gst`              | GST registrations: list; add/edit with live GSTIN check (state, PAN, check character); e-invoice date, LUT, round-off; make primary |
| `/accounting/tax/rates`            | Taxes: rates in use today / all versions; new tax (rate, cess % and per unit); change rate from a date; rename, deactivate          |
| `/accounting/tax/tds/settings`     | TAN, deductor type, responsible person, TDS on/off, 194Q, 206C(1H); TDS sections in force on any date                               |
| `/accounting/tax/tds`              | TDS register: FY, quarter, section, status, search; totals; record deduction with "Work out TDS" preview; reverse                   |
| `/accounting/tax/tds/thresholds`   | Limits by vendor: paid this year per deductee and section, bar against the limit, TDS, status                                       |
| `/accounting/tax/tds/certificates` | Lower deduction certificates: add/edit; used and left                                                                               |
| `/accounting/tax/calculator`       | GST tab (sale or purchase, treatment, GSTIN, place of supply, reverse charge, lines) and TDS tab (`?mode=tds`); nothing saved       |

## Verified (2026-12-10)

- Unit and component tests: `taxLabels`, `gstLines`, `TaxCalculatorPage` (paise sent, result explained, empty state, bad lines blocked), `GstRegistrationsPage` (live check, save, refusal). Web total 37 tests.
- Root `lint`, `typecheck`, `test`, `build` pass.
- Browser run against a real `accounting-service` and fresh database: set up a company → calculator says to add a GSTIN → typo caught, valid GSTIN saved with e-invoice date and LUT → GST12 changed to 5% from 1 Dec (old version shown) → B2B sale to Delhi: IGST ₹12,240 on ₹68,000, table 4A, e-invoice and e-way bill needed, Output IGST account → freight under reverse charge → TAN saved → three 194C bills (third: TDS ₹1,030 on ₹1,03,000 including earlier bills, due 7 Oct) → limits page shows "TDS applies" → certificate added → TDS calculator uses it. No console or server errors.

## Not in this phase

- Permissions (waits for B-14).
- TDS challans, 26Q, Form 16A and GST returns: B6.
- Picking a contact instead of typing the deductee: B3 adds contacts.
