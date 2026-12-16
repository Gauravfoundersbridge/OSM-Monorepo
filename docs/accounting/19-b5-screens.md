# B5 screens — banking

Branch `satyam-books-b5-fe` (from `satyam-books-b5-be`). Screens for the B5 backend (`18-b5-banking.md`). With these, **B5 (banking) is complete**.

## Where the code lives

Under `app/frontend/platform-web/src/accounting/banking/`:

| Path                               | What                                                                                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bankingTypes.ts`, `bankingApi.ts` | Shapes and one typed call per B5 endpoint (accounts, statements, lines and their actions, bulk, reconciliations, rules, transfers, loans, settings)                                                                                       |
| `bankingForm.ts` (+ test)          | Labels, confidence wording, signed rupees, account form checks (last 4 digits, IFSC, CSV column mapping, opening balance), split lines, rules, live reconciliation sums (same formula as the service), loans, oldest-due-first allocation |
| `useBankingSetup.ts`               | Chart of accounts, bank accounts, customers, vendors and GST rates for the forms                                                                                                                                                          |
| `components/LinePanel.tsx`         | One statement line: its suggestions and every way to deal with it; for a handled line, what it became, Unmatch or Restore                                                                                                                 |
| `components/LineActions.tsx`       | The panel's forms: customer / vendor payment against open invoices or bills, categorise with split and GST, transfer with the other account's line, loan EMI, match book entries                                                          |
| `components/MappingFields.tsx`     | Column headings of a bank's CSV for banks without a built-in layout                                                                                                                                                                       |
| `pages/*`                          | 11 pages (below)                                                                                                                                                                                                                          |
| `pages/BankingPages.test.tsx`      | Overview cards, suggestions, confirming an invoice and a rule, bulk results per line, split that does not add up, locked and unmatched lines, import preview then import, reconciliation completing only at zero                          |

One backend change came with the screens: a transfer suggestion now says which account its other line is in (`bankAccountId`), so it can be confirmed in one click (unit test updated).

Menu **Banking**: Banking, Bank Rules, Transfers, Loans and EMIs, Banking Settings. Statement import and reconciliation are opened from each account.

## Screens

| Where               | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Banking             | One card per account: type, ••last 4, ledger code, **in the books**, **bank says** (last statement balance and date), **difference**, lines waiting, last reconciled; links Import statement, Reconcile. "+ Add account".                                                                                                                                                                                                                                                                                                                                                                                       |
| Add / edit account  | Type (current, savings, OD, CC, cash, credit card, wallet, gateway), name, bank name (HDFC or ICICI picks the statement layout), last 4 digits, IFSC, or an account already in the chart; opening balance and its date (once, then locked); statement layout and, for other banks, the column headings.                                                                                                                                                                                                                                                                                                         |
| Account page        | Four figures (books, bank, difference, last reconciled); tabs Uncategorised, Matched, Categorised, Transfers, Excluded, All with counts; search and dates; lines with money out / in / balance and the **best suggestion** with its strength (Exact match, Rule, Likely, Amount only). Tick lines for **Apply rule suggestions** or **Exclude** (results per line). Add line (cash or a missing line).                                                                                                                                                                                                          |
| Line panel          | Tabs: **Suggestions** (confirm with one click), **Customer / Vendor payment** (open invoices or bills filled oldest due first, bank charges, TDS, the rest as advance), **Categorise** (split into accounts; GST on money out becomes an expense with input credit, vendor needed), **Transfer** (the other account and its line), **Loan EMI** (principal and interest of the next EMI), **Match entries** (book entries that must add up), **Exclude** (with a reason). A handled line shows the payment, expense or journals it made, **Unmatch** (says what it kept), Restore, or "locked" when reconciled. |
| Import statement    | Choose the CSV (up to 2 MB), layout, column headings for other banks, the file's first lines; **Preview** (lines read, new, already imported, inside the opening balance, skipped, period, closing balance, problems, warnings, first lines as read), then **Import N new lines**. Earlier imports below.                                                                                                                                                                                                                                                                                                       |
| Reconcile (account) | Start from a statement date and closing balance (prefilled from the last import); warns about lines still uncategorised; history with the opening balance, completed, undone.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Reconciliation      | Statement closing (editable while in progress), **cleared balance**, **difference** (live as you tick), balance in the books and what the bank has not shown yet; entries with the matched statement line, Tick all / Untick all; Save for later, Delete, **Complete** (only at ₹0). Completed: the report, Print, **Undo** with a reason.                                                                                                                                                                                                                                                                      |
| Bank Rules          | Order, name, conditions in words, action, account; New / Edit (words or pattern, money in/out, amount range, categorise with contact and GST, or transfer), Delete (a used rule is switched off).                                                                                                                                                                                                                                                                                                                                                                                                               |
| Transfers           | Contra journals; New transfer between own accounts (when it is not on a statement, e.g. to petty cash).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Loans and EMIs      | List with EMI, paid, principal owed, next EMI. New loan with the **schedule worked out live** as the terms are typed; optionally record the loan money received. Loan page: EMI, paid, principal owed, interest paid, accounts, schedule with paid EMIs linked to their journals.                                                                                                                                                                                                                                                                                                                               |
| Banking Settings    | Amount tolerance (₹) and date window (days) for suggestions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Checked

- Web: 130 tests (23 new: 13 helpers, 10 pages), `tsc -b`, lint. Repo lint, typecheck, tests and build; backend 211 unit and 106 integration tests.
- Browser run (Chrome) on a fresh database against the built service, every step through the screens:
  1. Empty Banking.
  2. Add HDFC Current (layout picked from the bank name, opening ₹5,00,000).
  3. Import the HDFC statement (preview 8 lines, import); the same file again → "Import 0 new lines", disabled.
  4. Add ICICI Current and import its statement; the overview shows 10 lines waiting.
  5. Rent rule; confirmed in bulk.
  6. Customer receipt from its invoice suggestion.
  7. Vendor payment from the Vendor payment tab (bill filled with ₹14,868).
  8. Transfer suggestion matched (both accounts).
  9. New loan (schedule EMI ₹23,537 × 24), then its EMI line.
  10. SMS charges with GST and the bank as vendor; interest; gateway payout split ₹90,000 + ₹8,000.
  11. "Nothing waiting", difference ₹0.
  12. Reconcile: unticking an entry disables Complete; completed at ₹0.
  13. A reconciled line shows as locked.
  14. Overview: HDFC ₹0 difference and reconciled to 30 Apr; ICICI ₹3,540 short (its cheque line not dealt with).
  15. Transfers list, settings saved, loans list "1 of 24".

  The only console error was the dev `env.js` 404.

- Found by the browser run and fixed:
  - Banking Settings lost its "Saved." note (the form re-mounted after saving).
  - The test runner's `File` has no `.text()`: files are now read with `FileReader`, which every browser has.

## Try it

```powershell
npm run start:dev -w accounting-service
npm run dev -w platform-web
```

Open http://localhost:3000/accounting → **Banking** → **+ Add account**. For a statement to import, use `app/backend/accounting-service/test/fixtures/hdfc-statement.csv` (HDFC layout, April 2026) on an account with opening date 1 Apr 2026. Or run `docs\accounting\try-banking.ps1` first and look at the result in the screens.
