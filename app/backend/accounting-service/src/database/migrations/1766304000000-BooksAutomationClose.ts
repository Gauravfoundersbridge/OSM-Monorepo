import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B7 — automatic postings, close, foreign currency, opening balances, Tally
 * (docs/accounting/23-b7-automation-close.md, Spec 3 §8.3, §9, §10, §11):
 *  - posting_rules.default_key (the §9 default a rule came from), legal_entities.posting_settings
 *    (revenue at dispatch or delivery, recoveries as income or expense reduction), inbox status
 *    `skipped` (a rule that posts nothing);
 *  - invoices: collected_via, external_id, order_ref (OMS orders); credit_notes.external_id;
 *  - foreign currency: exchange_rates; exchange_rate and foreign figures (fc_*) on invoices,
 *    bills, purchase orders, vendor credits and their lines, payments received and made
 *    (with the realised gain or loss) and their applications; fx_revaluations + lines;
 *  - close_checklists + close_items: the month-end checklist per company and period;
 *  - opening_balances + opening_balance_lines: the opening trial balance, bill-wise;
 *  - tally_imports + tally_ledger_map: TallyPrime masters imported, and the name of each
 *    Books account or contact in Tally (for the voucher export).
 * Adds `fx` to the journal_source enum.
 */
export const B7_TABLES = [
  'exchange_rates',
  'fx_revaluations',
  'fx_revaluation_lines',
  'close_checklists',
  'close_items',
  'opening_balances',
  'opening_balance_lines',
  'tally_imports',
  'tally_ledger_map',
] as const;

const INVOICE_SOURCES = ['manual', 'recurring', 'oms', 'sales_order', 'estimate', 'challan'];
const BILL_SOURCES = ['manual', 'purchase_order', 'wms', 'import'];

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const ORG = `
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT`;
const REF = (table: string) => `REFERENCES "books"."${table}" ("id") ON DELETE RESTRICT`;
const RATE = `numeric(18, 8) NOT NULL DEFAULT 1 CHECK ("exchange_rate" > 0)`;

/** Foreign figures: in the document's currency, minor units (cents). Null for INR. */
const FC_DOCS = ['invoices', 'credit_notes', 'bills', 'vendor_credits', 'purchase_orders'];
const FC_LINES = [
  'invoice_lines',
  'credit_note_lines',
  'bill_lines',
  'vendor_credit_lines',
  'purchase_order_lines',
];

export class BooksAutomationClose1766304000000 implements MigrationInterface {
  name = 'BooksAutomationClose1766304000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS 'fx'`);
    await q(`ALTER TYPE "books"."inbox_status" ADD VALUE IF NOT EXISTS 'skipped'`);

    // ---------- automatic postings ----------
    await q(`ALTER TABLE "books"."posting_rules" ADD COLUMN "default_key" varchar(64)`);
    await q(
      `ALTER TABLE "books"."legal_entities" ADD COLUMN "posting_settings" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await q(`
      ALTER TABLE "books"."invoices"
        ADD COLUMN "collected_via" varchar(16),
        ADD COLUMN "external_id" varchar(128),
        ADD COLUMN "order_ref" varchar(64),
        ADD CONSTRAINT "ck_invoices_collected_via"
          CHECK ("collected_via" IS NULL OR "collected_via" IN ('prepaid', 'cod', 'marketplace'))`);
    await q(
      `CREATE UNIQUE INDEX "uq_invoices_external" ON "books"."invoices" ("organisation_id", "entity_id", "source", "external_id") WHERE "external_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_invoices_order_ref" ON "books"."invoices" ("organisation_id", "entity_id", "order_ref") WHERE "order_ref" IS NOT NULL`,
    );
    // Opening balances (B7) open invoices and bills with source `opening`.
    await q(`ALTER TABLE "books"."invoices" DROP CONSTRAINT "ck_invoices_source"`);
    await q(`ALTER TABLE "books"."invoices" ADD CONSTRAINT "ck_invoices_source"
      CHECK ("source" IN (${INVOICE_SOURCES.map((x) => `'${x}'`).join(', ')}, 'opening'))`);
    await q(`ALTER TABLE "books"."bills" DROP CONSTRAINT "ck_bills_source"`);
    await q(`ALTER TABLE "books"."bills" ADD CONSTRAINT "ck_bills_source"
      CHECK ("source" IN (${BILL_SOURCES.map((x) => `'${x}'`).join(', ')}, 'opening'))`);
    await q(`ALTER TABLE "books"."credit_notes" ADD COLUMN "external_id" varchar(128)`);
    await q(
      `CREATE UNIQUE INDEX "uq_credit_notes_external" ON "books"."credit_notes" ("organisation_id", "entity_id", "external_id") WHERE "external_id" IS NOT NULL`,
    );

    // ---------- foreign currency ----------
    await q(`
      CREATE TABLE "books"."exchange_rates" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "currency" char(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$' AND "currency" <> 'INR'),
        "rate_date" date NOT NULL,
        "rate" numeric(18, 8) NOT NULL CHECK ("rate" > 0),
        "source" varchar(16) NOT NULL DEFAULT 'manual' CHECK ("source" IN ('manual', 'rbi')),${AUDIT},
        CONSTRAINT "uq_exchange_rates_day" UNIQUE ("organisation_id", "currency", "rate_date"))`);
    for (const table of FC_DOCS)
      await q(`
        ALTER TABLE "books"."${table}"
          ADD COLUMN "exchange_rate" ${RATE},
          ADD COLUMN "fc_total_paise" bigint,
          ADD COLUMN "fc_balance_paise" bigint`);
    for (const table of FC_LINES)
      await q(`
        ALTER TABLE "books"."${table}"
          ADD COLUMN "fc_unit_price_paise" bigint,
          ADD COLUMN "fc_amount_paise" bigint`);
    for (const table of ['payments_received', 'payments_made'])
      await q(`
        ALTER TABLE "books"."${table}"
          ADD COLUMN "currency" char(3) NOT NULL DEFAULT 'INR',
          ADD COLUMN "exchange_rate" ${RATE},
          ADD COLUMN "fc_amount_paise" bigint,
          ADD COLUMN "fx_gain_paise" bigint NOT NULL DEFAULT 0`);
    for (const table of ['receivable_applications', 'payable_applications'])
      await q(`ALTER TABLE "books"."${table}" ADD COLUMN "fc_amount_paise" bigint`);

    await q(`
      CREATE TABLE "books"."fx_revaluations" (${ORG},
        "as_of" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'posted',
        "rates" jsonb NOT NULL,
        "difference_paise" bigint NOT NULL,
        "journal_id" uuid ${REF('journals')},
        "reversal_journal_id" uuid ${REF('journals')},
        "undone_reason" text,${AUDIT},
        CONSTRAINT "ck_fx_revaluations_status" CHECK ("status" IN ('posted', 'undone')))`);
    await q(
      `CREATE UNIQUE INDEX "uq_fx_revaluations_as_of" ON "books"."fx_revaluations" ("organisation_id", "entity_id", "as_of") WHERE "status" = 'posted'`,
    );
    await q(`
      CREATE TABLE "books"."fx_revaluation_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "revaluation_id" uuid NOT NULL ${REF('fx_revaluations')},
        "doc_kind" varchar(8) NOT NULL CHECK ("doc_kind" IN ('invoice', 'bill')),
        "doc_id" uuid NOT NULL,
        "doc_no" varchar(64),
        "party_id" uuid NOT NULL ${REF('contacts')},
        "account_id" uuid NOT NULL ${REF('accounts')},
        "currency" char(3) NOT NULL,
        "fc_balance_paise" bigint NOT NULL,
        "rate" numeric(18, 8) NOT NULL,
        "carried_paise" bigint NOT NULL,
        "revalued_paise" bigint NOT NULL,
        "difference_paise" bigint NOT NULL)`);

    // ---------- period close ----------
    await q(`
      CREATE TABLE "books"."close_checklists" (${ORG},
        "period_id" uuid NOT NULL ${REF('periods')},
        "notes" text,${AUDIT},
        CONSTRAINT "uq_close_checklists_period" UNIQUE ("organisation_id", "entity_id", "period_id"))`);
    await q(`
      CREATE TABLE "books"."close_items" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "checklist_id" uuid NOT NULL ${REF('close_checklists')},
        "key" varchar(48) NOT NULL,
        "owner" varchar(128),
        "status" varchar(16) NOT NULL DEFAULT 'open',
        "note" text,
        "done_by" varchar(128),
        "done_at" timestamptz,${AUDIT},
        CONSTRAINT "ck_close_items_status" CHECK ("status" IN ('open', 'done', 'not_applicable')),
        CONSTRAINT "uq_close_items_key" UNIQUE ("checklist_id", "key"))`);

    // ---------- opening balances ----------
    await q(`
      CREATE TABLE "books"."opening_balances" (${ORG},
        "kind" varchar(12) NOT NULL DEFAULT 'opening',
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "as_of" date NOT NULL,
        "source" varchar(12) NOT NULL DEFAULT 'manual',
        "file_name" varchar(200),
        "notes" text,
        "journal_id" uuid ${REF('journals')},
        "posted_at" timestamptz,
        "posted_by" varchar(128),${AUDIT},
        CONSTRAINT "ck_opening_balances_kind" CHECK ("kind" IN ('opening', 'correction')),
        CONSTRAINT "ck_opening_balances_status" CHECK ("status" IN ('draft', 'posted')),
        CONSTRAINT "ck_opening_balances_source" CHECK ("source" IN ('manual', 'csv', 'tally')))`);
    await q(`
      CREATE TABLE "books"."opening_balance_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "opening_id" uuid NOT NULL ${REF('opening_balances')},
        "line_no" integer NOT NULL,
        "account_id" uuid NOT NULL ${REF('accounts')},
        "debit_paise" bigint NOT NULL DEFAULT 0 CHECK ("debit_paise" >= 0),
        "credit_paise" bigint NOT NULL DEFAULT 0 CHECK ("credit_paise" >= 0),
        "party_id" uuid ${REF('contacts')},
        "doc_kind" varchar(8),
        "doc_no" varchar(64),
        "doc_date" date,
        "due_date" date,
        "doc_id" uuid,
        "description" text,
        CONSTRAINT "ck_opening_lines_one_side" CHECK (("debit_paise" = 0) <> ("credit_paise" = 0)),
        CONSTRAINT "ck_opening_lines_doc" CHECK ("doc_kind" IS NULL OR ("doc_kind" IN ('invoice', 'bill') AND "party_id" IS NOT NULL AND "doc_no" IS NOT NULL AND "doc_date" IS NOT NULL)))`);

    // ---------- Tally ----------
    await q(`
      CREATE TABLE "books"."tally_imports" (${ORG},
        "file_name" varchar(200),
        "company_name" varchar(200),
        "status" varchar(12) NOT NULL DEFAULT 'parsed',
        "groups" jsonb NOT NULL,
        "ledgers" jsonb NOT NULL,
        "summary" jsonb NOT NULL,
        "opening_id" uuid ${REF('opening_balances')},
        "committed_at" timestamptz,
        "committed_by" varchar(128),${AUDIT},
        CONSTRAINT "ck_tally_imports_status" CHECK ("status" IN ('parsed', 'committed')))`);
    await q(`
      CREATE TABLE "books"."tally_ledger_map" (${ORG},
        "tally_name" varchar(200) NOT NULL,
        "tally_parent" varchar(200),
        "account_id" uuid ${REF('accounts')},
        "contact_id" uuid ${REF('contacts')},${AUDIT},
        CONSTRAINT "ck_tally_ledger_map_target" CHECK ("account_id" IS NOT NULL OR "contact_id" IS NOT NULL))`);
    await q(
      `CREATE UNIQUE INDEX "uq_tally_ledger_map_name" ON "books"."tally_ledger_map" ("organisation_id", "entity_id", lower("tally_name"))`,
    );

    for (const table of B7_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    for (const table of [...B7_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
    for (const table of ['receivable_applications', 'payable_applications'])
      await q(`ALTER TABLE "books"."${table}" DROP COLUMN "fc_amount_paise"`);
    for (const table of ['payments_received', 'payments_made'])
      await q(`
        ALTER TABLE "books"."${table}"
          DROP COLUMN "currency", DROP COLUMN "exchange_rate",
          DROP COLUMN "fc_amount_paise", DROP COLUMN "fx_gain_paise"`);
    for (const table of FC_LINES)
      await q(
        `ALTER TABLE "books"."${table}" DROP COLUMN "fc_unit_price_paise", DROP COLUMN "fc_amount_paise"`,
      );
    for (const table of FC_DOCS)
      await q(`
        ALTER TABLE "books"."${table}"
          DROP COLUMN "exchange_rate", DROP COLUMN "fc_total_paise", DROP COLUMN "fc_balance_paise"`);
    await q(`ALTER TABLE "books"."invoices" DROP CONSTRAINT "ck_invoices_source"`);
    await q(`ALTER TABLE "books"."invoices" ADD CONSTRAINT "ck_invoices_source"
      CHECK ("source" IN (${INVOICE_SOURCES.map((x) => `'${x}'`).join(', ')}))`);
    await q(`ALTER TABLE "books"."bills" DROP CONSTRAINT "ck_bills_source"`);
    await q(`ALTER TABLE "books"."bills" ADD CONSTRAINT "ck_bills_source"
      CHECK ("source" IN (${BILL_SOURCES.map((x) => `'${x}'`).join(', ')}))`);
    await q(`DROP INDEX "books"."uq_credit_notes_external"`);
    await q(`ALTER TABLE "books"."credit_notes" DROP COLUMN "external_id"`);
    await q(`DROP INDEX "books"."ix_invoices_order_ref"`);
    await q(`DROP INDEX "books"."uq_invoices_external"`);
    await q(`
      ALTER TABLE "books"."invoices"
        DROP CONSTRAINT "ck_invoices_collected_via",
        DROP COLUMN "collected_via", DROP COLUMN "external_id", DROP COLUMN "order_ref"`);
    await q(`ALTER TABLE "books"."legal_entities" DROP COLUMN "posting_settings"`);
    await q(`ALTER TABLE "books"."posting_rules" DROP COLUMN "default_key"`);
    // Enum values `fx` and `skipped` stay: Postgres cannot drop one value, and they are
    // harmless once nothing uses them (the B6 migration shows the rebuild if ever needed).
  }
}
