# Accounting part 1 — ledger core (B0 + B1)

Spec 3 §4 (ledger core), §9 (posting engine), §10 (data model), §16 (trial balance, general ledger). Code: `app/backend/accounting-service/src/{legal-entities,ledger,posting,reports,common}`; migration `src/database/migrations/1765267200000-CreateBooksLedgerCore.ts`.

## What exists

- **Legal entities** — creating one seeds the D2C chart of accounts (116 accounts), the fiscal year containing the books-begin date with 12 open monthly periods, and the `JV` journal series.
- **Chart of accounts** — Schedule III account types, sub-accounts in the same group, control accounts with a kind (party, platform, gateway, courier, GRN, location), Schedule III line per account. Template accounts are `is_system`: rename and re-parent only. Accounts with entries cannot be deleted or retyped; accounts named by an active posting rule cannot be deactivated or deleted.
- **Journals** — manual drafts (editable, deletable), posting with a gapless number per entity per fiscal year (`JV/26-27/000001`), reversal (a linked reversing journal; the original becomes `reversed`). Lines carry party, tax code, GST registration, location, cost centre, sub-ledger reference (invoice, settlement, AWB, GRN) and free dimensions.
- **Periods** — fiscal years April–March (configurable start month), monthly periods: `open` → `soft_closed` → `locked`; reopening needs a reason; every change is in the append-only `period_events`.
- **Posting engine** — versioned rules turn events into journals; one event, one journal; idempotent on event id; failures become exceptions (never a suspense plug) that can be replayed or ignored; rules can be simulated against sample or recent events before saving; `*.reversed` events reverse the original event's journal.
- **B1 completion (Zoho parity)** — all 27 Zoho account types, journal reference number and notes, clone, bulk post/delete, chart of accounts with balances, journal templates, recurring journals (nightly at 00:30 IST, auto-post or draft; a run into a soft-closed or locked month is saved as a draft), balance and open-items lookups. Checklist: `02-b1-parity.md`.
- **Reports** — trial balance (opening, debit, credit, closing; P&L accounts restart each fiscal year with prior profit in retained earnings) and general ledger with running balance.

## Rules that hold

| Rule                                                                           | Enforced by                                   |
| ------------------------------------------------------------------------------ | --------------------------------------------- |
| A posted journal balances (base too), has ≥ 2 lines and matching header totals | Service check + deferred DB trigger           |
| Posted/reversed journals and their lines never change; only posted → reversed  | DB trigger                                    |
| Nothing posts into a locked period or outside its period's dates               | Service + DB trigger                          |
| Manual entries cannot post into a soft-closed period; automatic ones post late | Service (`is_late_posting = true`)            |
| Journal numbers are gapless per entity and fiscal year, even under concurrency | Counter row locked `FOR UPDATE` in the tx     |
| An organisation sees only its rows                                             | Explicit filters + forced RLS on every table  |
| One event produces at most one journal                                         | Unique index on `(organisation_id, event_id)` |

## API (all need `x-organisation-id`; `x-user-id` is recorded as the actor until auth lands)

Interactive docs: `http://localhost:3006/api-docs` when `API_DOCUMENTATION=true`.

| Method and path                                                                               | Purpose                                                             |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `POST /books/entities`, `GET /books/entities`, `GET /books/entities/:id`                      | Legal entities (create seeds chart, FY, numbering)                  |
| `GET/POST /books/accounts`, `GET/PATCH/DELETE /books/accounts/:id`                            | Chart of accounts (`PATCH` needs `version`)                         |
| `GET/POST /books/fiscal-years`, `GET /books/periods`                                          | Fiscal years and periods                                            |
| `POST /books/periods/:id/soft-close`, `/lock`, `/reopen` (reason required)                    | Period status                                                       |
| `GET/POST /books/journals`, `GET/PUT/DELETE /books/journals/:id`                              | Manual journals (`post: true` saves and posts)                      |
| `POST /books/journals/:id/post`, `POST /books/journals/:id/reverse`                           | Post a draft; reverse a posted journal (returns the reversal)       |
| `POST /books/posting/events`                                                                  | Ingest a domain event (201 processed, 200 repeat)                   |
| `GET/POST /books/posting/rules`, `POST /books/posting/rules/:id/deactivate`                   | Rules; posting the same event type + name creates the next version  |
| `GET /books/posting/rules/:id/journals`, `POST /books/posting/simulate`                       | Last 20 journals of a rule; dry run of a rule or candidate template |
| `GET /books/posting/exceptions`, `POST …/:id/replay` (optional `postingDate`), `…/:id/ignore` | Exception queue                                                     |
| `GET /books/reports/trial-balance`, `GET /books/reports/general-ledger`                       | Reports (`from`, `to`, `entityId`, `accountId`)                     |

Business-rule refusals return 422 with a stable code at the start of `exceptionMessage` (`journal.unbalanced`, `period.locked`, `period.soft_closed`, `account.system`, …); validation errors return 400 with `errors[]`.

## Posting rule template

```json
{
  "eventType": "recon.settlement.matched",
  "name": "Marketplace settlement",
  "conditions": { "data.kind": "marketplace" },
  "effectiveFrom": "2026-04-01",
  "template": {
    "narration": "{{data.platform}} settlement {{data.settlement_id}}",
    "date": "data.payout_date",
    "sourceId": "data.settlement_id",
    "lines": [
      { "account": "bank_clearing", "side": "debit", "amount": "data.net_payout_paise" },
      {
        "foreach": "data.fees",
        "account": "marketplace_fee.{{item.fee_type}}",
        "side": "debit",
        "amount": "item.amount_paise"
      },
      { "account": "input_gst.igst", "side": "debit", "amount": "data.gst_on_fees_paise" },
      {
        "account": "tcs_receivable_gst",
        "side": "debit",
        "amount": "data.tcs_paise",
        "optional": true
      },
      {
        "account": "marketplace_receivable.{{data.platform}}",
        "side": "credit",
        "amount": "data.gross_paise",
        "subLedger": { "kind": "settlement", "id": "data.settlement_id" }
      }
    ]
  }
}
```

- `account` is a system key or a code; `{{path}}` is filled from the event (lower-cased, spaces to `_`). A key falls back to its parent key (`marketplace_receivable.jiomart` → `marketplace_receivable`) when the specific account does not exist.
- `amount` is a path or a list of paths (prefix `-` to subtract), in whole paise. Negative moves the line to the other side; zero drops it; missing fails the event unless `optional`.
- Conditions: `{ "path": value }`, `{ "in": [...] }`, `{ "ne": value }`, `{ "exists": true|false }`. The first matching active rule by priority, effective on the event's date, wins; journals record the rule id and version.
- The default rules of Spec 3 §9 are seeded in B7, when OMS, WMS and Recon event payloads are fixed.

## Running it

```sh
npm run build -w accounting-service
POSTGRES_PASSWORD=… npm run migration:run -w accounting-service      # migration:revert / migration:show
npm test -w accounting-service                                       # unit tests, no database
BOOKS_IT_DATABASE_URL=postgres://user:pass@localhost:5432/oms_books_it npm run test:int -w accounting-service
```

The integration suite drops and recreates the `books` schema in the database it is given and refuses to run as a superuser (RLS would be bypassed). Use a throw-away database owned by a normal role.
