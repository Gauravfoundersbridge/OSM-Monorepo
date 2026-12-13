# B5 — Banking (backend)

Branch `satyam-books-b5-be` (from `satyam-feat` after the B4 screens). One phase, Zoho Books style. Lead decisions (13 Dec):

- statements are imported as **CSV only** for now;
- opening balances are entered in B5;
- HDFC and ICICI are read from their **published statement layouts**, since no real samples were available.

Screens: `19-b5-screens.md` (`satyam-books-b5-fe`).

## In plain words

A company's books say "we should have ₹X in HDFC". The bank's statement says what is really there. Banking brings the two together, line by line, and proves they agree.

| Thing                      | What it is                                                                                                                                                                   | Accounts                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Bank account**           | A current / savings / OD account, a credit card, petty cash, a wallet, or a gateway nodal account. Each has its own ledger account (`1100.01 HDFC Current`, `1150.01 Cash`…) | Opening balance: Dr bank, Cr **Opening balance adjustments** (3200) |
| **Statement import**       | The bank's CSV file. Read with the HDFC, ICICI or a generic layout; every line is saved once only (a fingerprint), so the same file twice adds nothing                       | None: lines wait as _uncategorised_                                 |
| **Match**                  | The bank line is something already in the books (a payment recorded earlier)                                                                                                 | None: the entry is marked as seen by the bank                       |
| **Receive / make payment** | Money in from a customer or out to a vendor, recorded from the bank line against invoices or bills (oldest first, or chosen)                                                 | The B3/B4 payment journal                                           |
| **Categorise**             | Anything else: rent, interest, a gateway payout. Can be **split** over several accounts. Money out with GST becomes an **expense** with input tax                            | Dr / Cr the account chosen, against the bank                        |
| **Transfer**               | Between two own accounts; the line in the other account's statement is matched at the same time                                                                              | Contra: Dr where it went, Cr where it came from                     |
| **Loan EMI**               | One EMI line split into principal and interest by the loan's schedule                                                                                                        | Dr loan (principal), Dr interest expense, Cr bank                   |
| **Exclude**                | Not a real transaction (a reversed duplicate the bank shows). Needs a reason; can be restored                                                                                | None                                                                |
| **Rule**                   | "Narration contains RENT → Rent". Rules only **suggest**; a person confirms, one line or many at once                                                                        | As the action confirmed                                             |
| **Reconciliation**         | For a statement date and its closing balance: tick the book entries the bank shows. Completes **only at a zero difference**; then those entries are locked                   | None                                                                |

How they connect:

- **Opening balance:**
  - It is entered on the account, for a date (the balance at the end of that day).
  - It posts a journal against Opening balance adjustments and is the account's first, already completed, reconciliation.
  - Statement lines on or before that date are left out of imports: they are inside the opening balance.
  - It can be set once. To change it, reverse the journal (B7 brings company-wide opening balances).
- **Imports:**
  - **Preview** shows what would be added, the header row found, the date range, the closing balance and any line problems; nothing is saved.
  - Balance jumps between lines are warned (a missing line). Footer and summary rows are skipped.
  - Indian amounts read correctly: `1,00,000.00`, `Cr`/`Dr`, brackets, `₹`.
  - A line seen before is never added again (same date, amount, reference, narration, plus its place among identical lines).
- **Suggestions** on each uncategorised line, best first. Confidence follows Spec 3 §14:

  | Confidence | When                                                                |
  | ---------- | ------------------------------------------------------------------- |
  | **1.0**    | Reference / UTR / document number in the narration                  |
  | **0.9**    | A rule                                                              |
  | **0.8**    | Amount and date within the window, or amount and the contact's name |
  | **0.5**    | Amount only                                                         |
  - The amount tolerance is **₹2** and the date window **3 days**; both can be changed in Banking settings.
  - Candidates are:
    - book entries already on the account;
    - open invoices or bills (one, or several of one contact that add up);
    - the opposite line in another own account (transfer);
    - an EMI due.
  - What was suggested is logged with every action.

- **A bank line is never deleted.** Lines can be unmatched, but only:
  - while its date's period is open, and
  - if it is not reconciled.

  Unmatching reverses only journals the bank line itself created. Payments and expenses it recorded stay as documents (void them on their own page if wrong); the reply lists what was kept.

- **Reconciliation:**
  - Starts the day after the last completed one.
  - Entries already matched to statement lines in the period are ticked; reversed pairs are ticked too, since they cancel out.
  - Untick or tick entries until **difference = 0**, then complete.
  - One draft per account at a time. Only the latest completed one can be undone, with a reason.
- **Credit cards:** the statement shows the amount owed; Books converts it (owed ₹10,000 = a −₹10,000 bank balance) for imports, opening balances and reconciliation.
- **Account numbers:** only the **last 4 digits** are stored (Spec 3: not in clear). IFSC is checked.

## Where the code is

| Path                                                                                | What                                                                                                                                           |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/banking/statement-parser.ts` (+ spec)                                          | Pure: HDFC / ICICI / generic layouts, header search, Indian dates and amounts, footers, fingerprints, balance checks                           |
| `src/banking/banking-rules.ts` (+ spec)                                             | Pure: rule conditions, suggestions and confidence, EMI amount and schedule, reconciliation summary, card sign                                  |
| `src/banking/banking.entities.ts`, `banking.dto.ts`                                 | Tables and request shapes                                                                                                                      |
| `src/banking/banking-support.service.ts`                                            | Shared: lookups, book balances, clearings, action log, candidates for suggestions                                                              |
| `src/banking/bank-accounts.service.ts`                                              | Accounts (cards), opening balance, imports, lines, manual lines, transfers, rules, settings                                                    |
| `src/banking/bank-transactions.service.ts`                                          | Actions on a line: match, receive / make payment, categorise (split, GST), transfer, EMI, exclude, restore, unmatch, bulk                      |
| `src/banking/bank-reconciliations.service.ts`                                       | Start, tick, complete at zero, undo the latest, delete a draft                                                                                 |
| `src/banking/loans.service.ts`                                                      | Loans: ledger account under Long-term borrowings (`2900.NN`), optional disbursement journal, EMI schedule                                      |
| `src/banking/banking.controller.ts`                                                 | The endpoints below                                                                                                                            |
| migration `1766131200000-BooksBanking`                                              | 10 tables with forced row-level security; journal source `bank`                                                                                |
| `src/receivables/payments-received.service.ts`, `src/purchases/expenses.service.ts` | `createIn`, so the bank line's action records them in its own transaction; `amountBeforeTax` (an expense from a bank amount that includes GST) |
| `src/tax/gst.service.ts`, `tax.dto.ts`, `purchases.dto.ts`                          | Optional `roundOff` override: an expense from a bank line is not rounded to the rupee (the bank took ₹23.60, not ₹24)                          |
| `test/fixtures/hdfc-statement.csv`, `icici-statement.csv`                           | Statements in the banks' published layouts (made-up figures)                                                                                   |

Why a separate `bank_clearings` table: posted journal lines never change (B1), so "this entry was seen by the bank / reconciled" is kept beside them, one row per journal line.

## API (under `/books`, header `x-organisation-id`; `x-user-id` is recorded as the actor)

| Method and path                                                   | Purpose                                                                                                                                                  |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET bank-accounts?entityId=`; `GET …/:id`                        | Cards: books balance, bank balance (last statement line), difference, uncategorised count, last reconciled date                                          |
| `POST bank-accounts`; `PATCH …/:id`                               | `type`, `accountNoLast4`, `ifsc`, `statementParser`, `csvMapping`, `openingBalancePaise` + `openingDate`; `accountId` to link an existing ledger account |
| `POST bank-accounts/:id/statements`; `GET …/:id/statements`       | `{ fileName, content, parser?, mapping?, preview? }`; import log                                                                                         |
| `GET bank-accounts/:id/transactions`                              | Tabs (uncategorised, matched, categorised, excluded) with counts; suggestions and linked entries on each line                                            |
| `POST bank-accounts/:id/transactions`                             | A line typed in (cash, or missing from a statement)                                                                                                      |
| `GET bank-accounts/:id/entries`                                   | Book entries on the account not yet seen by the bank                                                                                                     |
| `GET`, `POST bank-accounts/:id/reconciliations`                   | List; start `{ periodEnd, statementClosingPaise }`                                                                                                       |
| `GET bank-transactions/:id`                                       | A line with suggestions and what it is matched to                                                                                                        |
| `POST bank-transactions/:id/match`                                | `{ journalLineIds }` (must add up to the line)                                                                                                           |
| `POST bank-transactions/:id/receive-payment`, `/make-payment`     | `{ customerId / vendorId, allocations?, bankChargesPaise?, tdsPaise? }`                                                                                  |
| `POST bank-transactions/:id/categorise`                           | `{ contactId?, lines: [{ accountId, amountPaise, taxCode?, … }] }`                                                                                       |
| `POST bank-transactions/:id/transfer`                             | `{ toBankAccountId, counterpartTransactionId? }`                                                                                                         |
| `POST bank-transactions/:id/loan-emi`                             | `{ loanId, installmentNo? }`                                                                                                                             |
| `POST bank-transactions/:id/exclude`, `/restore`, `/unmatch`      | Exclude needs `{ reason }`                                                                                                                               |
| `POST bank-transactions/bulk`                                     | `{ action: 'apply_rule' \| 'exclude', ids, reason? }`; result per line                                                                                   |
| `GET bank-reconciliations/:id`; `PATCH …/:id`                     | Entries with ticks and the summary (the reconciliation report); change ticks or the closing balance                                                      |
| `POST bank-reconciliations/:id/complete`, `/undo`; `DELETE …/:id` | Complete at zero; undo the latest `{ reason }`; delete a draft                                                                                           |
| `GET`, `POST bank-rules`; `PATCH`, `DELETE …/:id`                 | Rules; a rule already used is switched off instead of deleted                                                                                            |
| `GET`, `POST bank-transfers`                                      | Transfers typed in (both lines match them later)                                                                                                         |
| `GET`, `POST loans`; `GET …/:id`; `POST loans/preview`            | Loans with schedule, EMIs paid, principal owed                                                                                                           |
| `GET`, `PUT banking-settings`                                     | `amountTolerancePaise`, `dateWindowDays`                                                                                                                 |

## Checked

- Unit tests: 211 in all (parser and rules 17, migration 2).
- Integration tests on PostgreSQL: 106 in all, 14 new in `test/banking.int-spec.ts` (Spec 3 acceptance scenario 8):
  - migration down and up;
  - accounts with opening balances; a full account number refused;
  - HDFC statement: preview, import, the same file again adds nothing; ICICI with its header lines;
  - a rule suggests rent; confirmed in bulk (a line with no rule reported on its own);
  - the UTR names invoice `INV/26-27/00001` (confidence 1.0): payment received, invoice paid;
  - a vendor payment by amount and name (0.8): bill paid;
  - a transfer matching both statements;
  - a loan of ₹5,00,000 at 12% for 24 months: EMI ₹23,537, the first split ₹18,537 + ₹5,000;
  - SMS charges ₹23.60 with GST from the bank as a registered vendor: ₹20 + ₹3.60 input credit; GST refused on money received; a split that does not add up refused;
  - exclude needs a reason; restore;
  - reconciliation reaches zero and completes; then a reconciled line cannot be unmatched;
  - a reconciliation short by ₹3,540 cannot complete;
  - undo; unmatch reverses only the line's own journal and keeps the payment; matched again;
  - another organisation sees nothing.
- Repo lint, typecheck, tests and build. Upgrade on a database with B0–B4 data (down and up again). The walk-through steps run against the built service.
- Fixed on the way: an existing receivables test depended on the day it ran (an invoice due 10 Dec counted as overdue after that); it now works on any date.

## Not in B5 (later phases)

- **Account-aggregator feeds (live bank data):** needs a TSP (lead decision, open question 1).
- **PDF, Excel, MT940 or CAMT statements:** CSV only for now (lead decision).
- **Matches proposed by the Recon module:** with interlinking (roadmap step 3).
- **Maker-checker and permissions on banking actions:** auth-service (B-14).
- **Bank book and cash book reports, cheque printing:** B8 reports.
- **Company-wide opening balances and Tally import:** B7.

## Walk-through

`docs\accounting\try-banking.ps1` (service running, repo root). It runs these steps in order:

1. Two bank accounts with opening balances.
2. The HDFC statement: preview, then import, then import again (nothing duplicated); the ICICI statement.
3. A rent rule, confirmed.
4. A customer receipt matched to its invoice.
5. A vendor payment matched to its bill.
6. A transfer between the two banks.
7. A loan EMI.
8. Bank charges with GST, interest and a gateway payout.
9. The April reconciliation, reaching zero.
10. A locked line refused unmatching.
