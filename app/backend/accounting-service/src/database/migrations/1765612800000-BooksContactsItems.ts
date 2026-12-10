import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B3a — contacts and items (docs/accounting/06-b3a-contacts-items.md).
 *  - contacts: customers and vendors of an entity (Spec 3 `contacts_ext`, Books-local per
 *    ADR-B001 until a masters service exists), with GST treatment, addresses, terms;
 *  - items: goods and services sold or bought (`items_ext`), with HSN/SAC, tax code, prices
 *    and default accounts.
 * `external_refs` holds ids from other modules (OMS customer, WMS SKU) so step 3 can link
 * records through events without Books reading their tables.
 */
export const CONTACT_TABLES = ['contacts', 'items'] as const;

const AUDIT = `
  "created_by" varchar(128) NOT NULL DEFAULT 'system',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1`;
const ENTITY = `
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organisation_id" uuid NOT NULL,
  "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT`;
const ACCOUNT_FK = `REFERENCES "books"."accounts" ("id") ON DELETE RESTRICT`;

export class BooksContactsItems1765612800000 implements MigrationInterface {
  name = 'BooksContactsItems1765612800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`
      CREATE TABLE "books"."contacts" (${ENTITY},
        "is_customer" boolean NOT NULL DEFAULT false,
        "is_vendor" boolean NOT NULL DEFAULT false,
        "display_name" varchar(200) NOT NULL,
        "company_name" varchar(200),
        "email" varchar(200),
        "phone" varchar(32),
        "gst_treatment" varchar(24) NOT NULL,
        "gstin" char(15),
        "pan" char(10),
        "place_of_supply" char(2),
        "billing_address" jsonb,
        "shipping_address" jsonb,
        "contact_persons" jsonb NOT NULL DEFAULT '[]',
        "payment_terms_days" integer,
        "credit_limit_paise" bigint,
        "credit_hold" boolean NOT NULL DEFAULT false,
        "currency" char(3) NOT NULL DEFAULT 'INR',
        "receivable_account_id" uuid ${ACCOUNT_FK},
        "payable_account_id" uuid ${ACCOUNT_FK},
        "deductee_kind" varchar(16),
        "tds_section" varchar(12),
        "msme_type" varchar(8),
        "udyam_number" varchar(19),
        "notes" text,
        "tags" text[] NOT NULL DEFAULT '{}',
        "external_refs" jsonb NOT NULL DEFAULT '{}',
        "source" varchar(12) NOT NULL DEFAULT 'manual',
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "pk_contacts" PRIMARY KEY ("id"),
        CONSTRAINT "ck_contacts_kind" CHECK ("is_customer" OR "is_vendor"),
        CONSTRAINT "ck_contacts_treatment" CHECK ("gst_treatment" IN ('registered', 'composition', 'unregistered', 'consumer', 'overseas', 'sez', 'deemed_export')),
        CONSTRAINT "ck_contacts_gstin" CHECK (
          ("gst_treatment" IN ('registered', 'composition', 'sez', 'deemed_export')) = ("gstin" IS NOT NULL)),
        CONSTRAINT "ck_contacts_pan" CHECK ("pan" IS NULL OR "pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
        CONSTRAINT "ck_contacts_terms" CHECK ("payment_terms_days" IS NULL OR "payment_terms_days" BETWEEN 0 AND 365),
        CONSTRAINT "ck_contacts_credit" CHECK ("credit_limit_paise" IS NULL OR "credit_limit_paise" >= 0),
        CONSTRAINT "ck_contacts_deductee" CHECK ("deductee_kind" IS NULL OR "deductee_kind" IN ('individual_huf', 'company', 'firm', 'other')),
        CONSTRAINT "ck_contacts_msme" CHECK ("msme_type" IS NULL OR "msme_type" IN ('micro', 'small', 'medium')),
        CONSTRAINT "ck_contacts_source" CHECK ("source" IN ('manual', 'import', 'oms', 'wms'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_contacts_name" ON "books"."contacts" ("organisation_id", "entity_id", lower("display_name"))`,
    );
    await q(
      `CREATE INDEX "ix_contacts_gstin" ON "books"."contacts" ("organisation_id", "entity_id", "gstin") WHERE "gstin" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_contacts_refs" ON "books"."contacts" USING gin ("external_refs" jsonb_path_ops)`,
    );

    await q(`
      CREATE TABLE "books"."items" (${ENTITY},
        "item_type" varchar(8) NOT NULL,
        "name" varchar(200) NOT NULL,
        "sku" varchar(64),
        "unit" varchar(16),
        "hsn_sac" varchar(8),
        "tax_code" varchar(32),
        "is_sellable" boolean NOT NULL DEFAULT true,
        "sales_price_paise" bigint,
        "sales_account_id" uuid ${ACCOUNT_FK},
        "sales_description" text,
        "is_purchasable" boolean NOT NULL DEFAULT false,
        "purchase_price_paise" bigint,
        "purchase_account_id" uuid ${ACCOUNT_FK},
        "purchase_description" text,
        "external_refs" jsonb NOT NULL DEFAULT '{}',
        "source" varchar(12) NOT NULL DEFAULT 'manual',
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT},
        CONSTRAINT "pk_items" PRIMARY KEY ("id"),
        CONSTRAINT "ck_items_type" CHECK ("item_type" IN ('goods', 'service')),
        CONSTRAINT "ck_items_use" CHECK ("is_sellable" OR "is_purchasable"),
        CONSTRAINT "ck_items_hsn" CHECK ("hsn_sac" IS NULL OR "hsn_sac" ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
        CONSTRAINT "ck_items_prices" CHECK (coalesce("sales_price_paise", 0) >= 0 AND coalesce("purchase_price_paise", 0) >= 0),
        CONSTRAINT "ck_items_sales_account" CHECK (NOT "is_sellable" OR "sales_account_id" IS NOT NULL),
        CONSTRAINT "ck_items_purchase_account" CHECK (NOT "is_purchasable" OR "purchase_account_id" IS NOT NULL),
        CONSTRAINT "ck_items_source" CHECK ("source" IN ('manual', 'import', 'oms', 'wms'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_items_name" ON "books"."items" ("organisation_id", "entity_id", lower("name"))`,
    );
    await q(
      `CREATE UNIQUE INDEX "uq_items_sku" ON "books"."items" ("organisation_id", "entity_id", lower("sku")) WHERE "sku" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_items_refs" ON "books"."items" USING gin ("external_refs" jsonb_path_ops)`,
    );

    for (const table of CONTACT_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...CONTACT_TABLES].reverse())
      await queryRunner.query(`DROP TABLE "books"."${table}"`);
  }
}
