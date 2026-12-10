import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B4 — purchases, Zoho Books style (docs/accounting/16-b4-purchases.md).
 *  - purchase_settings: three-way match tolerances per company;
 *  - purchase_orders + lines (number `purchase_order` when issued);
 *  - purchase_receives + lines: goods received (number `purchase_receive`), posted on save
 *    (Dr Inventory, Cr GRNI). `source` + `external_id` make a warehouse (WMS) receipt idempotent;
 *  - bills + lines: the vendor's bill (their number), GST input credit, TDS, MSME due date;
 *    bill_receive_matches (which receipts a bill line cleared) and landed_cost_allocations;
 *  - vendor_credits + lines (debit notes to the vendor, number `vendor_credit`);
 *  - payments_made (number `payment_made`) and payable_applications (every use of a payment or
 *    vendor credit: on a bill, or refunded by the vendor);
 *  - expenses: direct expenses paid from bank, cash, card or by an employee;
 *  - payment_runs + items: bills chosen for payment, approved, exported as a bank file, paid;
 *  - contacts gain vendor bank details for payment files.
 * Adds `vendor_credit`, `expense` and `purchase_receive` to the journal_source enum.
 */
/** In creation order (tables point only to earlier ones); `down` drops them in reverse. */
export const PURCHASE_TABLES = [
  'purchase_settings',
  'purchase_orders',
  'purchase_order_lines',
  'purchase_receives',
  'purchase_receive_lines',
  'bills',
  'bill_lines',
  'bill_receive_matches',
  'landed_cost_allocations',
  'vendor_credits',
  'vendor_credit_lines',
  'payment_runs',
  'payments_made',
  'payable_applications',
  'payment_run_items',
  'expenses',
] as const;

export const NEW_JOURNAL_SOURCES = ['vendor_credit', 'expense', 'purchase_receive'] as const;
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
];

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const MONEY = (name: string) => `"${name}" bigint NOT NULL DEFAULT 0`;
const REF = (table: string) => `REFERENCES "books"."${table}" ("id") ON DELETE RESTRICT`;
const TOTALS = [
  'subtotal_paise',
  'discount_paise',
  'overall_discount_paise',
  'taxable_paise',
  'cgst_paise',
  'sgst_paise',
  'igst_paise',
  'cess_paise',
  'round_off_paise',
  'total_paise',
]
  .map(MONEY)
  .join(',\n        ');
/** GST header of a purchase document (vendor side). */
const GST_HEADER = `
        "gst_treatment" varchar(24) NOT NULL,
        "place_of_supply" char(2) NOT NULL,
        "vendor_gstin" char(15),
        "reverse_charge" boolean NOT NULL DEFAULT false,
        "supply_type" varchar(8),
        "currency" char(3) NOT NULL DEFAULT 'INR'`;
/** Columns every priced line shares (PO, bill, vendor credit). */
const LINE = `
        "line_no" integer NOT NULL,
        "item_id" uuid ${REF('items')},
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
        ${MONEY('itc_paise')},
        "itc_blocked" boolean NOT NULL DEFAULT false,
        "account_id" uuid NOT NULL ${REF('accounts')},
        "external_refs" jsonb NOT NULL DEFAULT '{}'::jsonb`;
const LINE_CHECKS = (t: string) => `
        CONSTRAINT "ck_${t}_qty" CHECK ("quantity" > 0),
        CONSTRAINT "ck_${t}_money" CHECK ("unit_price_paise" >= 0 AND "discount_paise" >= 0 AND "overall_discount_paise" >= 0 AND "taxable_paise" >= 0)`;
const VOID = `
        "voided_at" timestamptz,
        "voided_by" varchar(128),
        "void_reason" text`;
const MODES = `('bank_transfer', 'upi', 'cheque', 'cash', 'card', 'gateway', 'other')`;

export class BooksPurchases1766044800000 implements MigrationInterface {
  name = 'BooksPurchases1766044800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    for (const s of NEW_JOURNAL_SOURCES)
      await q(`ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS '${s}'`);

    // Vendor bank details (payment runs). Checked by the service; account numbers are digits.
    await q(`
      ALTER TABLE "books"."contacts"
        ADD COLUMN "bank_account_name" varchar(120),
        ADD COLUMN "bank_account_number" varchar(18),
        ADD COLUMN "bank_ifsc" char(11),
        ADD COLUMN "bank_name" varchar(120),
        ADD CONSTRAINT "ck_contacts_bank" CHECK (
          ("bank_account_number" IS NULL OR "bank_account_number" ~ '^[0-9]{6,18}$')
          AND ("bank_ifsc" IS NULL OR "bank_ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$'))`);

    await q(`
      CREATE TABLE "books"."purchase_settings" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "price_tolerance_bp" integer NOT NULL DEFAULT 0,
        "quantity_tolerance_bp" integer NOT NULL DEFAULT 0,
        "require_receipt" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "pk_purchase_settings" PRIMARY KEY ("id"),
        CONSTRAINT "ck_purchase_settings_tolerance" CHECK ("price_tolerance_bp" BETWEEN 0 AND 5000 AND "quantity_tolerance_bp" BETWEEN 0 AND 5000)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_purchase_settings_entity" ON "books"."purchase_settings" ("organisation_id", "entity_id")`,
    );

    // ---------- purchase orders ----------
    await q(`
      CREATE TABLE "books"."purchase_orders" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "po_no" varchar(40),
        "po_date" date NOT NULL,
        "expected_date" date,
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "reference_no" varchar(64),${GST_HEADER},
        "delivery_address" jsonb,
        ${TOTALS},
        "notes" text,
        "terms" text,
        "status_note" text,
        "source" varchar(12) NOT NULL DEFAULT 'manual',
        "external_refs" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "issued_at" timestamptz,${AUDIT},
        CONSTRAINT "pk_purchase_orders" PRIMARY KEY ("id"),
        CONSTRAINT "ck_purchase_orders_status" CHECK ("status" IN ('draft', 'issued', 'closed', 'cancelled')),
        CONSTRAINT "ck_purchase_orders_numbered" CHECK ("status" = 'draft' OR "po_no" IS NOT NULL),
        CONSTRAINT "ck_purchase_orders_dates" CHECK ("expected_date" IS NULL OR "expected_date" >= "po_date"),
        CONSTRAINT "ck_purchase_orders_source" CHECK ("source" IN ('manual', 'wms', 'import'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_purchase_orders_no" ON "books"."purchase_orders" ("organisation_id", "entity_id", "po_no") WHERE "po_no" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_purchase_orders_vendor" ON "books"."purchase_orders" ("organisation_id", "entity_id", "vendor_id")`,
    );
    await q(`
      CREATE TABLE "books"."purchase_order_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "purchase_order_id" uuid NOT NULL REFERENCES "books"."purchase_orders" ("id") ON DELETE CASCADE,${LINE},
        CONSTRAINT "pk_purchase_order_lines" PRIMARY KEY ("id"),${LINE_CHECKS('purchase_order_lines')}
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_purchase_order_lines_no" ON "books"."purchase_order_lines" ("purchase_order_id", "line_no")`,
    );

    // ---------- goods received ----------
    await q(`
      CREATE TABLE "books"."purchase_receives" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "purchase_order_id" uuid ${REF('purchase_orders')},
        "receive_no" varchar(40) NOT NULL,
        "receive_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'posted',
        "source" varchar(12) NOT NULL DEFAULT 'manual',
        "external_id" varchar(100),
        "external_refs" jsonb NOT NULL DEFAULT '{}'::jsonb,
        ${MONEY('value_paise')},
        "notes" text,
        "journal_id" uuid NOT NULL ${REF('journals')},${VOID},${AUDIT},
        CONSTRAINT "pk_purchase_receives" PRIMARY KEY ("id"),
        CONSTRAINT "ck_purchase_receives_status" CHECK ("status" IN ('posted', 'void')),
        CONSTRAINT "ck_purchase_receives_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_purchase_receives_source" CHECK ("source" IN ('manual', 'wms', 'import'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_purchase_receives_no" ON "books"."purchase_receives" ("organisation_id", "entity_id", "receive_no")`,
    );
    // The warehouse's receipt id: the same receipt sent twice is booked once.
    await q(
      `CREATE UNIQUE INDEX "uq_purchase_receives_external" ON "books"."purchase_receives" ("organisation_id", "entity_id", "source", "external_id") WHERE "external_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_purchase_receives_po" ON "books"."purchase_receives" ("purchase_order_id") WHERE "purchase_order_id" IS NOT NULL`,
    );
    await q(`
      CREATE TABLE "books"."purchase_receive_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "receive_id" uuid NOT NULL REFERENCES "books"."purchase_receives" ("id") ON DELETE CASCADE,
        "line_no" integer NOT NULL,
        "purchase_order_line_id" uuid ${REF('purchase_order_lines')},
        "item_id" uuid NOT NULL ${REF('items')},
        "description" text,
        "quantity" numeric(18,4) NOT NULL,
        "unit" varchar(16),
        "unit_cost_paise" bigint NOT NULL,
        "value_paise" bigint NOT NULL,
        "account_id" uuid NOT NULL ${REF('accounts')},
        "external_refs" jsonb NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT "pk_purchase_receive_lines" PRIMARY KEY ("id"),
        CONSTRAINT "ck_purchase_receive_lines_qty" CHECK ("quantity" > 0 AND "unit_cost_paise" >= 0 AND "value_paise" >= 0)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_purchase_receive_lines_no" ON "books"."purchase_receive_lines" ("receive_id", "line_no")`,
    );
    await q(
      `CREATE INDEX "ix_purchase_receive_lines_po_line" ON "books"."purchase_receive_lines" ("purchase_order_line_id") WHERE "purchase_order_line_id" IS NOT NULL`,
    );

    // ---------- bills ----------
    await q(`
      CREATE TABLE "books"."bills" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "bill_no" varchar(64) NOT NULL,
        "bill_date" date NOT NULL,
        "due_date" date NOT NULL,
        "payment_terms_days" integer,
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "reference_no" varchar(64),
        "purchase_order_id" uuid ${REF('purchase_orders')},${GST_HEADER},
        ${TOTALS},
        ${MONEY('itc_paise')},
        "tds_section" varchar(12),
        "tds_rate_bp" integer NOT NULL DEFAULT 0,
        ${MONEY('tds_base_paise')},
        ${MONEY('tds_paise')},
        "tds_deduction_id" uuid ${REF('tds_deductions')},
        ${MONEY('payable_paise')},
        ${MONEY('applied_paise')},
        ${MONEY('balance_paise')},
        "msme_due_date" date,
        "match_status" varchar(20) NOT NULL DEFAULT 'not_applicable',
        "match_note" text,
        "source" varchar(16) NOT NULL DEFAULT 'manual',
        "external_refs" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "notes" text,
        "journal_id" uuid ${REF('journals')},
        "posted_at" timestamptz,
        "posted_by" varchar(128),${VOID},${AUDIT},
        CONSTRAINT "pk_bills" PRIMARY KEY ("id"),
        CONSTRAINT "ck_bills_status" CHECK ("status" IN ('draft', 'posted', 'void')),
        CONSTRAINT "ck_bills_posted" CHECK ("status" = 'draft' OR "journal_id" IS NOT NULL),
        CONSTRAINT "ck_bills_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_bills_dates" CHECK ("due_date" >= "bill_date"),
        CONSTRAINT "ck_bills_match" CHECK ("match_status" IN ('not_applicable', 'matched', 'variance_accepted')),
        CONSTRAINT "ck_bills_source" CHECK ("source" IN ('manual', 'purchase_order', 'wms', 'import')),
        CONSTRAINT "ck_bills_amounts" CHECK (
          "total_paise" >= 0 AND "tds_paise" >= 0 AND "tds_paise" <= "total_paise"
          AND "applied_paise" >= 0 AND "balance_paise" >= 0
          AND ("status" <> 'posted' OR ("payable_paise" = "total_paise" - "tds_paise" AND "applied_paise" + "balance_paise" = "payable_paise")))
      )`);
    // A vendor's bill number is recorded once (any letter case), unless voided.
    await q(
      `CREATE UNIQUE INDEX "uq_bills_vendor_no" ON "books"."bills" ("organisation_id", "entity_id", "vendor_id", lower("bill_no")) WHERE "status" <> 'void'`,
    );
    await q(
      `CREATE INDEX "ix_bills_vendor" ON "books"."bills" ("organisation_id", "entity_id", "vendor_id", "bill_date")`,
    );
    await q(
      `CREATE INDEX "ix_bills_due" ON "books"."bills" ("organisation_id", "entity_id", "due_date") WHERE "status" = 'posted' AND "balance_paise" > 0`,
    );
    await q(`
      CREATE TABLE "books"."bill_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "bill_id" uuid NOT NULL REFERENCES "books"."bills" ("id") ON DELETE CASCADE,${LINE},
        "purchase_order_line_id" uuid ${REF('purchase_order_lines')},
        "receive_line_id" uuid ${REF('purchase_receive_lines')},
        "landed_cost_receive_id" uuid ${REF('purchase_receives')},
        CONSTRAINT "pk_bill_lines" PRIMARY KEY ("id"),${LINE_CHECKS('bill_lines')},
        CONSTRAINT "ck_bill_lines_landed" CHECK ("landed_cost_receive_id" IS NULL OR ("purchase_order_line_id" IS NULL AND "receive_line_id" IS NULL))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_bill_lines_no" ON "books"."bill_lines" ("bill_id", "line_no")`,
    );
    await q(
      `CREATE INDEX "ix_bill_lines_po_line" ON "books"."bill_lines" ("purchase_order_line_id") WHERE "purchase_order_line_id" IS NOT NULL`,
    );
    await q(`
      CREATE TABLE "books"."bill_receive_matches" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "bill_id" uuid NOT NULL REFERENCES "books"."bills" ("id") ON DELETE CASCADE,
        "bill_line_id" uuid NOT NULL REFERENCES "books"."bill_lines" ("id") ON DELETE CASCADE,
        "receive_id" uuid NOT NULL ${REF('purchase_receives')},
        "receive_line_id" uuid NOT NULL ${REF('purchase_receive_lines')},
        "quantity" numeric(18,4) NOT NULL,
        "value_paise" bigint NOT NULL,
        CONSTRAINT "pk_bill_receive_matches" PRIMARY KEY ("id"),
        CONSTRAINT "ck_bill_receive_matches_qty" CHECK ("quantity" > 0 AND "value_paise" >= 0)
      )`);
    await q(
      `CREATE INDEX "ix_bill_receive_matches_receive_line" ON "books"."bill_receive_matches" ("receive_line_id")`,
    );
    await q(`
      CREATE TABLE "books"."landed_cost_allocations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "bill_id" uuid NOT NULL REFERENCES "books"."bills" ("id") ON DELETE CASCADE,
        "bill_line_id" uuid NOT NULL REFERENCES "books"."bill_lines" ("id") ON DELETE CASCADE,
        "receive_id" uuid NOT NULL ${REF('purchase_receives')},
        "receive_line_id" uuid NOT NULL ${REF('purchase_receive_lines')},
        "amount_paise" bigint NOT NULL,
        CONSTRAINT "pk_landed_cost_allocations" PRIMARY KEY ("id"),
        CONSTRAINT "ck_landed_cost_allocations_amount" CHECK ("amount_paise" >= 0)
      )`);
    await q(
      `CREATE INDEX "ix_landed_cost_allocations_receive_line" ON "books"."landed_cost_allocations" ("receive_line_id")`,
    );

    // ---------- vendor credits ----------
    await q(`
      CREATE TABLE "books"."vendor_credits" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "bill_id" uuid ${REF('bills')},
        "credit_no" varchar(40),
        "credit_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        "reason" varchar(24) NOT NULL,
        "reference_no" varchar(64),${GST_HEADER},
        ${TOTALS},
        ${MONEY('itc_paise')},
        ${MONEY('applied_paise')},
        ${MONEY('refunded_paise')},
        ${MONEY('balance_paise')},
        "notes" text,
        "journal_id" uuid ${REF('journals')},
        "posted_at" timestamptz,
        "posted_by" varchar(128),${VOID},${AUDIT},
        CONSTRAINT "pk_vendor_credits" PRIMARY KEY ("id"),
        CONSTRAINT "ck_vendor_credits_status" CHECK ("status" IN ('draft', 'posted', 'void')),
        CONSTRAINT "ck_vendor_credits_reason" CHECK ("reason" IN ('purchase_return', 'discount', 'price_correction', 'deficiency', 'cancellation', 'other')),
        CONSTRAINT "ck_vendor_credits_posted" CHECK ("status" = 'draft' OR ("credit_no" IS NOT NULL AND "journal_id" IS NOT NULL)),
        CONSTRAINT "ck_vendor_credits_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_vendor_credits_amounts" CHECK (
          "total_paise" >= 0 AND "applied_paise" >= 0 AND "refunded_paise" >= 0 AND "balance_paise" >= 0
          AND ("status" <> 'posted' OR "applied_paise" + "refunded_paise" + "balance_paise" = "total_paise"))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_vendor_credits_no" ON "books"."vendor_credits" ("organisation_id", "entity_id", "credit_no") WHERE "credit_no" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_vendor_credits_vendor" ON "books"."vendor_credits" ("organisation_id", "entity_id", "vendor_id")`,
    );
    await q(`
      CREATE TABLE "books"."vendor_credit_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "vendor_credit_id" uuid NOT NULL REFERENCES "books"."vendor_credits" ("id") ON DELETE CASCADE,${LINE},
        CONSTRAINT "pk_vendor_credit_lines" PRIMARY KEY ("id"),${LINE_CHECKS('vendor_credit_lines')}
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_vendor_credit_lines_no" ON "books"."vendor_credit_lines" ("vendor_credit_id", "line_no")`,
    );

    // ---------- payment runs (before payments, which point to them) ----------
    await q(`
      CREATE TABLE "books"."payment_runs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "run_no" varchar(40) NOT NULL,
        "payment_date" date NOT NULL,
        "paid_through_account_id" uuid NOT NULL ${REF('accounts')},
        "status" varchar(12) NOT NULL DEFAULT 'draft',
        ${MONEY('total_paise')},
        "notes" text,
        "approved_by" varchar(128),
        "approved_at" timestamptz,
        "paid_by" varchar(128),
        "paid_at" timestamptz,
        "cancel_reason" text,${AUDIT},
        CONSTRAINT "pk_payment_runs" PRIMARY KEY ("id"),
        CONSTRAINT "ck_payment_runs_status" CHECK ("status" IN ('draft', 'approved', 'paid', 'cancelled')),
        CONSTRAINT "ck_payment_runs_approved" CHECK ("status" NOT IN ('approved', 'paid') OR "approved_by" IS NOT NULL),
        CONSTRAINT "ck_payment_runs_cancelled" CHECK ("status" <> 'cancelled' OR "cancel_reason" IS NOT NULL)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_payment_runs_no" ON "books"."payment_runs" ("organisation_id", "entity_id", "run_no")`,
    );

    // ---------- payments made ----------
    await q(`
      CREATE TABLE "books"."payments_made" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "payment_no" varchar(40) NOT NULL,
        "payment_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'posted',
        "mode" varchar(16) NOT NULL,
        "reference_no" varchar(64),
        "cheque_no" varchar(16),
        "paid_through_account_id" uuid NOT NULL ${REF('accounts')},
        ${MONEY('amount_paise')},
        ${MONEY('bank_charges_paise')},
        ${MONEY('applied_paise')},
        ${MONEY('refunded_paise')},
        ${MONEY('unapplied_paise')},
        "payment_run_id" uuid ${REF('payment_runs')},
        "notes" text,
        "journal_id" uuid NOT NULL ${REF('journals')},${VOID},${AUDIT},
        CONSTRAINT "pk_payments_made" PRIMARY KEY ("id"),
        CONSTRAINT "ck_payments_made_status" CHECK ("status" IN ('posted', 'void')),
        CONSTRAINT "ck_payments_made_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_payments_made_mode" CHECK ("mode" IN ${MODES}),
        CONSTRAINT "ck_payments_made_cheque" CHECK ("mode" <> 'cheque' OR "cheque_no" IS NOT NULL),
        CONSTRAINT "ck_payments_made_amounts" CHECK (
          "amount_paise" > 0 AND "bank_charges_paise" >= 0
          AND "applied_paise" >= 0 AND "refunded_paise" >= 0 AND "unapplied_paise" >= 0
          AND ("status" = 'void' OR "applied_paise" + "refunded_paise" + "unapplied_paise" = "amount_paise"))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_payments_made_no" ON "books"."payments_made" ("organisation_id", "entity_id", "payment_no")`,
    );
    await q(
      `CREATE INDEX "ix_payments_made_vendor" ON "books"."payments_made" ("organisation_id", "entity_id", "vendor_id", "payment_date")`,
    );

    await q(`
      CREATE TABLE "books"."payable_applications" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "source_kind" varchar(14) NOT NULL,
        "payment_id" uuid ${REF('payments_made')},
        "vendor_credit_id" uuid ${REF('vendor_credits')},
        "target_kind" varchar(8) NOT NULL,
        "bill_id" uuid ${REF('bills')},
        "amount_paise" bigint NOT NULL,
        "applied_date" date NOT NULL,
        "refund_account_id" uuid ${REF('accounts')},
        "refund_mode" varchar(16),
        "reference_no" varchar(64),
        "note" text,
        "journal_id" uuid ${REF('journals')},
        "status" varchar(10) NOT NULL DEFAULT 'active',
        "undo_journal_id" uuid ${REF('journals')},
        "undone_at" timestamptz,
        "undone_by" varchar(128),
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_payable_applications" PRIMARY KEY ("id"),
        CONSTRAINT "ck_payable_applications_kinds" CHECK (
          ("source_kind" = 'payment' AND "payment_id" IS NOT NULL AND "vendor_credit_id" IS NULL)
          OR ("source_kind" = 'vendor_credit' AND "vendor_credit_id" IS NOT NULL AND "payment_id" IS NULL)),
        CONSTRAINT "ck_payable_applications_target" CHECK (
          ("target_kind" = 'bill' AND "bill_id" IS NOT NULL)
          OR ("target_kind" = 'refund' AND "bill_id" IS NULL AND "refund_account_id" IS NOT NULL AND "journal_id" IS NOT NULL)),
        CONSTRAINT "ck_payable_applications_amount" CHECK ("amount_paise" > 0),
        CONSTRAINT "ck_payable_applications_status" CHECK ("status" IN ('active', 'undone'))
      )`);
    await q(
      `CREATE INDEX "ix_payable_applications_bill" ON "books"."payable_applications" ("bill_id") WHERE "bill_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_payable_applications_payment" ON "books"."payable_applications" ("payment_id") WHERE "payment_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_payable_applications_vendor_credit" ON "books"."payable_applications" ("vendor_credit_id") WHERE "vendor_credit_id" IS NOT NULL`,
    );

    await q(`
      CREATE TABLE "books"."payment_run_items" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "payment_run_id" uuid NOT NULL REFERENCES "books"."payment_runs" ("id") ON DELETE CASCADE,
        "bill_id" uuid NOT NULL ${REF('bills')},
        "vendor_id" uuid NOT NULL ${REF('contacts')},
        "amount_paise" bigint NOT NULL,
        "payment_id" uuid ${REF('payments_made')},
        CONSTRAINT "pk_payment_run_items" PRIMARY KEY ("id"),
        CONSTRAINT "ck_payment_run_items_amount" CHECK ("amount_paise" > 0)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_payment_run_items_bill" ON "books"."payment_run_items" ("payment_run_id", "bill_id")`,
    );

    // ---------- expenses ----------
    await q(`
      CREATE TABLE "books"."expenses" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL ${REF('legal_entities')},
        "expense_date" date NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'posted',
        "expense_account_id" uuid NOT NULL ${REF('accounts')},
        "paid_through_account_id" uuid NOT NULL ${REF('accounts')},
        "vendor_id" uuid ${REF('contacts')},
        "gst_registration_id" uuid ${REF('gst_registrations')},
        "reference_no" varchar(64),
        "description" text,
        "is_service" boolean NOT NULL DEFAULT true,
        "hsn_sac" varchar(8),
        "tax_code" varchar(32),
        "itc_blocked" boolean NOT NULL DEFAULT false,
        "gst_treatment" varchar(24),
        "place_of_supply" char(2),
        "vendor_gstin" char(15),
        "reverse_charge" boolean NOT NULL DEFAULT false,
        ${MONEY('amount_paise')},
        ${MONEY('cgst_paise')},
        ${MONEY('sgst_paise')},
        ${MONEY('igst_paise')},
        ${MONEY('cess_paise')},
        ${MONEY('itc_paise')},
        ${MONEY('total_paise')},
        "external_refs" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "notes" text,
        "journal_id" uuid NOT NULL ${REF('journals')},${VOID},${AUDIT},
        CONSTRAINT "pk_expenses" PRIMARY KEY ("id"),
        CONSTRAINT "ck_expenses_status" CHECK ("status" IN ('posted', 'void')),
        CONSTRAINT "ck_expenses_void" CHECK ("status" <> 'void' OR "void_reason" IS NOT NULL),
        CONSTRAINT "ck_expenses_amounts" CHECK ("amount_paise" > 0 AND "total_paise" >= "amount_paise")
      )`);
    await q(
      `CREATE INDEX "ix_expenses_date" ON "books"."expenses" ("organisation_id", "entity_id", "expense_date")`,
    );

    for (const table of PURCHASE_TABLES) {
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
    for (const table of [...PURCHASE_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
    await q(`
      ALTER TABLE "books"."contacts"
        DROP CONSTRAINT "ck_contacts_bank",
        DROP COLUMN "bank_account_name",
        DROP COLUMN "bank_account_number",
        DROP COLUMN "bank_ifsc",
        DROP COLUMN "bank_name"`);
    // Postgres cannot drop enum values: rebuild the type without the B4 sources. Fails, as it
    // should, if any journal still has one of them.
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
