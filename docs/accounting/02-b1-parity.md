# B1 ledger — parity checklist (Spec 3 and Zoho Books)

Every row is checked against Spec 3 (§1 checklist, §4 ledger core, §9 posting engine, §10 data model, §18 step 1) and Zoho Books (India) for the accountant area. Status: **Done** (built and tested), **Later** (phase named), **Blocked** (needs another team's work).

## Chart of accounts

| Capability                                                                    | Spec | Zoho | Status                           |
| ----------------------------------------------------------------------------- | ---- | ---- | -------------------------------- |
| Account types (all 27 Zoho India types incl. payment clearing, deferred tax)  | §4   | Yes  | Done                             |
| Sub-accounts to any depth, same group as parent, no cycles                    | §4   | Yes  | Done                             |
| Schedule III line per account                                                 | §4   | —    | Done (Schedule III reports: B8)  |
| D2C template with every control account automatic postings need               | §4   | —    | Done (116 accounts)              |
| Control accounts with kind (party, platform, gateway, courier, GRN, location) | §4   | —    | Done                             |
| System accounts: rename/re-parent only; no delete, deactivate or retype       | §4   | Yes  | Done                             |
| Accounts with entries cannot be deleted or retyped                            | §4   | Yes  | Done                             |
| Account used by an active posting rule cannot be deleted/deactivated          | §4   | —    | Done                             |
| Balance shown on the chart of accounts                                        | —    | Yes  | Done (`withBalances=true`)       |
| Account currency                                                              | §10  | Yes  | Field stored; FX behaviour in B7 |
| Opening balances                                                              | §11  | Yes  | Later (B7, with Tally import)    |

## Journals

| Capability                                                                                    | Spec    | Zoho                | Status                                  |
| --------------------------------------------------------------------------------------------- | ------- | ------------------- | --------------------------------------- |
| Draft, post, posted journals immutable, correction by reversal                                | §4      | Partly (Zoho edits) | Done (spec rule, stricter than Zoho)    |
| Balance enforced by the database (deferred trigger)                                           | §4      | —                   | Done                                    |
| Gapless number per entity and fiscal year                                                     | §11     | Yes                 | Done (`JV/26-27/000001`)                |
| Reference number, notes                                                                       | —       | Yes                 | Done                                    |
| Line: party, tax code, location, cost centre, sub-ledger ref, dimensions (reporting tags)     | §4      | Yes                 | Done (contacts list: B3)                |
| Clone                                                                                         | —       | Yes                 | Done                                    |
| Bulk post / bulk delete drafts                                                                | —       | Yes                 | Done (per-item results)                 |
| Journal templates                                                                             | §2      | Yes                 | Done (amounts may be filled when used)  |
| Recurring journals (daily … yearly, every N, end date, auto-post or draft, pause/resume/stop) | §2, §10 | Yes                 | Done (nightly 00:30 IST + "run now")    |
| Attachments                                                                                   | §3      | Yes                 | Blocked (file storage service)          |
| Approval above a threshold (maker-checker)                                                    | §15     | Yes                 | Blocked (auth B-14: roles, permissions) |
| Foreign-currency journal with exchange rate                                                   | §11     | Yes                 | Fields stored; FX gain/loss in B7       |
| Cash-basis reporting flag                                                                     | §16     | Yes                 | Later (B8 reports)                      |

## Periods and locks

| Capability                                                           | Spec | Zoho                | Status                                  |
| -------------------------------------------------------------------- | ---- | ------------------- | --------------------------------------- |
| Fiscal year April–March (configurable), monthly periods              | §4   | Yes                 | Done                                    |
| Open → soft-closed → locked; reopen with reason; history             | §4   | Transaction locking | Done                                    |
| Soft-closed: manual blocked, automatic posts flagged late            | §4   | —                   | Done (Finance-head override: auth B-14) |
| Locked: nothing posts (database trigger)                             | §4   | Yes                 | Done                                    |
| Late event into locked period → exception with suggested open period | §11  | —                   | Done (replay with `postingDate`)        |
| GST-filed periods lock sales documents                               | §4   | Yes                 | Later (B6)                              |
| Month-close checklist                                                | §8.3 | —                   | Later (B7)                              |

## Posting engine (operations write the books)

| Capability                                                                              | Spec | Status                                    |
| --------------------------------------------------------------------------------------- | ---- | ----------------------------------------- |
| Rules per entity: event type + conditions → journal template                            | §4   | Done                                      |
| Versioned with effective dates; journals keep rule id and version                       | §4   | Done                                      |
| One event → one journal; redelivered events skipped                                     | §9   | Done                                      |
| Unbalanced / no rule / missing account / no period / locked → exception, never suspense | §4   | Done                                      |
| Replay after fixing; ignore with reason                                                 | §4   | Done                                      |
| Simulation before activating; last 20 journals per rule                                 | §9   | Done                                      |
| `*.reversed` event reverses the original journal                                        | §9   | Done                                      |
| Default rules for every §9 event (OMS, WMS, Recon)                                      | §9   | Later (B7, once event payloads are fixed) |
| Event delivery over Bull                                                                | §13  | Later (step 3 interlinking); HTTP today   |

## Ledger queries and reports

| Capability                                                                   | Spec     | Status                                |
| ---------------------------------------------------------------------------- | -------- | ------------------------------------- |
| `LedgerQuery.balance(account, asOf)`                                         | §12      | Done (`GET /books/ledger/balance`)    |
| `LedgerQuery.openItems(control)`                                             | §12      | Done (`GET /books/ledger/open-items`) |
| Trial balance (opening, debit, credit, closing; P&L restarts each FY)        | §16      | Done                                  |
| General ledger with running balance                                          | §16      | Done                                  |
| Day book, journal report, account transactions, comparison, export, schedule | §16      | Later (B8 report viewer)              |
| Nightly control-account tie-outs                                             | §4       | Later (B7)                            |
| Partitioned journal tables, 10M-line performance                             | §10, §17 | Later (B8)                            |

## Platform items Books is waiting for

- Login, roles and permissions (auth B-14): approvals, Finance-head override, permission codes on every endpoint.
- File storage: journal attachments, documents inbox.
- Masters service: legal entities, parties and items stay Books-local until then (ADR-B001).
