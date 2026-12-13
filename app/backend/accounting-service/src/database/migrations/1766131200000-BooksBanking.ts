import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B5 — banking (docs/accounting/18-b5-banking.md, Spec 3 §7 "Screens: banking").
 *  - banking_settings: match tolerance (₹2) and date window (3 days) per company;
 *  - bank_accounts: a bank, cash, credit card or wallet account, linked to its ledger account,
 *    with its opening balance (journal against "Opening balance adjustments");
 *  - bank_statement_imports: one row per uploaded statement (import log);
 *  - bank_rules: ordered conditions on narration / amount / direction → a suggested action;
 *  - bank_reconciliations: statement period and closing balance, ticked book entries, completed
 *    when the difference is zero; the first one of each account is the opening balance;
 *  - bank_transactions: statement lines, never deleted, unique per account on a fingerprint
 *    (duplicates rejected), with what was done to each (matched, categorised, transfer, excluded);
 *  - bank_clearings: which ledger lines on the bank account were cleared by which bank line and
 *    in which reconciliation (journal lines themselves never change once posted);
 *  - loans + loan_installments: EMI schedules split into principal and interest;
 *  - bank_action_log: every action with the suggestions that were shown (Spec 3: for the
 *    matching model later).
 * Adds `bank` to the journal_source enum.
 */
/** In creation order (tables point only to earlier ones); `down` drops them in reverse. */
export const BANKING_TABLES = [
  'banking_settings',
  'bank_accounts',
  'bank_statement_imports',
  'bank_rules',
  'bank_reconciliations',
  'bank_transactions',
  'bank_clearings',
  'loans',
  'loan_installments',
  'bank_action_log',
] as const;

export const NEW_JOURNAL_SOURCES = ['bank'] as const;
const OLD_JOURNAL_SOURCES = [
  'manual',
  'automatic',
  'reversal',
  'opening',
  'invoice',
  'bill',
  'payment',
  'receipt',
  'recurring',
  'credit_note',
  'vendor_credit',
  'expense',
  'purchase_receive',
];

export const BANK_ACCOUNT_TYPES = [
  'current',
  'savings',
  'od',
  'cash_credit',
  'cash',
  'credit_card',
  'wallet',
  'gateway_nodal',
] as const;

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
const list = (values: readonly string[]) => `(${values.map((v) => `'${v}'`).join(', ')})`;

export class BooksBanking1766131200000 implements MigrationInterface {
  name = 'BooksBanking1766131200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    for (const s of NEW_JOURNAL_SOURCES)
      await q(`ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS '${s}'`);

    await q(`
      CREATE TABLE "books"."banking_settings" (${ORG},
        "amount_tolerance_paise" integer NOT NULL DEFAULT 200,
        "date_window_days" integer NOT NULL DEFAULT 3,${AUDIT},
        CONSTRAINT "uq_banking_settings_entity" UNIQUE ("organisation_id", "entity_id"),
        CONSTRAINT "ck_banking_settings_values" CHECK ("amount_tolerance_paise" BETWEEN 0 AND 100000 AND "date_window_days" BETWEEN 0 AND 31))`);

    await q(`
      CREATE TABLE "books"."bank_accounts" (${ORG},
        "account_id" uuid NOT NULL ${REF('accounts')},
        "name" varchar(120) NOT NULL,
        "bank_name" varchar(120),
        "account_no_last4" char(4),
        "ifsc" char(11),
        "type" varchar(16) NOT NULL,
        "currency" char(3) NOT NULL DEFAULT 'INR',
        "statement_parser" varchar(16) NOT NULL DEFAULT 'generic',
        "csv_mapping" jsonb,
        "opening_balance_paise" bigint NOT NULL DEFAULT 0,
        "opening_date" date,
        "opening_journal_id" uuid ${REF('journals')},
        "last_import_at" timestamptz,
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "uq_bank_accounts_ledger" UNIQUE ("organisation_id", "account_id"),
        CONSTRAINT "ck_bank_accounts_type" CHECK ("type" IN ${list(BANK_ACCOUNT_TYPES)}),
        CONSTRAINT "ck_bank_accounts_parser" CHECK ("statement_parser" IN ('generic', 'hdfc', 'icici')),
        CONSTRAINT "ck_bank_accounts_details" CHECK (
          ("account_no_last4" IS NULL OR "account_no_last4" ~ '^[0-9]{4}$')
          AND ("ifsc" IS NULL OR "ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$')))`);

    await q(`
      CREATE TABLE "books"."bank_statement_imports" (${ORG},
        "bank_account_id" uuid NOT NULL ${REF('bank_accounts')},
        "file_name" varchar(255) NOT NULL,
        "parser" varchar(16) NOT NULL,
        "rows_total" integer NOT NULL DEFAULT 0,
        "rows_imported" integer NOT NULL DEFAULT 0,
        "rows_duplicate" integer NOT NULL DEFAULT 0,
        "rows_skipped" integer NOT NULL DEFAULT 0,
        "statement_from" date,
        "statement_to" date,
        "closing_balance_paise" bigint,
        "problems" jsonb NOT NULL DEFAULT '[]'::jsonb,${AUDIT})`);

    await q(`
      CREATE TABLE "books"."bank_rules" (${ORG},
        "bank_account_id" uuid ${REF('bank_accounts')},
        "name" varchar(120) NOT NULL,
        "priority" integer NOT NULL DEFAULT 100,
        "direction" varchar(8) NOT NULL DEFAULT 'any',
        "conditions" jsonb NOT NULL,
        "action" jsonb NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "ck_bank_rules_direction" CHECK ("direction" IN ('any', 'debit', 'credit')))`);

    await q(`
      CREATE TABLE "books"."bank_reconciliations" (${ORG},
        "bank_account_id" uuid NOT NULL ${REF('bank_accounts')},
        "period_start" date NOT NULL,
        "period_end" date NOT NULL,
        "statement_closing_paise" bigint NOT NULL,
        "cleared_paise" bigint NOT NULL DEFAULT 0,
        "books_closing_paise" bigint NOT NULL DEFAULT 0,
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "is_opening" boolean NOT NULL DEFAULT false,
        "ticked" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "completed_by" varchar(128),
        "completed_at" timestamptz,
        "undone_by" varchar(128),
        "undone_at" timestamptz,
        "undo_reason" text,${AUDIT},
        CONSTRAINT "ck_bank_reconciliations_status" CHECK ("status" IN ('draft', 'completed', 'undone')),
        CONSTRAINT "ck_bank_reconciliations_period" CHECK ("period_start" <= "period_end"))`);
    await q(`
      CREATE UNIQUE INDEX "uq_bank_reconciliations_draft" ON "books"."bank_reconciliations" ("bank_account_id")
        WHERE "status" = 'draft'`);

    await q(`
      CREATE TABLE "books"."bank_transactions" (${ORG},
        "bank_account_id" uuid NOT NULL ${REF('bank_accounts')},
        "txn_date" date NOT NULL,
        "value_date" date,
        "narration" text NOT NULL DEFAULT '',
        "reference" varchar(64),
        "debit_paise" bigint NOT NULL DEFAULT 0,
        "credit_paise" bigint NOT NULL DEFAULT 0,
        "balance_paise" bigint,
        "source" varchar(8) NOT NULL,
        "import_id" uuid ${REF('bank_statement_imports')},
        "fingerprint" varchar(64) NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'uncategorised',
        "action" varchar(24),
        "created_journal_id" uuid ${REF('journals')},
        "document_kind" varchar(24),
        "document_id" uuid,
        "rule_id" uuid ${REF('bank_rules')},
        "transfer_txn_id" uuid ${REF('bank_transactions')},
        "exclude_reason" text,
        "notes" text,
        "reconciliation_id" uuid ${REF('bank_reconciliations')},
        "reconciled_at" timestamptz,${AUDIT},
        CONSTRAINT "uq_bank_transactions_fingerprint" UNIQUE ("bank_account_id", "fingerprint"),
        CONSTRAINT "ck_bank_transactions_amount" CHECK (
          ("debit_paise" > 0 AND "credit_paise" = 0) OR ("credit_paise" > 0 AND "debit_paise" = 0)),
        CONSTRAINT "ck_bank_transactions_source" CHECK ("source" IN ('import', 'manual')),
        CONSTRAINT "ck_bank_transactions_status" CHECK ("status" IN ('uncategorised', 'matched', 'categorised', 'excluded', 'transfer')),
        CONSTRAINT "ck_bank_transactions_excluded" CHECK ("status" <> 'excluded' OR "exclude_reason" IS NOT NULL))`);
    await q(`
      CREATE INDEX "ix_bank_transactions_status" ON "books"."bank_transactions" ("bank_account_id", "status", "txn_date")`);

    await q(`
      CREATE TABLE "books"."bank_clearings" (${ORG},
        "bank_account_id" uuid NOT NULL ${REF('bank_accounts')},
        "journal_line_id" uuid NOT NULL ${REF('journal_lines')},
        "amount_paise" bigint NOT NULL,
        "bank_transaction_id" uuid ${REF('bank_transactions')},
        "reconciliation_id" uuid ${REF('bank_reconciliations')},
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_bank_clearings_line" UNIQUE ("journal_line_id"),
        CONSTRAINT "ck_bank_clearings_link" CHECK ("bank_transaction_id" IS NOT NULL OR "reconciliation_id" IS NOT NULL))`);

    await q(`
      CREATE TABLE "books"."loans" (${ORG},
        "name" varchar(120) NOT NULL,
        "lender" varchar(120),
        "loan_account_id" uuid NOT NULL ${REF('accounts')},
        "interest_account_id" uuid NOT NULL ${REF('accounts')},
        "bank_account_id" uuid ${REF('bank_accounts')},
        "principal_paise" bigint NOT NULL,
        "annual_rate_bp" integer NOT NULL,
        "tenure_months" integer NOT NULL,
        "first_emi_date" date NOT NULL,
        "emi_paise" bigint NOT NULL,
        "disbursed_on" date,
        "disbursement_journal_id" uuid ${REF('journals')},
        "status" varchar(12) NOT NULL DEFAULT 'active',
        "notes" text,${AUDIT},
        CONSTRAINT "ck_loans_values" CHECK ("principal_paise" > 0 AND "annual_rate_bp" BETWEEN 0 AND 10000
          AND "tenure_months" BETWEEN 1 AND 600 AND "emi_paise" > 0),
        CONSTRAINT "ck_loans_status" CHECK ("status" IN ('active', 'closed')))`);

    await q(`
      CREATE TABLE "books"."loan_installments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "loan_id" uuid NOT NULL ${REF('loans')},
        "installment_no" integer NOT NULL,
        "due_date" date NOT NULL,
        "emi_paise" bigint NOT NULL,
        "principal_paise" bigint NOT NULL,
        "interest_paise" bigint NOT NULL,
        "balance_after_paise" bigint NOT NULL,
        "status" varchar(8) NOT NULL DEFAULT 'due',
        "paid_on" date,
        "bank_transaction_id" uuid ${REF('bank_transactions')},
        "journal_id" uuid ${REF('journals')},
        CONSTRAINT "uq_loan_installments_no" UNIQUE ("loan_id", "installment_no"),
        CONSTRAINT "ck_loan_installments_split" CHECK ("principal_paise" >= 0 AND "interest_paise" >= 0
          AND "principal_paise" + "interest_paise" = "emi_paise"),
        CONSTRAINT "ck_loan_installments_status" CHECK ("status" IN ('due', 'paid')))`);

    await q(`
      CREATE TABLE "books"."bank_action_log" (${ORG},
        "bank_transaction_id" uuid NOT NULL ${REF('bank_transactions')},
        "action" varchar(24) NOT NULL,
        "suggestions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "chosen" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "actor" varchar(128) NOT NULL,
        "at" timestamptz NOT NULL DEFAULT now())`);

    for (const table of BANKING_TABLES) {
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
    for (const table of [...BANKING_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
    // Postgres cannot drop one enum value: rebuild the type without `bank`. Fails, as it
    // should, if any journal still has that source.
    await q(`ALTER TABLE "books"."journals" ALTER COLUMN "source_kind" TYPE text`);
    await q(`DROP TYPE "books"."journal_source"`);
    await q(
      `CREATE TYPE "books"."journal_source" AS ENUM (${OLD_JOURNAL_SOURCES.map((s) => `'${s}'`).join(', ')})`,
    );
    await q(
      `ALTER TABLE "books"."journals" ALTER COLUMN "source_kind" TYPE "books"."journal_source" USING "source_kind"::"books"."journal_source"`,
    );
  }
}
