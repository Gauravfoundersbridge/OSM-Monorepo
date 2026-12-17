import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B6 — GST and compliance outputs (docs/accounting/21-b6-gst-compliance.md, Spec 3 §8.1,
 * §8.2, §10). Files now, GSP later (lead decision 16 Dec):
 *  - gst_registrations: + itc_strict (claim ITC only for 2B-matched bills), gsp_status,
 *    portal_username (the portal password and OTP are never stored);
 *  - gst_returns + gstr1_sections: a prepared GSTR-1 or GSTR-3B per GSTIN and period, with its
 *    portal JSON, the documents it covers, the ARN once filed and (3B) the set-off journal;
 *  - gstr2b_imports + gstr2b_entries: the 2B JSON uploaded from the portal, one row per vendor
 *    document, matched to a posted bill or vendor credit, accepted or disputed;
 *  - itc_register: ITC reversals and reclaims (each posts a journal); the rest of the register
 *    is computed from the documents;
 *  - rcm_entries: self-invoices for reverse-charge purchases;
 *  - einvoices, eway_bills: IRN and e-way bill per document (one active at a time), with every
 *    failed attempt kept;
 *  - tds_challans: TDS paid to the government; tds_deductions.challan_id now points here;
 *  - form26as_imports + form26as_entries: the 26AS / AIS extract matched to TDS receivable.
 * Adds `gst` and `tds` to the journal_source enum.
 */
/** In creation order (tables point only to earlier ones); `down` drops them in reverse. */
export const GST_COMPLIANCE_TABLES = [
  'gst_returns',
  'gstr1_sections',
  'gstr2b_imports',
  'gstr2b_entries',
  'itc_register',
  'rcm_entries',
  'einvoices',
  'eway_bills',
  'tds_challans',
  'form26as_imports',
  'form26as_entries',
] as const;

export const NEW_JOURNAL_SOURCES = ['gst', 'tds'] as const;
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
  'bank',
];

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
const HEADS = `
        "igst_paise" bigint NOT NULL DEFAULT 0,
        "cgst_paise" bigint NOT NULL DEFAULT 0,
        "sgst_paise" bigint NOT NULL DEFAULT 0,
        "cess_paise" bigint NOT NULL DEFAULT 0`;
/** "2026-11": a month; a quarterly return is keyed by the quarter's last month. */
const PERIOD = `"period" char(7) NOT NULL CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')`;

export class BooksGstCompliance1766217600000 implements MigrationInterface {
  name = 'BooksGstCompliance1766217600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    for (const s of NEW_JOURNAL_SOURCES)
      await q(`ALTER TYPE "books"."journal_source" ADD VALUE IF NOT EXISTS '${s}'`);

    await q(`
      ALTER TABLE "books"."gst_registrations"
        ADD COLUMN "itc_strict" boolean NOT NULL DEFAULT true,
        ADD COLUMN "gsp_status" varchar(16) NOT NULL DEFAULT 'not_connected',
        ADD COLUMN "portal_username" varchar(60),
        ADD CONSTRAINT "ck_gst_registrations_gsp_status" CHECK ("gsp_status" IN ('not_connected', 'connected', 'expired'))`);

    await q(`
      CREATE TABLE "books"."gst_returns" (${ORG},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        "return_type" varchar(8) NOT NULL,
        ${PERIOD},
        "period_from" date NOT NULL,
        "period_to" date NOT NULL,
        "status" varchar(10) NOT NULL DEFAULT 'prepared',
        "summary" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "payload" jsonb,
        "document_ids" uuid[] NOT NULL DEFAULT '{}',
        "issues" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "prepared_at" timestamptz NOT NULL DEFAULT now(),
        "prepared_by" varchar(128) NOT NULL,
        "filed_on" date,
        "arn" varchar(20),
        "filed_by" varchar(128),
        "journal_id" uuid ${REF('journals')},${AUDIT},
        CONSTRAINT "uq_gst_returns_period" UNIQUE ("gst_registration_id", "return_type", "period"),
        CONSTRAINT "ck_gst_returns_type" CHECK ("return_type" IN ('gstr1', 'gstr3b')),
        CONSTRAINT "ck_gst_returns_status" CHECK ("status" IN ('prepared', 'filed')),
        CONSTRAINT "ck_gst_returns_filed" CHECK ("status" <> 'filed' OR ("arn" IS NOT NULL AND "filed_on" IS NOT NULL)),
        CONSTRAINT "ck_gst_returns_dates" CHECK ("period_from" <= "period_to"))`);

    await q(`
      CREATE TABLE "books"."gstr1_sections" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "return_id" uuid NOT NULL REFERENCES "books"."gst_returns" ("id") ON DELETE CASCADE,
        "section" varchar(8) NOT NULL,
        "rows" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "document_ids" uuid[] NOT NULL DEFAULT '{}',
        "taxable_paise" bigint NOT NULL DEFAULT 0,
        "tax_paise" bigint NOT NULL DEFAULT 0,
        CONSTRAINT "uq_gstr1_sections" UNIQUE ("return_id", "section"))`);

    await q(`
      CREATE TABLE "books"."gstr2b_imports" (${ORG},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        ${PERIOD},
        "file_name" varchar(200),
        "generated_on" date,
        "rows_read" integer NOT NULL DEFAULT 0,
        "imported_by" varchar(128) NOT NULL,
        "imported_at" timestamptz NOT NULL DEFAULT now())`);

    await q(`
      CREATE TABLE "books"."gstr2b_entries" (${ORG},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        ${PERIOD},
        "import_id" uuid NOT NULL ${REF('gstr2b_imports')},
        "doc_type" varchar(4) NOT NULL,
        "supplier_gstin" char(15) NOT NULL,
        "supplier_name" varchar(200),
        "invoice_no" varchar(40) NOT NULL,
        "invoice_date" date NOT NULL,
        "invoice_value_paise" bigint NOT NULL DEFAULT 0,
        "place_of_supply" char(2),
        "reverse_charge" boolean NOT NULL DEFAULT false,
        "taxable_paise" bigint NOT NULL DEFAULT 0,${HEADS},
        "itc_available" boolean NOT NULL DEFAULT true,
        "itc_reason" varchar(80),
        "supplier_filed_on" date,
        "match_status" varchar(16) NOT NULL DEFAULT 'not_in_books',
        "bill_id" uuid ${REF('bills')},
        "vendor_credit_id" uuid ${REF('vendor_credits')},
        "differences" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "action" varchar(12) NOT NULL DEFAULT 'pending',
        "action_note" text,
        "action_by" varchar(128),
        "action_at" timestamptz,
        "raw" jsonb NOT NULL DEFAULT '{}'::jsonb,${AUDIT},
        CONSTRAINT "uq_gstr2b_entries_doc" UNIQUE ("gst_registration_id", "period", "supplier_gstin", "doc_type", "invoice_no"),
        CONSTRAINT "ck_gstr2b_entries_doc_type" CHECK ("doc_type" IN ('inv', 'cn', 'dn')),
        CONSTRAINT "ck_gstr2b_entries_match" CHECK ("match_status" IN ('matched', 'mismatch', 'not_in_books')),
        CONSTRAINT "ck_gstr2b_entries_action" CHECK ("action" IN ('pending', 'accepted', 'disputed'))
      )`);

    await q(`
      CREATE TABLE "books"."itc_register" (${ORG},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        ${PERIOD},
        "kind" varchar(10) NOT NULL,
        "reason_code" varchar(16) NOT NULL,
        "bill_id" uuid ${REF('bills')},${HEADS},
        "reason" text NOT NULL,
        "journal_id" uuid ${REF('journals')},
        "status" varchar(8) NOT NULL DEFAULT 'posted',${AUDIT},
        CONSTRAINT "ck_itc_register_kind" CHECK ("kind" IN ('reversal', 'reclaim')),
        CONSTRAINT "ck_itc_register_reason" CHECK ("reason_code" IN ('rule_37', 'section_17_5', 'rule_42_43', 'gifts_samples', 'not_received', 'other')),
        CONSTRAINT "ck_itc_register_amount" CHECK ("igst_paise" >= 0 AND "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "cess_paise" >= 0
          AND "igst_paise" + "cgst_paise" + "sgst_paise" + "cess_paise" > 0),
        CONSTRAINT "ck_itc_register_status" CHECK ("status" IN ('posted', 'void')))`);

    await q(`
      CREATE TABLE "books"."rcm_entries" (${ORG},
        "gst_registration_id" uuid NOT NULL ${REF('gst_registrations')},
        "source_kind" varchar(8) NOT NULL,
        "source_id" uuid NOT NULL,
        "self_invoice_no" varchar(40) NOT NULL,
        "self_invoice_date" date NOT NULL,
        ${PERIOD},
        "supplier_name" varchar(200) NOT NULL,
        "supplier_gstin" char(15),
        "taxable_paise" bigint NOT NULL,${HEADS},
        "itc_claimed" boolean NOT NULL,${AUDIT},
        CONSTRAINT "uq_rcm_entries_source" UNIQUE ("source_kind", "source_id"),
        CONSTRAINT "uq_rcm_entries_no" UNIQUE ("organisation_id", "entity_id", "self_invoice_no"),
        CONSTRAINT "ck_rcm_entries_kind" CHECK ("source_kind" IN ('bill', 'expense')))`);

    await q(`
      CREATE TABLE "books"."einvoices" (${ORG},
        "document_kind" varchar(12) NOT NULL,
        "document_id" uuid NOT NULL,
        "document_no" varchar(40) NOT NULL,
        "status" varchar(10) NOT NULL,
        "source" varchar(8) NOT NULL,
        "irn" char(64),
        "ack_no" varchar(20),
        "ack_date" timestamptz,
        "signed_qr" text,
        "signed_invoice" text,
        "error_code" varchar(32),
        "error_message" text,
        "guidance" text,
        "cancelled_at" timestamptz,
        "cancel_reason_code" smallint,
        "cancel_remarks" varchar(100),
        "gsp_request_id" varchar(64),
        "payload" jsonb,${AUDIT},
        CONSTRAINT "ck_einvoices_kind" CHECK ("document_kind" IN ('invoice', 'credit_note')),
        CONSTRAINT "ck_einvoices_status" CHECK ("status" IN ('generated', 'cancelled', 'failed')),
        CONSTRAINT "ck_einvoices_source" CHECK ("source" IN ('gsp', 'manual', 'test')),
        CONSTRAINT "ck_einvoices_irn" CHECK ("status" = 'failed' OR ("irn" IS NOT NULL AND "ack_no" IS NOT NULL)),
        CONSTRAINT "ck_einvoices_cancel" CHECK ("status" <> 'cancelled' OR ("cancelled_at" IS NOT NULL AND "cancel_reason_code" BETWEEN 1 AND 4)))`);
    await q(
      `CREATE UNIQUE INDEX "uq_einvoices_active" ON "books"."einvoices" ("document_kind", "document_id") WHERE "status" = 'generated'`,
    );
    await q(
      `CREATE UNIQUE INDEX "uq_einvoices_irn" ON "books"."einvoices" ("irn") WHERE "irn" IS NOT NULL`,
    );

    await q(`
      CREATE TABLE "books"."eway_bills" (${ORG},
        "document_kind" varchar(12) NOT NULL,
        "document_id" uuid NOT NULL,
        "document_no" varchar(40) NOT NULL,
        "status" varchar(10) NOT NULL,
        "source" varchar(8) NOT NULL,
        "ewb_no" varchar(12),
        "ewb_date" timestamptz,
        "valid_until" timestamptz,
        "from_pincode" char(6),
        "to_pincode" char(6),
        "distance_km" integer NOT NULL,
        "transport_mode" varchar(6) NOT NULL,
        "vehicle_type" varchar(8) NOT NULL DEFAULT 'regular',
        "vehicle_no" varchar(15),
        "transporter_id" varchar(15),
        "transporter_name" varchar(100),
        "transport_doc_no" varchar(20),
        "transport_doc_date" date,
        "part_b_history" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "extensions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "error_message" text,
        "guidance" text,
        "cancelled_at" timestamptz,
        "cancel_reason_code" smallint,
        "cancel_remarks" varchar(100),
        "payload" jsonb,${AUDIT},
        CONSTRAINT "ck_eway_bills_kind" CHECK ("document_kind" IN ('invoice', 'challan')),
        CONSTRAINT "ck_eway_bills_status" CHECK ("status" IN ('active', 'cancelled', 'failed')),
        CONSTRAINT "ck_eway_bills_source" CHECK ("source" IN ('gsp', 'manual', 'test')),
        CONSTRAINT "ck_eway_bills_mode" CHECK ("transport_mode" IN ('road', 'rail', 'air', 'ship')),
        CONSTRAINT "ck_eway_bills_vehicle_type" CHECK ("vehicle_type" IN ('regular', 'odc')),
        CONSTRAINT "ck_eway_bills_distance" CHECK ("distance_km" BETWEEN 0 AND 4000),
        CONSTRAINT "ck_eway_bills_number" CHECK ("status" = 'failed' OR "ewb_no" IS NOT NULL))`);
    await q(
      `CREATE UNIQUE INDEX "uq_eway_bills_active" ON "books"."eway_bills" ("document_kind", "document_id") WHERE "status" = 'active'`,
    );

    await q(`
      CREATE TABLE "books"."tds_challans" (${ORG},
        "section" varchar(12) NOT NULL,
        "fy" char(7) NOT NULL,
        "quarter" smallint NOT NULL CHECK ("quarter" BETWEEN 1 AND 4),
        "tax_paise" bigint NOT NULL,
        "surcharge_paise" bigint NOT NULL DEFAULT 0,
        "cess_paise" bigint NOT NULL DEFAULT 0,
        "interest_paise" bigint NOT NULL DEFAULT 0,
        "fee_paise" bigint NOT NULL DEFAULT 0,
        "other_paise" bigint NOT NULL DEFAULT 0,
        "total_paise" bigint NOT NULL,
        "challan_date" date NOT NULL,
        "bsr_code" char(7) NOT NULL,
        "challan_serial" varchar(5) NOT NULL,
        "minor_head" char(3) NOT NULL DEFAULT '200',
        "paid_from_account_id" uuid ${REF('accounts')},
        "journal_id" uuid ${REF('journals')},
        "status" varchar(8) NOT NULL DEFAULT 'active',
        "notes" text,${AUDIT},
        CONSTRAINT "uq_tds_challans_cin" UNIQUE ("organisation_id", "entity_id", "bsr_code", "challan_date", "challan_serial"),
        CONSTRAINT "ck_tds_challans_bsr" CHECK ("bsr_code" ~ '^[0-9]{7}$' AND "challan_serial" ~ '^[0-9]{1,5}$'),
        CONSTRAINT "ck_tds_challans_total" CHECK ("tax_paise" >= 0 AND "surcharge_paise" >= 0 AND "cess_paise" >= 0
          AND "interest_paise" >= 0 AND "fee_paise" >= 0 AND "other_paise" >= 0
          AND "total_paise" = "tax_paise" + "surcharge_paise" + "cess_paise" + "interest_paise" + "fee_paise" + "other_paise"
          AND "total_paise" > 0),
        CONSTRAINT "ck_tds_challans_status" CHECK ("status" IN ('active', 'void')))`);
    await q(`
      ALTER TABLE "books"."tds_deductions"
        ADD CONSTRAINT "fk_tds_deductions_challan" FOREIGN KEY ("challan_id") ${REF('tds_challans')}`);

    await q(`
      CREATE TABLE "books"."form26as_imports" (${ORG},
        "fy" char(7) NOT NULL,
        "file_name" varchar(200),
        "rows_read" integer NOT NULL DEFAULT 0,
        "imported_by" varchar(128) NOT NULL,
        "imported_at" timestamptz NOT NULL DEFAULT now())`);

    await q(`
      CREATE TABLE "books"."form26as_entries" (${ORG},
        "import_id" uuid NOT NULL ${REF('form26as_imports')},
        "fy" char(7) NOT NULL,
        "kind" varchar(4) NOT NULL DEFAULT 'tds',
        "deductor_name" varchar(200) NOT NULL,
        "deductor_tan" char(10) NOT NULL,
        "section" varchar(12) NOT NULL,
        "txn_date" date NOT NULL,
        "amount_paid_paise" bigint NOT NULL DEFAULT 0,
        "tax_paise" bigint NOT NULL,
        "booking_status" varchar(2),
        "match_status" varchar(16) NOT NULL DEFAULT 'not_in_books',
        "contact_id" uuid ${REF('contacts')},
        "matched_paise" bigint NOT NULL DEFAULT 0,
        "note" text,
        "raw" jsonb NOT NULL DEFAULT '{}'::jsonb,${AUDIT},
        CONSTRAINT "ck_form26as_entries_kind" CHECK ("kind" IN ('tds', 'tcs')),
        CONSTRAINT "ck_form26as_entries_match" CHECK ("match_status" IN ('matched', 'mismatch', 'not_in_books')))`);

    for (const table of GST_COMPLIANCE_TABLES) {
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
    await q(`ALTER TABLE "books"."tds_deductions" DROP CONSTRAINT "fk_tds_deductions_challan"`);
    for (const table of [...GST_COMPLIANCE_TABLES].reverse())
      await q(`DROP TABLE "books"."${table}"`);
    await q(`
      ALTER TABLE "books"."gst_registrations"
        DROP CONSTRAINT "ck_gst_registrations_gsp_status",
        DROP COLUMN "itc_strict",
        DROP COLUMN "gsp_status",
        DROP COLUMN "portal_username"`);
    // Postgres cannot drop one enum value: rebuild the type without `gst` and `tds`. Fails, as
    // it should, if any journal still has those sources.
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
