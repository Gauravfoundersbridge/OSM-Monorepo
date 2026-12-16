import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P1-09: master data stubs (Build Spec 1 §9, §13). `locations` and `skus` are per organisation;
 * `pincodes` is platform-wide reference data (no organisation_id). Rows are loaded by
 * `npm run seed:master` (scripts/seed-master-data.mjs), not by this migration.
 */
export class MasterDataStubs1765370400000 implements MigrationInterface {
  name = 'MasterDataStubs1765370400000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "locations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "code" varchar(32) NOT NULL,
        "name" varchar(255) NOT NULL,
        "type" varchar(16) NOT NULL,
        "address" jsonb NOT NULL,
        "pincode" char(6) NOT NULL,
        "gstin" varchar(15),
        "is_active" boolean NOT NULL DEFAULT true,
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "updated_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_locations" PRIMARY KEY ("id"),
        CONSTRAINT "ck_locations_type" CHECK ("type" IN ('warehouse', 'store', 'dark_store'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_locations_org_code" ON "locations" ("organisation_id", "code")`,
    );

    await q.query(`
      CREATE TABLE "skus" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "code" varchar(64) NOT NULL,
        "title" varchar(255) NOT NULL,
        "hsn_code" varchar(16),
        "weight_g" integer,
        "length_mm" integer,
        "breadth_mm" integer,
        "height_mm" integer,
        "mrp_paise" bigint,
        "tax_rate" numeric(5,2) NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "updated_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_skus" PRIMARY KEY ("id")
      )`);
    await q.query(`CREATE UNIQUE INDEX "uq_skus_org_code" ON "skus" ("organisation_id", "code")`);

    await q.query(`
      CREATE TABLE "pincodes" (
        "pincode" char(6) NOT NULL,
        "city" varchar(128) NOT NULL,
        "district" varchar(128) NOT NULL,
        "state" varchar(64) NOT NULL,
        "state_code" char(2) NOT NULL,
        "zone" varchar(16) NOT NULL,
        "is_metro" boolean NOT NULL DEFAULT false,
        "is_serviceable_hint" boolean NOT NULL DEFAULT true,
        "lat" numeric(9,6),
        "lng" numeric(9,6),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_pincodes" PRIMARY KEY ("pincode"),
        CONSTRAINT "ck_pincodes_format" CHECK ("pincode" ~ '^[1-9][0-9]{5}$'),
        CONSTRAINT "ck_pincodes_zone" CHECK ("zone" IN ('north', 'south', 'east', 'west', 'north_east'))
      )`);
    // City search on the pincode lookup (GET /v1/pincodes?search=).
    await q.query(`CREATE INDEX "ix_pincodes_city" ON "pincodes" (lower("city"))`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_pincodes_city"`);
    await q.query(`DROP TABLE "pincodes"`);
    await q.query(`DROP INDEX "uq_skus_org_code"`);
    await q.query(`DROP TABLE "skus"`);
    await q.query(`DROP INDEX "uq_locations_org_code"`);
    await q.query(`DROP TABLE "locations"`);
  }
}
