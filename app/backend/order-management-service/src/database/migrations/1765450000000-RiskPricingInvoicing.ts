import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 9 (Build Spec 1 §6.6, §8.8, §9, §10; design note 10): risk evaluations, expected values per
 * line, invoice series / invoices / invoice lines, box presets, marketplace fee rules (Recon
 * stand-in), SKU cost + category for COGS and fee rules.
 */
export class RiskPricingInvoicing1765450000000 implements MigrationInterface {
  name = 'RiskPricingInvoicing1765450000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "risk_evaluations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "evaluated_at" timestamptz NOT NULL DEFAULT now(),
        "score" smallint NOT NULL,
        "band" varchar(8) NOT NULL,
        "features" jsonb NOT NULL,
        "rules_fired" jsonb NOT NULL,
        "rule_version" varchar(32) NOT NULL,
        "outcome" varchar(32) NOT NULL,
        "trigger" varchar(16) NOT NULL DEFAULT 'created',
        "created_by" varchar(128),
        CONSTRAINT "pk_risk_evaluations" PRIMARY KEY ("id"),
        CONSTRAINT "fk_risk_evaluations_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_risk_evaluations_band" CHECK ("band" IN ('low', 'medium', 'high'))
      )`);
    await q.query(
      `CREATE INDEX "ix_risk_evaluations_order" ON "risk_evaluations" ("order_id", "evaluated_at" DESC)`,
    );

    await q.query(`
      ALTER TABLE "orders"
        ADD COLUMN "confirmation_requested_at" timestamptz,
        ADD COLUMN "invoice_id" uuid,
        ADD COLUMN "invoice_no" varchar(32),
        ALTER COLUMN "confirmation_status" TYPE varchar(24)`);
    await q.query(
      `CREATE INDEX "ix_orders_confirmation" ON "orders" ("organisation_id", "confirmation_status", "confirmation_requested_at") WHERE "status" = 'pending_confirmation'`,
    );
    await q.query(
      `CREATE INDEX "ix_orders_risk_band" ON "orders" ("organisation_id", "risk_band")`,
    );

    await q.query(`
      ALTER TABLE "order_lines"
        ADD COLUMN "expected_platform_fee_paise" bigint,
        ADD COLUMN "expected_gateway_fee_paise" bigint,
        ADD COLUMN "expected_shipping_paise" bigint,
        ADD COLUMN "expected_packaging_paise" bigint,
        ADD COLUMN "expected_return_cost_paise" bigint,
        ADD COLUMN "expected_tax_paise" bigint,
        ADD COLUMN "expected_cogs_paise" bigint,
        ADD COLUMN "expected_margin_paise" bigint,
        ADD COLUMN "expected_rule_version" varchar(32)`);
    await q.query(`ALTER TABLE "orders" ADD COLUMN "expected_values" jsonb`);

    await q.query(`
      ALTER TABLE "skus"
        ADD COLUMN "cost_paise" bigint,
        ADD COLUMN "category" varchar(64)`);

    await q.query(`
      CREATE TABLE "box_presets" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "name" varchar(80) NOT NULL,
        "length_mm" integer NOT NULL,
        "width_mm" integer NOT NULL,
        "height_mm" integer NOT NULL,
        "tare_g" integer NOT NULL DEFAULT 0,
        "cost_paise" bigint NOT NULL DEFAULT 0,
        "is_default" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_box_presets" PRIMARY KEY ("id"),
        CONSTRAINT "ck_box_presets_dims" CHECK ("length_mm" > 0 AND "width_mm" > 0 AND "height_mm" > 0 AND "tare_g" >= 0 AND "cost_paise" >= 0)
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_box_presets_name" ON "box_presets" ("organisation_id", lower("name"))`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_box_presets_default" ON "box_presets" ("organisation_id") WHERE "is_default"`,
    );

    await q.query(`
      CREATE TABLE "channel_fee_rules" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "channel" varchar(32) NOT NULL,
        "category" varchar(64),
        "min_price_paise" bigint NOT NULL DEFAULT 0,
        "max_price_paise" bigint,
        "commission_percent" numeric(5,2) NOT NULL DEFAULT 0,
        "fixed_fee_paise" bigint NOT NULL DEFAULT 0,
        "priority" integer NOT NULL DEFAULT 100,
        CONSTRAINT "pk_channel_fee_rules" PRIMARY KEY ("id")
      )`);
    await q.query(
      `CREATE INDEX "ix_channel_fee_rules_channel" ON "channel_fee_rules" ("organisation_id", "channel", "priority")`,
    );

    await q.query(`
      CREATE TABLE "invoice_series" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid,
        "gstin" varchar(15) NOT NULL,
        "state_code" char(2) NOT NULL,
        "prefix" varchar(6) NOT NULL,
        "financial_year" varchar(7) NOT NULL,
        "next_no" integer NOT NULL DEFAULT 1,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_invoice_series" PRIMARY KEY ("id"),
        CONSTRAINT "ck_invoice_series_next" CHECK ("next_no" >= 1)
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_invoice_series_gstin_fy" ON "invoice_series" ("organisation_id", "gstin", "financial_year") WHERE "is_active"`,
    );

    await q.query(`
      CREATE TABLE "invoices" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "shipment_id" uuid,
        "series_id" uuid NOT NULL,
        "location_id" uuid,
        "gstin" varchar(15) NOT NULL,
        "invoice_no" varchar(32) NOT NULL,
        "invoice_date" date NOT NULL,
        "place_of_supply_state" varchar(64) NOT NULL,
        "place_of_supply_code" char(2),
        "supply_type" varchar(5) NOT NULL,
        "is_b2b" boolean NOT NULL DEFAULT false,
        "buyer_gstin" varchar(15),
        "buyer" jsonb NOT NULL,
        "seller" jsonb NOT NULL,
        "subtotal_paise" bigint NOT NULL,
        "discount_paise" bigint NOT NULL,
        "taxable_paise" bigint NOT NULL,
        "cgst_paise" bigint NOT NULL,
        "sgst_paise" bigint NOT NULL,
        "igst_paise" bigint NOT NULL,
        "cess_paise" bigint NOT NULL DEFAULT 0,
        "total_paise" bigint NOT NULL,
        "round_off_paise" bigint NOT NULL,
        "tax_mismatch" boolean NOT NULL DEFAULT false,
        "irn" varchar(64),
        "irn_ack_no" varchar(32),
        "irn_ack_date" timestamptz,
        "signed_qr" text,
        "einvoice_status" varchar(16) NOT NULL DEFAULT 'not_applicable',
        "eway_bill_no" varchar(16),
        "eway_valid_until" timestamptz,
        "eway_required" boolean NOT NULL DEFAULT false,
        "pdf" bytea,
        "status" varchar(10) NOT NULL DEFAULT 'issued',
        "books_journal_id" uuid,
        "books_credit_note_id" uuid,
        "issued_at" timestamptz NOT NULL DEFAULT now(),
        "issued_by" varchar(128),
        "cancelled_at" timestamptz,
        CONSTRAINT "pk_invoices" PRIMARY KEY ("id"),
        CONSTRAINT "fk_invoices_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id"),
        CONSTRAINT "fk_invoices_series" FOREIGN KEY ("series_id") REFERENCES "invoice_series" ("id"),
        CONSTRAINT "ck_invoices_status" CHECK ("status" IN ('draft', 'issued', 'cancelled')),
        CONSTRAINT "ck_invoices_supply" CHECK ("supply_type" IN ('intra', 'inter')),
        CONSTRAINT "ck_invoices_einvoice" CHECK ("einvoice_status" IN ('not_applicable', 'pending', 'generated', 'failed'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_invoices_no" ON "invoices" ("organisation_id", "gstin", "invoice_no")`,
    );
    // One live invoice per order (a cancelled one may be followed by a new one).
    await q.query(
      `CREATE UNIQUE INDEX "uq_invoices_order_live" ON "invoices" ("order_id") WHERE "status" <> 'cancelled'`,
    );
    await q.query(
      `CREATE INDEX "ix_invoices_org_date" ON "invoices" ("organisation_id", "invoice_date" DESC, "id" DESC)`,
    );

    await q.query(`
      CREATE TABLE "invoice_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "invoice_id" uuid NOT NULL,
        "order_line_id" uuid,
        "line_no" integer NOT NULL,
        "sku" varchar(64) NOT NULL,
        "title" varchar(255) NOT NULL,
        "hsn_code" varchar(16),
        "qty" integer NOT NULL,
        "unit_price_paise" bigint NOT NULL,
        "discount_paise" bigint NOT NULL,
        "taxable_paise" bigint NOT NULL,
        "tax_rate" numeric(5,2) NOT NULL,
        "cgst_paise" bigint NOT NULL,
        "sgst_paise" bigint NOT NULL,
        "igst_paise" bigint NOT NULL,
        "total_paise" bigint NOT NULL,
        CONSTRAINT "pk_invoice_lines" PRIMARY KEY ("id"),
        CONSTRAINT "fk_invoice_lines_invoice" FOREIGN KEY ("invoice_id") REFERENCES "invoices" ("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "ix_invoice_lines_invoice" ON "invoice_lines" ("invoice_id")`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "invoice_lines"`);
    await q.query(`DROP TABLE IF EXISTS "invoices"`);
    await q.query(`DROP TABLE IF EXISTS "invoice_series"`);
    await q.query(`DROP TABLE IF EXISTS "channel_fee_rules"`);
    await q.query(`DROP TABLE IF EXISTS "box_presets"`);
    await q.query(`ALTER TABLE "skus" DROP COLUMN "category", DROP COLUMN "cost_paise"`);
    await q.query(`ALTER TABLE "orders" DROP COLUMN "expected_values"`);
    await q.query(`
      ALTER TABLE "order_lines"
        DROP COLUMN "expected_rule_version",
        DROP COLUMN "expected_margin_paise",
        DROP COLUMN "expected_cogs_paise",
        DROP COLUMN "expected_tax_paise",
        DROP COLUMN "expected_return_cost_paise",
        DROP COLUMN "expected_packaging_paise",
        DROP COLUMN "expected_shipping_paise",
        DROP COLUMN "expected_gateway_fee_paise",
        DROP COLUMN "expected_platform_fee_paise"`);
    await q.query(`DROP INDEX IF EXISTS "ix_orders_risk_band"`);
    await q.query(`DROP INDEX IF EXISTS "ix_orders_confirmation"`);
    await q.query(`
      ALTER TABLE "orders"
        DROP COLUMN "invoice_no",
        DROP COLUMN "invoice_id",
        DROP COLUMN "confirmation_requested_at",
        ALTER COLUMN "confirmation_status" TYPE varchar(16)`);
    await q.query(`DROP TABLE IF EXISTS "risk_evaluations"`);
  }
}
