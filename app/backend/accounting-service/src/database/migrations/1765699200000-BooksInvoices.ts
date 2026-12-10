import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B3b — sales invoices (docs/accounting/08-b3b-invoices.md).
 *  - invoices: header with customer snapshot, GST treatment, totals, balance, status;
 *    the number is given at posting (gapless series `invoice`), never at draft;
 *  - invoice_lines: item or free line with HSN/SAC, quantity, price, discounts, tax.
 * A posted invoice has exactly one journal (`journal_id`); voiding reverses it.
 */
export const INVOICE_TABLES = ['invoices', 'invoice_lines'] as const;

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const MONEY = (name: string) => `"${name}" bigint NOT NULL DEFAULT 0`;

export class BooksInvoices1765699200000 implements MigrationInterface {
  name = 'BooksInvoices1765699200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`
      CREATE TABLE "books"."invoices" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "gst_registration_id" uuid NOT NULL REFERENCES "books"."gst_registrations" ("id") ON DELETE RESTRICT,
        "customer_id" uuid NOT NULL REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "invoice_no" varchar(40),
        "invoice_date" date NOT NULL,
        "due_date" date NOT NULL,
        "payment_terms_days" integer,
        "reference_no" varchar(64),
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "gst_treatment" varchar(24) NOT NULL,
        "place_of_supply" char(2) NOT NULL,
        "customer_gstin" char(15),
        "reverse_charge" boolean NOT NULL DEFAULT false,
        "supply_type" varchar(8),
        "gstr1_table" varchar(4),
        "billing_address" jsonb,
        "shipping_address" jsonb,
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
        ${MONEY('balance_paise')},
        "einvoice_required" boolean NOT NULL DEFAULT false,
        "eway_bill_required" boolean NOT NULL DEFAULT false,
        "customer_notes" text,
        "terms" text,
        "source" varchar(12) NOT NULL DEFAULT 'manual',
        "cloned_from_id" uuid,
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "posted_at" timestamptz,
        "posted_by" varchar(128),
        "sent_at" timestamptz,
        "voided_at" timestamptz,
        "voided_by" varchar(128),
        "void_reason" text,${AUDIT},
        CONSTRAINT "pk_invoices" PRIMARY KEY ("id"),
        CONSTRAINT "ck_invoices_status" CHECK ("status" IN ('draft', 'posted', 'void')),
        CONSTRAINT "ck_invoices_posted" CHECK ("status" = 'draft' OR ("invoice_no" IS NOT NULL AND "journal_id" IS NOT NULL)),
        CONSTRAINT "ck_invoices_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_invoices_due" CHECK ("due_date" >= "invoice_date"),
        CONSTRAINT "ck_invoices_amounts" CHECK ("total_paise" >= 0 AND "balance_paise" >= 0 AND "balance_paise" <= "total_paise"),
        CONSTRAINT "ck_invoices_source" CHECK ("source" IN ('manual', 'recurring', 'oms', 'sales_order', 'estimate'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_invoices_no" ON "books"."invoices" ("organisation_id", "entity_id", "invoice_no") WHERE "invoice_no" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_invoices_status" ON "books"."invoices" ("organisation_id", "entity_id", "status", "due_date")`,
    );
    await q(
      `CREATE INDEX "ix_invoices_customer" ON "books"."invoices" ("organisation_id", "entity_id", "customer_id")`,
    );

    await q(`
      CREATE TABLE "books"."invoice_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "invoice_id" uuid NOT NULL REFERENCES "books"."invoices" ("id") ON DELETE CASCADE,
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
        CONSTRAINT "pk_invoice_lines" PRIMARY KEY ("id"),
        CONSTRAINT "ck_invoice_lines_qty" CHECK ("quantity" > 0),
        CONSTRAINT "ck_invoice_lines_money" CHECK ("unit_price_paise" >= 0 AND "discount_paise" >= 0 AND "overall_discount_paise" >= 0 AND "taxable_paise" >= 0)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_invoice_lines_no" ON "books"."invoice_lines" ("invoice_id", "line_no")`,
    );

    for (const table of INVOICE_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...INVOICE_TABLES].reverse())
      await queryRunner.query(`DROP TABLE "books"."${table}"`);
  }
}
