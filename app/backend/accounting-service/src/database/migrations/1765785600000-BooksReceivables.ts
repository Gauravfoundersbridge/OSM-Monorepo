import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B3c — money in and credits (docs/accounting/10-b3c-payments-credit-notes.md).
 *  - payments_received: money from a customer, posted on save (number from series `payment_received`);
 *  - credit_notes + credit_note_lines: GST credit notes (draft → posted, number from `credit_note`);
 *  - receivable_applications: every use of a credit — payment or credit note onto an invoice,
 *    refund of spare credit, or a write-off. Invoice, payment and credit-note balances are
 *    kept from these rows.
 * Adds `credit_note` to the journal_source enum.
 */
export const RECEIVABLE_TABLES = [
  'payments_received',
  'credit_notes',
  'credit_note_lines',
  'receivable_applications',
] as const;

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const MONEY = (name: string) => `"${name}" bigint NOT NULL DEFAULT 0`;
const JOURNAL_SOURCES = [
  'manual',
  'automatic',
  'reversal',
  'opening',
  'invoice',
  'bill',
  'payment',
  'receipt',
  'recurring',
];

export class BooksReceivables1765785600000 implements MigrationInterface {
  name = 'BooksReceivables1765785600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS 'credit_note'`);

    await q(`
      CREATE TABLE "books"."payments_received" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "customer_id" uuid NOT NULL REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "payment_no" varchar(40) NOT NULL,
        "payment_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'posted',
        "mode" varchar(16) NOT NULL,
        "reference_no" varchar(64),
        "cheque_no" varchar(16),
        "cheque_date" date,
        "deposit_account_id" uuid NOT NULL REFERENCES "books"."accounts" ("id") ON DELETE RESTRICT,
        ${MONEY('amount_paise')},
        ${MONEY('bank_charges_paise')},
        ${MONEY('tds_paise')},
        ${MONEY('applied_paise')},
        ${MONEY('refunded_paise')},
        ${MONEY('unapplied_paise')},
        "notes" text,
        "journal_id" uuid NOT NULL REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "voided_at" timestamptz,
        "voided_by" varchar(128),
        "void_reason" text,${AUDIT},
        CONSTRAINT "pk_payments_received" PRIMARY KEY ("id"),
        CONSTRAINT "ck_payments_received_status" CHECK ("status" IN ('posted', 'void')),
        CONSTRAINT "ck_payments_received_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_payments_received_mode" CHECK ("mode" IN ('bank_transfer', 'upi', 'cheque', 'cash', 'card', 'gateway', 'other')),
        CONSTRAINT "ck_payments_received_cheque" CHECK ("mode" <> 'cheque' OR "cheque_no" IS NOT NULL),
        CONSTRAINT "ck_payments_received_amounts" CHECK (
          "amount_paise" > 0 AND "bank_charges_paise" >= 0 AND "bank_charges_paise" <= "amount_paise"
          AND "tds_paise" >= 0 AND "applied_paise" >= 0 AND "refunded_paise" >= 0 AND "unapplied_paise" >= 0
          AND ("status" = 'void' OR "applied_paise" + "refunded_paise" + "unapplied_paise" = "amount_paise" + "tds_paise"))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_payments_received_no" ON "books"."payments_received" ("organisation_id", "entity_id", "payment_no")`,
    );
    await q(
      `CREATE INDEX "ix_payments_received_customer" ON "books"."payments_received" ("organisation_id", "entity_id", "customer_id", "payment_date")`,
    );

    await q(`
      CREATE TABLE "books"."credit_notes" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "gst_registration_id" uuid NOT NULL REFERENCES "books"."gst_registrations" ("id") ON DELETE RESTRICT,
        "customer_id" uuid NOT NULL REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "invoice_id" uuid REFERENCES "books"."invoices" ("id") ON DELETE RESTRICT,
        "credit_note_no" varchar(40),
        "credit_note_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "reason" varchar(24) NOT NULL,
        "reference_no" varchar(64),
        "gst_treatment" varchar(24) NOT NULL,
        "place_of_supply" char(2) NOT NULL,
        "customer_gstin" char(15),
        "reverse_charge" boolean NOT NULL DEFAULT false,
        "supply_type" varchar(8),
        "gstr1_table" varchar(4),
        "original_invoice_no" varchar(40),
        "original_invoice_date" date,
        "currency" char(3) NOT NULL DEFAULT 'INR',
        ${MONEY('subtotal_paise')},
        ${MONEY('discount_paise')},
        ${MONEY('overall_discount_paise')},
        ${MONEY('taxable_paise')},
        ${MONEY('cgst_paise')},
        ${MONEY('sgst_paise')},
        ${MONEY('igst_paise')},
        ${MONEY('cess_paise')},
        ${MONEY('round_off_paise')},
        ${MONEY('total_paise')},
        ${MONEY('applied_paise')},
        ${MONEY('refunded_paise')},
        ${MONEY('balance_paise')},
        "einvoice_required" boolean NOT NULL DEFAULT false,
        "notes" text,
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "posted_at" timestamptz,
        "posted_by" varchar(128),
        "voided_at" timestamptz,
        "voided_by" varchar(128),
        "void_reason" text,${AUDIT},
        CONSTRAINT "pk_credit_notes" PRIMARY KEY ("id"),
        CONSTRAINT "ck_credit_notes_status" CHECK ("status" IN ('draft', 'posted', 'void')),
        CONSTRAINT "ck_credit_notes_reason" CHECK ("reason" IN ('sales_return', 'discount', 'price_correction', 'deficiency', 'cancellation', 'other')),
        CONSTRAINT "ck_credit_notes_posted" CHECK ("status" = 'draft' OR ("credit_note_no" IS NOT NULL AND "journal_id" IS NOT NULL)),
        CONSTRAINT "ck_credit_notes_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_credit_notes_after_invoice" CHECK ("original_invoice_date" IS NULL OR "credit_note_date" >= "original_invoice_date"),
        CONSTRAINT "ck_credit_notes_amounts" CHECK (
          "total_paise" >= 0 AND "applied_paise" >= 0 AND "refunded_paise" >= 0 AND "balance_paise" >= 0
          AND ("status" <> 'posted' OR "applied_paise" + "refunded_paise" + "balance_paise" = "total_paise"))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_credit_notes_no" ON "books"."credit_notes" ("organisation_id", "entity_id", "credit_note_no") WHERE "credit_note_no" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_credit_notes_customer" ON "books"."credit_notes" ("organisation_id", "entity_id", "customer_id")`,
    );
    await q(
      `CREATE INDEX "ix_credit_notes_invoice" ON "books"."credit_notes" ("invoice_id") WHERE "invoice_id" IS NOT NULL`,
    );

    await q(`
      CREATE TABLE "books"."credit_note_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "credit_note_id" uuid NOT NULL REFERENCES "books"."credit_notes" ("id") ON DELETE CASCADE,
        "line_no" integer NOT NULL,
        "item_id" uuid REFERENCES "books"."items" ("id") ON DELETE RESTRICT,
        "description" text,
        "hsn_sac" varchar(8),
        "is_service" boolean NOT NULL DEFAULT false,
        "quantity" numeric(18,4) NOT NULL,
        "unit" varchar(16),
        "unit_price_paise" bigint NOT NULL,
        ${MONEY('discount_paise')},
        ${MONEY('overall_discount_paise')},
        ${MONEY('taxable_paise')},
        "tax_code" varchar(32) NOT NULL,
        "rate_bp" integer NOT NULL DEFAULT 0,
        ${MONEY('cgst_paise')},
        ${MONEY('sgst_paise')},
        ${MONEY('igst_paise')},
        ${MONEY('cess_paise')},
        ${MONEY('amount_paise')},
        "account_id" uuid NOT NULL REFERENCES "books"."accounts" ("id") ON DELETE RESTRICT,
        CONSTRAINT "pk_credit_note_lines" PRIMARY KEY ("id"),
        CONSTRAINT "ck_credit_note_lines_qty" CHECK ("quantity" > 0),
        CONSTRAINT "ck_credit_note_lines_money" CHECK ("unit_price_paise" >= 0 AND "discount_paise" >= 0 AND "overall_discount_paise" >= 0 AND "taxable_paise" >= 0)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_credit_note_lines_no" ON "books"."credit_note_lines" ("credit_note_id", "line_no")`,
    );

    await q(`
      CREATE TABLE "books"."receivable_applications" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "customer_id" uuid NOT NULL REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "source_kind" varchar(12) NOT NULL,
        "payment_id" uuid REFERENCES "books"."payments_received" ("id") ON DELETE RESTRICT,
        "credit_note_id" uuid REFERENCES "books"."credit_notes" ("id") ON DELETE RESTRICT,
        "target_kind" varchar(8) NOT NULL,
        "invoice_id" uuid REFERENCES "books"."invoices" ("id") ON DELETE RESTRICT,
        "amount_paise" bigint NOT NULL,
        "applied_date" date NOT NULL,
        "refund_account_id" uuid REFERENCES "books"."accounts" ("id") ON DELETE RESTRICT,
        "refund_mode" varchar(16),
        "reference_no" varchar(64),
        "note" text,
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "status" varchar(10) NOT NULL DEFAULT 'active',
        "undo_journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "undone_at" timestamptz,
        "undone_by" varchar(128),
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_receivable_applications" PRIMARY KEY ("id"),
        CONSTRAINT "ck_receivable_applications_kinds" CHECK (
          ("source_kind" = 'payment' AND "payment_id" IS NOT NULL AND "credit_note_id" IS NULL)
          OR ("source_kind" = 'credit_note' AND "credit_note_id" IS NOT NULL AND "payment_id" IS NULL)
          OR ("source_kind" = 'write_off' AND "payment_id" IS NULL AND "credit_note_id" IS NULL AND "journal_id" IS NOT NULL)),
        CONSTRAINT "ck_receivable_applications_target" CHECK (
          ("target_kind" = 'invoice' AND "invoice_id" IS NOT NULL)
          OR ("target_kind" = 'refund' AND "invoice_id" IS NULL AND "refund_account_id" IS NOT NULL AND "journal_id" IS NOT NULL AND "source_kind" <> 'write_off')),
        CONSTRAINT "ck_receivable_applications_amount" CHECK ("amount_paise" > 0),
        CONSTRAINT "ck_receivable_applications_status" CHECK ("status" IN ('active', 'undone'))
      )`);
    await q(
      `CREATE INDEX "ix_receivable_applications_invoice" ON "books"."receivable_applications" ("invoice_id") WHERE "invoice_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_receivable_applications_payment" ON "books"."receivable_applications" ("payment_id") WHERE "payment_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_receivable_applications_credit_note" ON "books"."receivable_applications" ("credit_note_id") WHERE "credit_note_id" IS NOT NULL`,
    );

    for (const table of RECEIVABLE_TABLES) {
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
    for (const table of [...RECEIVABLE_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
    // Postgres cannot drop one enum value: rebuild the type without `credit_note`. Fails, as it
    // should, if any journal still has that source.
    await q(`ALTER TABLE "books"."journals" ALTER COLUMN "source_kind" TYPE text`);
    await q(`DROP TYPE "books"."journal_source"`);
    await q(
      `CREATE TYPE "books"."journal_source" AS ENUM (${JOURNAL_SOURCES.map((s) => `'${s}'`).join(', ')})`,
    );
    await q(
      `ALTER TABLE "books"."journals" ALTER COLUMN "source_kind" TYPE "books"."journal_source" USING "source_kind"::"books"."journal_source"`,
    );
  }
}
