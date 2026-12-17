# B8d — Acceptance scenarios and performance (backend only)

Branch `satyam-books-b8d-be`. Spec 3 §10 (journal lines partitioned by month), §17 (non-functional targets and the 17 acceptance scenarios), ADR-B007, ADR-B022. No screens change: every screen gives the same numbers, faster on big books.

## In plain words

Two things before Books can be called finished:

1. **Proof that it does what the spec says.** Spec 3 lists 17 real-life situations (an Amazon settlement, a courier bill, a GST return…) that must work end to end. Each one is now an automatic test that runs against a real database. The table below says which test covers which situation, and which ones wait on something outside Books.
2. **Speed on big books.** A brand selling a few thousand orders a day writes about 10 million ledger lines a year. Adding them up for every trial balance or P&L gets slow. Now:
   - **Daily totals.** Each time an entry is posted, Books also adds its amounts to a small running total per account per day. The trial balance, P&L, balance sheet and cash flow add up those totals: at most a few hundred accounts × 365 days, however busy the year was.
   - **Monthly partitions.** The ledger lines are stored in one compartment per month. A report for November only reads November's compartment. A new month's compartment is made automatically.

   Measured on the 10-million-line test (see "Performance" below).

## The 17 acceptance scenarios (Spec 3 §17)

| #   | Situation                                                                                            | Test                                                                                        | Status                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1   | Opening balances from Tally/CSV, bill-wise; one locked opening journal; TB equals the import         | `b7.int-spec.ts` scenario 1                                                                 | Green                                                                                                           |
| 2   | OMS invoices (website prepaid, COD, Amazon, Flipkart) post to the right control accounts and GST     | `b7.int-spec.ts` scenario 2, `gst.int-spec.ts` GSTR-1 tables                                | Green                                                                                                           |
| 3   | E-invoice above the threshold: IRN, QR, cancel within 24 h; invalid HSN fails with guidance          | `gst.int-spec.ts` scenario 3                                                                | Green against the TEST stand-in; GSP sandbox when the GSP is chosen                                             |
| 4   | E-way bill above ₹50,000 with Part B; challan with e-way bill                                        | `gst.int-spec.ts` scenario 4                                                                | Green (TEST stand-in, as 3)                                                                                     |
| 5   | WMS GRN, three-way match: 2% variance within tolerance (PPV), another held; TDS 194C, challan, 26Q   | `b8d.int-spec.ts` scenario 5 (new)                                                          | Green. "Held for approval" = refused until someone accepts it with a note; approval chains wait for B-14        |
| 6   | Courier freight accrued at pickup, replaced by the actual on the courier invoice; dispute receivable | `b8d.int-spec.ts` scenario 6 (new)                                                          | Green                                                                                                           |
| 7   | Amazon settlement: fees by type, GST on fees, TCS, 194-O, bank credit; receivable ties               | `b7.int-spec.ts` scenario 7                                                                 | Green                                                                                                           |
| 8   | HDFC/ICICI statements, duplicates refused, rules, matching by UTR, reconciliation to zero            | `banking.int-spec.ts`                                                                       | Green                                                                                                           |
| 9   | Reverse charge on a foreign ad platform: self-invoice, RCM and ITC same month, in GSTR-3B            | `gst.int-spec.ts` scenario 9                                                                | Green                                                                                                           |
| 10  | GSTR-2B: matched, not filed, missing; ITC only from matched lines                                    | `gst.int-spec.ts` scenario 10                                                               | Green (2B from a file; GSP fetch later)                                                                         |
| 11  | Credit note for a WMS return reduces output GST; a late one is forced commercial                     | `gst.int-spec.ts` scenario 11                                                               | Green                                                                                                           |
| 12  | USD bill with advance and balance at different rates; realised FX; revaluation reverses next month   | `b7.int-spec.ts` scenario 12                                                                | Green                                                                                                           |
| 13  | Month close: open items, soft close, late bill into the next period, hard lock, exceptions           | `b7.int-spec.ts` scenario 13, `books.int-spec.ts` (soft close, lock)                        | Green                                                                                                           |
| 14  | Maker-checker: vendor bank change and big manual journals wait for the Finance head (WhatsApp)       | `purchases.int-spec.ts` payment run maker-checker                                           | **Waits for B-14** (platform logins and approval chains, Spec 3 §15). Payment runs already need a second person |
| 15  | Statements tie to the TB; AR ageing equals the receivable; GSTR-3B liability equals the ledger       | `b8a.int-spec.ts`, `b8b.int-spec.ts` (every report's checks)                                | Green                                                                                                           |
| 16  | Tally export loads in TallyPrime                                                                     | `b7.int-spec.ts` scenario 16 (XML checked)                                                  | Green in CI; load into TallyPrime by hand in the pilot                                                          |
| 17  | Auditor sees only the audited year; accountant cannot lock; no endpoint shows another tenant's data  | `b8c.int-spec.ts` (auditor), `b8d.int-spec.ts` scenario 17 (new), `books.int-spec.ts` (RLS) | Green, except "accountant cannot lock a period": **waits for B-14** (roles)                                     |

**New tenant test (17):** it asks for every Books read endpoint (over 100 of them, found automatically, so new ones are covered too) as another organisation, using the first organisation's ids. It checks that no name, GSTIN or document number of the first organisation comes back, and that nothing fails with a server error. Changes from another organisation (void, reverse, edit) get "not found".

**Parity sign-off** (Spec 3 §17, last line) is not a test. Founders Bridge's accountants go through the Zoho checklist (`02-b1-parity.md`) on a pilot brand's real books for one closed month, and reconcile it to the brand's Zoho or Tally books. To do in the pilot.

## How it decides (rules Books follows)

- **Daily totals** hold, per account and day: debits, credits and the number of lines, base currency. Opening-balance entries are kept apart because the cash flow leaves them out.
  - They are added once, when the entry is posted, at the same moment as the balance check (when the save completes).
  - Drafts never count. A reversal is its own entry, so the original and its reversal both count and cancel out, exactly as in the ledger.
  - Posted lines can never change, so the totals never go stale.
- **Which reports read them:** the trial balance, P&L, balance sheet, cash flow and the account balances on the chart of accounts. A P&L filtered by GSTIN, location or cost centre still adds up the lines, because the totals are not split that way. Lists (registers, ledgers, day book) read the lines but only the months asked for.
- **Check:** the database function `books.day_totals_differences(entity_id)` lists any day where the totals and the lines disagree. It should always be empty. The tests run it after every step.
- **Partitions:**
  - One per month (`journal_lines_y2026m11`…).
  - Made automatically when the first entry of a month is written. A daily job at 00:20 also keeps the next 12 months ready, and the upgrade makes the 12 months back and 24 ahead.
  - The partitions can't be opened directly; Books reads them only through `journal_lines`, which keeps the organisation rule.
  - A draft whose date moves to another month takes its lines with it.
- **Bank reconciliation** linked to ledger lines with a database key, which a partitioned table cannot have on the line id alone. A check now does the same job: a clearing must name a real line, and posted lines are never deleted.

## Performance (Spec 3 §17)

Run on the cloud test machine (2 CPU cores, PostgreSQL 16, no read replica): one company, one fiscal year, lines spread over 12 months and all accounts, loaded through the real posting path (draft → posted, so the balance check and the daily totals run for every entry).

| What (through the API)                       | 10 million lines                                 | Target                   |
| -------------------------------------------- | ------------------------------------------------ | ------------------------ |
| Trial balance, whole year                    | 33 ms                                            | < 3 s                    |
| Trial balance, 16 Apr – 15 Mar (part months) | 32 ms                                            | < 3 s                    |
| P&L, whole year                              | 44 ms                                            | < 3 s                    |
| P&L, by month (12 columns)                   | 35 ms                                            | < 3 s                    |
| Balance sheet, year end                      | 21 ms                                            | —                        |
| Posting (load of the year)                   | 25 lakh entries in 38 min (about 1,100 a second) | 100,000 events in 30 min |

First call after start-up is a few milliseconds slower (40–55 ms). For comparison, the first design (monthly totals, part months from lines) took 109 ms for part months at 2.4 lakh lines, which would have been about 4.5 s at 1 crore.

Not measured here: e-invoice and GSP times (no GSP yet), the bank matching screen with 200 lines, and a backlog of events through the posting rules. The load above measures the database side of posting (balance check and totals for every entry), not the rules engine.

How to run it (throw-away database only: it drops the `books` schema):

```
BOOKS_IT_DATABASE_URL=postgres://oms:oms@localhost:5432/oms_books_perf BOOKS_PERF_LINES=10000000 npm run test:perf -w accounting-service
```

`BOOKS_PERF_LINES=240000` gives a 1-minute run. `BOOKS_PERF_LIMIT_MS` changes the 3-second limit. It prints every timing at the end.

## Where the code is

`app/backend/accounting-service/`:

| File                                                                                                   | What                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/database/migrations/1766563200000-BooksPerformance.ts` (+ spec)                                   | Partitioned `journal_lines`, partition function and trigger, `account_day_totals` with its trigger and check function, bank clearing check; `down` puts back one table |
| `src/ledger/period-sums.ts` (+ spec)                                                                   | Sums per account for any date ranges, from the daily totals                                                                                                            |
| `src/ledger/partitions.scheduler.ts` (+ spec)                                                          | Daily job: next 12 months of partitions                                                                                                                                |
| `src/reports/reports.service.ts`, `financial-reports.service.ts`, `src/ledger/ledger-query.service.ts` | Trial balance, statements and account balances read the daily totals                                                                                                   |
| `test/b8d.int-spec.ts`                                                                                 | Totals and partitions; scenarios 5, 6 and the tenant part of 17                                                                                                        |
| `test/b8d-perf.int-spec.ts`                                                                            | The performance test (`npm run test:perf`)                                                                                                                             |

Before upgrading a database with many lines: the upgrade copies every ledger line into the new partitioned table in one go. It takes minutes per few million lines, and the ledger is locked meanwhile. Do it in a quiet hour, after a backup.

## How to test it (step by step, for a newbie)

Nothing new on screen, so the test is "everything gives the same numbers as before".

1. Update the database: `npm run build -w accounting-service`, then `npm run migration:run -w accounting-service`. It should say `BooksPerformance1766563200000 has been executed successfully`.
2. Start Books (`npm run start:dev -w accounting-service`, `npm run dev -w platform-web`) and open your test company.
3. Before step 1, note a few numbers: the trial balance total for the year, net profit in P&L, total assets in the balance sheet, the HDFC balance on the chart of accounts. After the upgrade, open them again: **they must be exactly the same.**
4. Post a new journal (Accountant → Manual Journals): Dr Rent ₹1,000, Cr bank. Open the trial balance: Rent is up by ₹1,000 straight away. Save a draft journal for ₹5,000: the trial balance does **not** change. Post it: now it does.
5. Reverse the ₹1,000 journal: Rent goes back to where it was.
6. Optional, in a database tool (pgAdmin/DBeaver) connected as the app user:
   - `SELECT set_config('app.organisation_id', '<your org id>', false);`
   - `SELECT * FROM books.day_totals_differences('<company id>');` → no rows.
   - Partitions: `SELECT relname FROM pg_class WHERE relname LIKE 'journal_lines_y%' ORDER BY 1;` → one per month.
7. Automatic tests (any throw-away database): `BOOKS_IT_DATABASE_URL=postgres://oms:oms@localhost:5432/oms_books_it npm run test:int -w accounting-service` → all green. The speed test is above ("How to run it").

## Limits (now)

- Scenario 14 and "an accountant cannot lock a period" wait for platform logins, roles and approval chains (B-14).
- GSP-dependent parts of scenarios 3, 4 and 10 run against the TEST stand-in until the GSP is chosen.
- No read replica yet; the spec allows one for reports. The totals make it unnecessary at 10 million lines.
- The database user that runs Books must be the owner of the `books` schema (as today), because a new month's partition is made by the app.

## Questions (continuing the list)

48. Lead: OK that the totals are per day (finer than the spec's "monthly")? Same storage order of magnitude, and any date range is fast.
49. CA: for the parity sign-off, which pilot brand and which closed month, and do they keep Zoho or Tally books today?
