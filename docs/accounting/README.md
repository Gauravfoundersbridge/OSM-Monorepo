# Accounting (Books) — plan and decisions

Handoff for new sessions: [`PROGRESS.md`](PROGRESS.md) (where we are, next steps) and [`NOTES.md`](NOTES.md) (how it works, setup, gotchas). Phase notes: [`01-ledger-core.md`](01-ledger-core.md) (B1 API), [`02-b1-parity.md`](02-b1-parity.md) (Zoho parity), [`03-b1-screens.md`](03-b1-screens.md) (B1 screens), [`04-b2-tax.md`](04-b2-tax.md) (B2 tax engine), [`05-b2-screens.md`](05-b2-screens.md) (B2 screens), [`06-b3a-contacts-items.md`](06-b3a-contacts-items.md) (B3a contacts and items), [`07-b3a-screens.md`](07-b3a-screens.md) (B3a screens), [`08-b3b-invoices.md`](08-b3b-invoices.md) (B3b invoices), [`09-b3b-screens.md`](09-b3b-screens.md) (B3b screens).

Module spec: **D2C OS Build Spec 3 — Books: Accounting** (client document, 7 Dec 2026), on top of Spec 0 (Platform Foundation). Reference product: Zoho Books, India edition. Service: `accounting-service` (port 3006). Owner: Satyam.

## Build plan

Follows Spec 3 §18, adapted to this repo's service architecture. Each phase ships its backend with tests; screens in `platform-web` `/accounting` follow each backend phase.

| Phase | Scope                                                                                                                                                                                           | Status                                  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| B0    | Foundation inside accounting-service: `books` schema, migrations, organisation context + row-level security, paise money, gapless numbering, Books-local legal entities                         | **Done** (9 Dec)                        |
| B1    | Ledger core: D2C chart of accounts, balanced immutable journals, periods and locks, posting engine (versioned rules, exceptions, replay, simulation), trial balance and general ledger          | **Done** (9 Dec)                        |
| B2    | Tax engine: GST (intra/inter, B2B/B2C, SEZ, export with/without LUT, RCM, cess), TDS with thresholds and certificates, TCS 206C(1H), versioned rate tables, unit-test suite for Founders Bridge | **Done** (10 Dec)                       |
| B3    | Sales: contacts and items, invoices (manual and OMS-sourced), credit notes, payments received, estimates, sales orders, challans, recurring, reminders, statements, PDFs                        | **Done** (10 Dec, PRs #11–#20)          |
| B4    | Purchases: POs, bills with three-way match and landed cost, vendor credits, expenses, payments made, payment runs with bank files, TDS deduction, documents inbox (OCR)                         | Backend built (10 Dec); OCR inbox later |
| B5    | Banking: accounts, statement parsers (HDFC, ICICI first), rules, matching, reconciliation, transfers, loans                                                                                     | **Done** (13 Dec)                       |
| B6    | GST outputs: `GstAdapter` (mock until a GSP is chosen), e-invoice, e-way bill, GSTR-1 JSON, GSTR-3B workings, 2B reconciliation, ITC register, RCM, TDS challans and 26Q, 26AS                  |                                         |
| B7    | Automatic postings: every Spec 3 §9 default rule against fixture events, control tie-outs, close checklist, FX revaluation, opening balances, Tally import/export                               |                                         |
| B8    | Report catalogue (§16), auditor pack, acceptance scenarios (§17), 10-million-line performance test, parity sign-off                                                                             |                                         |

## Decisions (record of where the build differs from the spec text)

**ADR-B001 — Books-local masters until a masters service exists.** Spec 0 puts legal entities, GST registrations, parties and items in a shared masters module; this repo has none yet. Books owns `books.legal_entities` now (and will own GST registrations, contacts and items in B2/B3) behind service methods, so they can move to a masters service later without changing ledger code.

**ADR-B002 — Repo stack, not the Spec 0 stack.** The repo's approved architecture (CLAUDE.md) is independent NestJS services with TypeORM, class-validator and HTTP/Bull between services. Spec concepts are translated: Prisma → hand-written TypeORM migrations; Zod → class-validator DTOs; in-process interfaces (`LedgerCommand`, `TaxService`) → services inside accounting-service, exposed to other modules over HTTP and Bull in step 3; outbox events → `POST /books/posting/events` now, a Bull consumer in step 3, with the same envelope (`DomainEvent` in `@oms/shared-types`).

**ADR-B003 — Tenant isolation.** Tenant is `organisation_id`, from the `x-organisation-id` header until auth (B-14) puts it in the token, as in order-management. Every `books.*` table also has a FORCEd row-level-security policy on `app.organisation_id`, which `OrgContext` sets per transaction; services still filter explicitly. RLS does not apply to superusers: the local Docker `oms` user is a superuser, so production and the integration tests must use a non-superuser role.

**ADR-B004 — Money in paise.** Books stores money as `bigint` paise (Spec 0 §7) and exposes integer `…Paise` fields in the API. Order-management stores `numeric(12,2)` rupees; events crossing into Books must carry paise (convert at the sender).

**ADR-B005 — Ledger guarantees in the database.** Balance (deferred constraint trigger at commit), immutability of posted/reversed journals and their lines, no posting into locked periods or outside a period's dates, and journal-line entity/date consistency are enforced by triggers and composite foreign keys, not only by service code.

**ADR-B006 — Own schema and migrations table.** Everything is in schema `books`; migrations are tracked in `books_typeorm_migrations`, so accounting and order-management migrations never interfere in the shared `oms` database.

**ADR-B008 — Branches per phase.** Each phase is built on its own branch cut from `satyam-feat` (`satyam-books-b1-be`, `satyam-books-b1-fe`, …), reviewed and merged back into `satyam-feat`; `satyam-feat` then goes to `development` by PR.

**ADR-B009 — Scheduler scan policy.** The nightly recurring-journal job must find due profiles across organisations, which forced RLS forbids. A second, read-only policy on `books.recurring_profiles` applies only while the job's transaction sets `app.scheduler_scan = 'on'`; every profile is then run inside its own organisation's context. Turn the job off per environment with `BOOKS_SCHEDULER_ENABLED=false`.

**ADR-B007 — Partitioning deferred to B8.** Spec 3 §10 partitions `journals`/`journal_lines` by month. Lines already carry `journal_date` for it; the partitioning migration lands with the performance test in B8, when volumes justify the constraints it imposes.

**ADR-B010 — Tax law in code, company choices in data.** Section rates, limits and thresholds are versioned tables in `src/tax/rules` (a row per change, with `from`/`to` dates and the legal basis), reviewed in PRs and unit-tested (Spec 3 §11: Founders Bridge reviews before release). A company's GSTINs, its list of GST rates (also versioned by date), TDS certificates and deductor settings are database rows. Rates the spec quotes that the law has since changed are kept by date; see `04-b2-tax.md`.

**ADR-B011 — B3 in five parts.** Sales is built as B3a contacts and items, B3b invoices, B3c payments received and credit notes, B3d estimates, sales orders, delivery challans and recurring invoices, B3e statements, reminders, PDFs, sending and import/export. Each part is backend then screens, on its own branches. OMS-sourced invoices wait for module interlinking (B7); IRN and e-way bills for B6; payment links for a gateway decision. Contacts and items carry `externalRefs` (ids in other modules) so linking needs no change to their tables.

**ADR-B012 — Receivable applications.** Spec 3 talks about payments "applied" to invoices. B3c records every use of a customer credit as a row in `receivable_applications`; the uses are payment → invoice, credit note → invoice, refunds and write-offs.

- Each row points to the journal that booked it, or to none when the move sat inside the payment's or credit note's own journal.
- Undo writes the opposite journal. Voiding reverses every journal of the document.
- So the ledger's open items and the document balances always agree, and the integration test checks this after every step.
- Spare payment money is a Customer advance (liability). Spare credit-note credit stays in Accounts receivable as the note's own open item.

**ADR-B013 — Documents before the invoice.** Estimates, sales orders and delivery challans share one table (`sales_documents`, `kind` decides the rules) and write no journals. They become invoices through `InvoicesService.createIn`, so invoice rules stay in one place. Invoice lines keep `source_line_id`, and how much of an order or challan is invoiced is always calculated from invoices that are not void. Recurring invoices are schedules that make ordinary invoices (draft, or posted with a draft fallback), one per run date.

**ADR-B014 — Documents and messages without new infrastructure.** PDFs are drawn by pdfmake in the service (no browser in the container) and CSV is read by papaparse; both are MIT, maintained and free of known vulnerabilities, and ExcelJS was turned down for its vulnerable zip reader, so "Excel" is CSV. Email and WhatsApp go through Books' own outbox (`outbound_messages`) and a replaceable `MessageSender`, because the platform notification service does not deliver yet; until it does, messages stay queued and nothing is marked sent. Reminders are rules relative to the due date, logged once per invoice and rule.

**ADR-B015 — Purchases the Zoho Books way, with keys for the warehouse.** Books owns purchase orders, goods received and bills (lead decision); the warehouse links in by keys (`externalRefs`, `wms.skuId`) and an idempotent goods-receipt endpoint (`source` + `externalId`), documented as a contract in `16-b4-purchases.md`. Unlike Zoho, a goods receipt posts (Dr Inventory, Cr GRNI) and the bill clears GRNI at the received cost with differences to purchase price variance, so "received, not billed" is a ledger balance and warehouse receipts post the same way. A three-way match difference refuses the bill unless it is posted accepting the difference with a note. TDS is computed on the taxable value and recorded through the B2 engine inside the bill's transaction. Payment runs record maker and approver; bank files are a generic CSV until the client's banks are known.

**ADR-B016 — Banking: clearings beside the ledger, rules that only suggest.** Posted journal lines never change (ADR-B005), so "seen by the bank" and "reconciled" are rows in `bank_clearings` (one per journal line), not flags on the lines. The opening balance of a bank account is a journal against Opening balance adjustments plus a completed opening reconciliation, so every later reconciliation starts from it. A reconciliation completes only at a zero difference and locks what it covered; only the latest can be undone, with a reason. Rules never post by themselves: they suggest (confidence 0.9) and a person confirms, one line or in bulk. Unmatching reverses only journals the bank line created; payments and expenses it recorded stay as documents. Only the last 4 digits of an account number are stored. Statements are CSV only for now (HDFC, ICICI and a generic mapping, from the banks' published layouts, lead decision 13 Dec); account-aggregator feeds wait for a TSP. Credit-card statements are entered as the amount owed and converted. An expense recorded from a bank line is not rounded to the rupee.

**ADR-B017 — Books in the platform design, as Warehouse's twin.** Books' screens use the client design the team adopted on 14 Dec (Orders and Warehouse): the same card sidebar with collapsible groups and icon rail, context bar, breadcrumb, pill controls, dotted status pills and KPI tiles, with Warehouse's class names. Colours come only from the platform tokens, declared with zero weight (`:where(:root)`) so the shared theme, dark mode included, overrides them after the merge. No CSS library and no web fonts (Inter/system), and everything stays scoped under `.accounting`. Books keeps its own frame until it is mounted in the platform shell; `20-books-design.md` lists what the shell merge needs.

## Open questions

1. Which GSP (ClearTax, Masters India, IRIS) and which account-aggregator TSP? Needed by B5/B6; mocks until then.
2. ~~New dependencies for B3e~~ — decided: pdfmake and papaparse (ADR-B014).
3. Approval chains and permissions: Spec 3 relies on platform approval chains and permission codes; auth (B-14) has neither yet. Books will add `@RequirePermission` checks once tokens carry permissions; until then manual entries into soft-closed periods are simply refused.
4. Who sends `occurred_at` business dates: confirm OMS/WMS/Recon events carry the document date (`invoice_date`) explicitly; rules fall back to `occurred_at` in India time.
5. CA / Founders Bridge to confirm the tax rule tables (`04-b2-tax.md`, "Law changes after the spec was written"): B2C-large ₹1 lakh, GST TCS 0.5%, 206C(1H) and 206AB omitted from Apr 2025, 2025 TDS limits, 40% GST slab.
