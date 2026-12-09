import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B1 completion (Zoho Books parity for the ledger; docs/accounting/02-b1-parity.md):
 *  - Zoho's remaining account types (payment clearing, intangible and non-current assets,
 *    deferred tax, other and non-current liabilities);
 *  - journal reference number and notes;
 *  - journal templates;
 *  - recurring profiles (journals now; invoices, bills and expenses reuse it later) and
 *    their run log.
 *
 * The scheduler finds due profiles across organisations through a read-only policy that
 * applies only while `app.scheduler_scan = 'on'` (set by the scheduler's own transaction);
 * each profile then runs inside its organisation's normal context.
 */
export const NEW_ACCOUNT_TYPES = [
  'payment_clearing',
  'intangible_asset',
  'non_current_asset',
  'deferred_tax_asset',
  'other_liability',
  'non_current_liability',
  'deferred_tax_liability',
] as const;

const NEW_TABLES = ['journal_templates', 'recurring_profiles', 'recurring_runs'] as const;

export class BooksLedgerParity1765353600000 implements MigrationInterface {
  name = 'BooksLedgerParity1765353600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    for (const value of NEW_ACCOUNT_TYPES)
      await q(`ALTER TYPE "books"."account_type" ADD VALUE IF NOT EXISTS '${value}'`);

    await q(`ALTER TABLE "books"."journals" ADD COLUMN "reference_no" varchar(64)`);
    await q(`ALTER TABLE "books"."journals" ADD COLUMN "notes" text`);
    await q(
      `CREATE INDEX "ix_journals_reference" ON "books"."journals" ("organisation_id", "entity_id", "reference_no") WHERE "reference_no" IS NOT NULL`,
    );

    await q(`
      CREATE TABLE "books"."journal_templates" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "name" varchar(120) NOT NULL,
        "narration" text,
        "reference_no" varchar(64),
        "notes" text,
        "type" "books"."journal_type" NOT NULL DEFAULT 'journal',
        "lines" jsonb NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_journal_templates" PRIMARY KEY ("id"),
        CONSTRAINT "ck_journal_templates_lines" CHECK (jsonb_typeof("lines") = 'array' AND jsonb_array_length("lines") >= 2)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_journal_templates_name" ON "books"."journal_templates" ("organisation_id", "entity_id", lower("name"))`,
    );

    await q(`
      CREATE TYPE "books"."recurring_frequency" AS ENUM ('daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly')`);
    await q(
      `CREATE TYPE "books"."recurring_status" AS ENUM ('active', 'paused', 'stopped', 'completed')`,
    );
    await q(`
      CREATE TABLE "books"."recurring_profiles" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "kind" varchar(16) NOT NULL DEFAULT 'journal',
        "name" varchar(120) NOT NULL,
        "template" jsonb NOT NULL,
        "frequency" "books"."recurring_frequency" NOT NULL,
        "every" smallint NOT NULL DEFAULT 1,
        "start_date" date NOT NULL,
        "end_date" date,
        "next_run_date" date,
        "last_run_date" date,
        "runs_count" integer NOT NULL DEFAULT 0,
        "auto_post" boolean NOT NULL DEFAULT false,
        "status" "books"."recurring_status" NOT NULL DEFAULT 'active',
        "last_error" text,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_recurring_profiles" PRIMARY KEY ("id"),
        CONSTRAINT "ck_recurring_profiles_kind" CHECK ("kind" IN ('journal')),
        CONSTRAINT "ck_recurring_profiles_every" CHECK ("every" BETWEEN 1 AND 36),
        CONSTRAINT "ck_recurring_profiles_range" CHECK ("end_date" IS NULL OR "end_date" >= "start_date")
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_recurring_profiles_name" ON "books"."recurring_profiles" ("organisation_id", "entity_id", lower("name"))`,
    );
    await q(
      `CREATE INDEX "ix_recurring_profiles_due" ON "books"."recurring_profiles" ("next_run_date") WHERE "status" = 'active'`,
    );
    await q(`
      CREATE TABLE "books"."recurring_runs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "profile_id" uuid NOT NULL REFERENCES "books"."recurring_profiles" ("id") ON DELETE CASCADE,
        "run_date" date NOT NULL,
        "outcome" varchar(16) NOT NULL,
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE SET NULL,
        "message" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_recurring_runs" PRIMARY KEY ("id"),
        CONSTRAINT "ck_recurring_runs_outcome" CHECK ("outcome" IN ('posted', 'draft', 'failed'))
      )`);
    // One journal per profile per date, even if two schedulers run at once.
    await q(
      `CREATE UNIQUE INDEX "uq_recurring_runs_once" ON "books"."recurring_runs" ("profile_id", "run_date") WHERE "outcome" <> 'failed'`,
    );

    for (const table of NEW_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
    await q(`
      CREATE POLICY "scheduler_scan" ON "books"."recurring_profiles" FOR SELECT
        USING (current_setting('app.scheduler_scan', true) = 'on')`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    for (const table of [...NEW_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
    await q(`DROP TYPE "books"."recurring_status"`);
    await q(`DROP TYPE "books"."recurring_frequency"`);
    await q(`DROP INDEX "books"."ix_journals_reference"`);
    await q(`ALTER TABLE "books"."journals" DROP COLUMN "notes"`);
    await q(`ALTER TABLE "books"."journals" DROP COLUMN "reference_no"`);
    // Postgres cannot drop enum values: rebuild the type without them (fails, as it should,
    // if any account still uses one of the new types).
    await q(`ALTER TYPE "books"."account_type" RENAME TO "account_type_b1"`);
    await q(`
      CREATE TYPE "books"."account_type" AS ENUM (
        'bank', 'cash', 'accounts_receivable', 'other_current_asset', 'stock', 'fixed_asset',
        'other_asset', 'input_tax', 'accounts_payable', 'credit_card', 'other_current_liability',
        'long_term_liability', 'output_tax', 'tds_payable', 'equity', 'income', 'other_income',
        'cost_of_goods_sold', 'expense', 'other_expense'
      )`);
    await q(
      `ALTER TABLE "books"."accounts" ALTER COLUMN "account_type" TYPE "books"."account_type" USING "account_type"::text::"books"."account_type"`,
    );
    await q(`DROP TYPE "books"."account_type_b1"`);
  }
}
