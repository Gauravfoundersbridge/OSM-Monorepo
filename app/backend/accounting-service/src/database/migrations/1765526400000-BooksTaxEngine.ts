import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B2 — tax engine (docs/accounting/04-b2-tax.md):
 *  - gst_registrations: one row per GSTIN of an entity (a branch), with its settings;
 *  - tax_rates: the entity's GST rates (Zoho "Taxes"), versioned by effective date;
 *  - tax_settings: TDS deductor details and TDS/TCS switches per entity;
 *  - tds_certificates: lower or nil deduction certificates (s.197) received from deductees;
 *  - tds_deductions: TDS the entity deducts, kept for threshold tracking and the register.
 * The tax law itself (rates of sections, limits) lives in code (src/tax/rules), versioned
 * by date and unit-tested, not in these tables.
 */
export const TAX_TABLES = [
  'gst_registrations',
  'tax_rates',
  'tax_settings',
  'tds_certificates',
  'tds_deductions',
] as const;

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const ENTITY = `
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organisation_id" uuid NOT NULL,
  "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT`;

export class BooksTaxEngine1765526400000 implements MigrationInterface {
  name = 'BooksTaxEngine1765526400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`
      CREATE TABLE "books"."gst_registrations" (${ENTITY},
        "gstin" char(15) NOT NULL,
        "legal_name" varchar(200) NOT NULL,
        "trade_name" varchar(200),
        "state_code" char(2) NOT NULL,
        "registration_type" varchar(24) NOT NULL DEFAULT 'regular',
        "filing_frequency" varchar(16) NOT NULL DEFAULT 'monthly',
        "effective_from" date NOT NULL,
        "cancelled_on" date,
        "is_primary" boolean NOT NULL DEFAULT false,
        "aato_above_5cr" boolean NOT NULL DEFAULT false,
        "einvoice_from" date,
        "eway_bill_enabled" boolean NOT NULL DEFAULT true,
        "lut_number" varchar(40),
        "lut_valid_from" date,
        "lut_valid_to" date,
        "round_off" boolean NOT NULL DEFAULT true,
        "address" jsonb,
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "pk_gst_registrations" PRIMARY KEY ("id"),
        CONSTRAINT "ck_gst_registrations_state" CHECK ("state_code" = left("gstin", 2)),
        CONSTRAINT "ck_gst_registrations_type" CHECK ("registration_type" IN ('regular', 'composition', 'sez_unit', 'sez_developer', 'casual')),
        CONSTRAINT "ck_gst_registrations_frequency" CHECK ("filing_frequency" IN ('monthly', 'quarterly')),
        CONSTRAINT "ck_gst_registrations_cancelled" CHECK ("cancelled_on" IS NULL OR "cancelled_on" >= "effective_from"),
        CONSTRAINT "ck_gst_registrations_lut" CHECK (("lut_number" IS NULL) = ("lut_valid_from" IS NULL) AND ("lut_valid_to" IS NULL OR "lut_valid_to" >= "lut_valid_from"))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_gst_registrations_gstin" ON "books"."gst_registrations" ("organisation_id", "gstin")`,
    );
    await q(
      `CREATE UNIQUE INDEX "uq_gst_registrations_primary" ON "books"."gst_registrations" ("organisation_id", "entity_id") WHERE "is_primary"`,
    );

    await q(`
      CREATE TABLE "books"."tax_rates" (${ENTITY},
        "code" varchar(32) NOT NULL,
        "name" varchar(80) NOT NULL,
        "kind" varchar(16) NOT NULL,
        "rate_bp" integer NOT NULL,
        "cess_bp" integer NOT NULL DEFAULT 0,
        "cess_per_unit_paise" bigint NOT NULL DEFAULT 0,
        "effective_from" date NOT NULL,
        "effective_to" date,
        "is_active" boolean NOT NULL DEFAULT true,
        "is_system" boolean NOT NULL DEFAULT false,${AUDIT},
        CONSTRAINT "pk_tax_rates" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tax_rates_kind" CHECK ("kind" IN ('gst', 'exempt', 'nil_rated', 'non_gst')),
        CONSTRAINT "ck_tax_rates_rate" CHECK ("rate_bp" BETWEEN 0 AND 10000 AND ("kind" = 'gst' OR "rate_bp" = 0)),
        CONSTRAINT "ck_tax_rates_cess" CHECK ("cess_bp" BETWEEN 0 AND 100000 AND "cess_per_unit_paise" >= 0 AND ("kind" = 'gst' OR ("cess_bp" = 0 AND "cess_per_unit_paise" = 0))),
        CONSTRAINT "ck_tax_rates_range" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from"),
        CONSTRAINT "ck_tax_rates_code" CHECK ("code" ~ '^[A-Z0-9._-]+$')
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_tax_rates_version" ON "books"."tax_rates" ("organisation_id", "entity_id", "code", "effective_from")`,
    );
    // At most one open (current) version per code.
    await q(
      `CREATE UNIQUE INDEX "uq_tax_rates_open" ON "books"."tax_rates" ("organisation_id", "entity_id", "code") WHERE "effective_to" IS NULL`,
    );

    await q(`
      CREATE TABLE "books"."tax_settings" (${ENTITY},
        "tan" char(10),
        "deductor_category" varchar(24) NOT NULL DEFAULT 'company',
        "responsible_person" varchar(120),
        "responsible_designation" varchar(80),
        "tds_enabled" boolean NOT NULL DEFAULT true,
        "deducts_194q" boolean NOT NULL DEFAULT false,
        "tcs_206c1h_enabled" boolean NOT NULL DEFAULT false,${AUDIT},
        CONSTRAINT "pk_tax_settings" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tax_settings_tan" CHECK ("tan" IS NULL OR "tan" ~ '^[A-Z]{4}[0-9]{5}[A-Z]$')
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_tax_settings_entity" ON "books"."tax_settings" ("organisation_id", "entity_id")`,
    );

    await q(`
      CREATE TABLE "books"."tds_certificates" (${ENTITY},
        "party_id" uuid,
        "deductee_name" varchar(200) NOT NULL,
        "pan" char(10) NOT NULL,
        "section" varchar(12) NOT NULL,
        "certificate_no" varchar(40) NOT NULL,
        "rate_bp" integer NOT NULL,
        "limit_paise" bigint NOT NULL,
        "valid_from" date NOT NULL,
        "valid_to" date NOT NULL,
        "notes" text,
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "pk_tds_certificates" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tds_certificates_rate" CHECK ("rate_bp" BETWEEN 0 AND 10000),
        CONSTRAINT "ck_tds_certificates_limit" CHECK ("limit_paise" > 0),
        CONSTRAINT "ck_tds_certificates_range" CHECK ("valid_to" >= "valid_from")
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_tds_certificates_no" ON "books"."tds_certificates" ("organisation_id", "entity_id", "certificate_no")`,
    );

    await q(`
      CREATE TABLE "books"."tds_deductions" (${ENTITY},
        "party_id" uuid,
        "deductee_key" varchar(64) NOT NULL,
        "deductee_name" varchar(200) NOT NULL,
        "pan" char(10),
        "deductee_kind" varchar(16) NOT NULL,
        "section" varchar(12) NOT NULL,
        "txn_date" date NOT NULL,
        "fy" char(7) NOT NULL,
        "quarter" smallint NOT NULL,
        "base_paise" bigint NOT NULL,
        "taxable_base_paise" bigint NOT NULL,
        "rate_bp" integer NOT NULL,
        "tds_paise" bigint NOT NULL,
        "reason" varchar(24) NOT NULL,
        "certificate_id" uuid REFERENCES "books"."tds_certificates" ("id") ON DELETE RESTRICT,
        "certificate_base_paise" bigint NOT NULL DEFAULT 0,
        "source_kind" varchar(16) NOT NULL DEFAULT 'manual',
        "source_id" uuid,
        "reference" varchar(64),
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE SET NULL,
        "challan_id" uuid,
        "status" varchar(12) NOT NULL DEFAULT 'active',
        "reversal_reason" text,${AUDIT},
        CONSTRAINT "pk_tds_deductions" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tds_deductions_kind" CHECK ("deductee_kind" IN ('individual_huf', 'company', 'firm', 'other')),
        CONSTRAINT "ck_tds_deductions_amounts" CHECK ("base_paise" > 0 AND "taxable_base_paise" >= 0 AND "tds_paise" >= 0 AND "certificate_base_paise" >= 0),
        CONSTRAINT "ck_tds_deductions_quarter" CHECK ("quarter" BETWEEN 1 AND 4),
        CONSTRAINT "ck_tds_deductions_source" CHECK ("source_kind" IN ('bill', 'payment', 'advance', 'manual')),
        CONSTRAINT "ck_tds_deductions_status" CHECK ("status" IN ('active', 'reversed') AND ("status" = 'active' OR "reversal_reason" IS NOT NULL))
      )`);
    await q(
      `CREATE INDEX "ix_tds_deductions_threshold" ON "books"."tds_deductions" ("organisation_id", "entity_id", "section", "deductee_key", "fy") WHERE "status" = 'active'`,
    );
    await q(
      `CREATE INDEX "ix_tds_deductions_register" ON "books"."tds_deductions" ("organisation_id", "entity_id", "fy", "quarter")`,
    );

    for (const table of TAX_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...TAX_TABLES].reverse())
      await queryRunner.query(`DROP TABLE "books"."${table}"`);
  }
}
