import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B3d — documents before the invoice, and recurring invoices
 * (docs/accounting/12-b3d-sales-documents.md).
 *  - sales_documents + sales_document_lines: estimates, sales orders, delivery challans
 *    (one shape, `kind` decides the rules; no accounting);
 *  - recurring_invoices: schedules that create invoices (read by the scheduler across
 *    organisations only while `app.scheduler_scan = 'on'`, as recurring journals);
 *  - invoices learn where they came from: `source_document_id`, `recurring_profile_id`,
 *    and per line `source_line_id` (how much of an order or challan is invoiced is read
 *    from these); source `challan` is added.
 */
export const SALES_DOCUMENT_TABLES = [
  'sales_documents',
  'sales_document_lines',
  'recurring_invoices',
] as const;

const MONEY = (name: string) => `"${name}" bigint NOT NULL DEFAULT 0`;
const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;

export class BooksSalesDocuments1765872000000 implements MigrationInterface {
  name = 'BooksSalesDocuments1765872000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`
      CREATE TABLE "books"."sales_documents" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "gst_registration_id" uuid NOT NULL REFERENCES "books"."gst_registrations" ("id") ON DELETE RESTRICT,
        "customer_id" uuid NOT NULL REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "kind" varchar(12) NOT NULL,
        "document_no" varchar(40),
        "document_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "expiry_date" date,
        "expected_date" date,
        "challan_type" varchar(24),
        "reference_no" varchar(64),
        "source_document_id" uuid REFERENCES "books"."sales_documents" ("id") ON DELETE RESTRICT,
        "converted_invoice_id" uuid REFERENCES "books"."invoices" ("id") ON DELETE SET NULL,
        "converted_document_id" uuid REFERENCES "books"."sales_documents" ("id") ON DELETE SET NULL,
        "gst_treatment" varchar(24) NOT NULL,
        "place_of_supply" char(2) NOT NULL,
        "customer_gstin" char(15),
        "supply_type" varchar(8),
        "billing_address" jsonb,
        "shipping_address" jsonb,
        "payment_terms_days" integer,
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
        "customer_notes" text,
        "terms" text,
        "status_note" text,
        "issued_at" timestamptz,
        "issued_by" varchar(128),${AUDIT},
        CONSTRAINT "pk_sales_documents" PRIMARY KEY ("id"),
        CONSTRAINT "ck_sales_documents_kind" CHECK ("kind" IN ('estimate', 'sales_order', 'challan')),
        CONSTRAINT "ck_sales_documents_status" CHECK (
          ("kind" = 'estimate' AND "status" IN ('draft', 'sent', 'accepted', 'declined', 'converted'))
          OR ("kind" = 'sales_order' AND "status" IN ('draft', 'open', 'closed', 'cancelled'))
          OR ("kind" = 'challan' AND "status" IN ('draft', 'open', 'closed', 'returned'))),
        CONSTRAINT "ck_sales_documents_numbered" CHECK ("status" = 'draft' OR "document_no" IS NOT NULL),
        CONSTRAINT "ck_sales_documents_expiry" CHECK ("expiry_date" IS NULL OR "expiry_date" >= "document_date"),
        CONSTRAINT "ck_sales_documents_challan" CHECK (("kind" = 'challan') = ("challan_type" IS NOT NULL)),
        CONSTRAINT "ck_sales_documents_challan_type" CHECK ("challan_type" IS NULL OR "challan_type" IN
          ('supply_on_approval', 'job_work', 'stock_transfer', 'exhibition', 'supply_of_liquid_gas', 'other'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_sales_documents_no" ON "books"."sales_documents" ("organisation_id", "entity_id", "kind", "document_no") WHERE "document_no" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_sales_documents_list" ON "books"."sales_documents" ("organisation_id", "entity_id", "kind", "document_date")`,
    );
    await q(
      `CREATE INDEX "ix_sales_documents_customer" ON "books"."sales_documents" ("organisation_id", "customer_id")`,
    );

    await q(`
      CREATE TABLE "books"."sales_document_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "document_id" uuid NOT NULL REFERENCES "books"."sales_documents" ("id") ON DELETE CASCADE,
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
        CONSTRAINT "pk_sales_document_lines" PRIMARY KEY ("id"),
        CONSTRAINT "ck_sales_document_lines_qty" CHECK ("quantity" > 0),
        CONSTRAINT "ck_sales_document_lines_money" CHECK ("unit_price_paise" >= 0 AND "discount_paise" >= 0 AND "overall_discount_paise" >= 0 AND "taxable_paise" >= 0)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_sales_document_lines_no" ON "books"."sales_document_lines" ("document_id", "line_no")`,
    );

    await q(`
      CREATE TABLE "books"."recurring_invoices" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "name" varchar(120) NOT NULL,
        "customer_id" uuid NOT NULL REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "gst_registration_id" uuid REFERENCES "books"."gst_registrations" ("id") ON DELETE RESTRICT,
        "frequency" varchar(12) NOT NULL,
        "every" integer NOT NULL DEFAULT 1,
        "start_date" date NOT NULL,
        "end_date" date,
        "next_run_date" date,
        "last_run_date" date,
        "runs_count" integer NOT NULL DEFAULT 0,
        "status" varchar(10) NOT NULL DEFAULT 'active',
        "action" varchar(8) NOT NULL DEFAULT 'draft',
        "payment_terms_days" integer,
        "reference_no" varchar(64),
        "place_of_supply" char(2),
        ${MONEY('overall_discount_paise')},
        "customer_notes" text,
        "terms" text,
        "lines" jsonb NOT NULL,
        ${MONEY('total_paise')},
        "last_error" text,${AUDIT},
        CONSTRAINT "pk_recurring_invoices" PRIMARY KEY ("id"),
        CONSTRAINT "ck_recurring_invoices_frequency" CHECK ("frequency" IN ('daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly')),
        CONSTRAINT "ck_recurring_invoices_every" CHECK ("every" BETWEEN 1 AND 99),
        CONSTRAINT "ck_recurring_invoices_status" CHECK ("status" IN ('active', 'paused', 'ended')),
        CONSTRAINT "ck_recurring_invoices_action" CHECK ("action" IN ('draft', 'post')),
        CONSTRAINT "ck_recurring_invoices_end" CHECK ("end_date" IS NULL OR "end_date" >= "start_date"),
        CONSTRAINT "ck_recurring_invoices_next" CHECK ("status" = 'ended' OR "next_run_date" IS NOT NULL)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_recurring_invoices_name" ON "books"."recurring_invoices" ("organisation_id", "entity_id", lower("name"))`,
    );
    await q(
      `CREATE INDEX "ix_recurring_invoices_due" ON "books"."recurring_invoices" ("status", "next_run_date")`,
    );

    // Invoices remember where they came from.
    await q(`ALTER TABLE "books"."invoices" DROP CONSTRAINT "ck_invoices_source"`);
    await q(`ALTER TABLE "books"."invoices" ADD CONSTRAINT "ck_invoices_source"
      CHECK ("source" IN ('manual', 'recurring', 'oms', 'sales_order', 'estimate', 'challan'))`);
    await q(`ALTER TABLE "books"."invoices"
      ADD COLUMN "source_document_id" uuid REFERENCES "books"."sales_documents" ("id") ON DELETE RESTRICT,
      ADD COLUMN "recurring_profile_id" uuid REFERENCES "books"."recurring_invoices" ("id") ON DELETE RESTRICT`);
    await q(
      `CREATE INDEX "ix_invoices_source_document" ON "books"."invoices" ("source_document_id") WHERE "source_document_id" IS NOT NULL`,
    );
    // One invoice per schedule and run date: a second scheduler replica cannot duplicate it.
    await q(
      `CREATE UNIQUE INDEX "uq_invoices_recurring_run" ON "books"."invoices" ("recurring_profile_id", "invoice_date") WHERE "recurring_profile_id" IS NOT NULL`,
    );
    await q(`ALTER TABLE "books"."invoice_lines"
      ADD COLUMN "source_line_id" uuid REFERENCES "books"."sales_document_lines" ("id") ON DELETE RESTRICT`);
    await q(
      `CREATE INDEX "ix_invoice_lines_source_line" ON "books"."invoice_lines" ("source_line_id") WHERE "source_line_id" IS NOT NULL`,
    );

    for (const table of SALES_DOCUMENT_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
    await q(`
      CREATE POLICY "scheduler_scan" ON "books"."recurring_invoices" FOR SELECT
        USING (current_setting('app.scheduler_scan', true) = 'on')`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`ALTER TABLE "books"."invoice_lines" DROP COLUMN "source_line_id"`);
    await q(
      `ALTER TABLE "books"."invoices" DROP COLUMN "recurring_profile_id", DROP COLUMN "source_document_id"`,
    );
    await q(`ALTER TABLE "books"."invoices" DROP CONSTRAINT "ck_invoices_source"`);
    await q(`ALTER TABLE "books"."invoices" ADD CONSTRAINT "ck_invoices_source"
      CHECK ("source" IN ('manual', 'recurring', 'oms', 'sales_order', 'estimate'))`);
    for (const table of [...SALES_DOCUMENT_TABLES].reverse())
      await q(`DROP TABLE "books"."${table}"`);
  }
}
