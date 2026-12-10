import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * P2-07: pincode coverage per courier account and mode, plus manual overrides (Build Spec 1
 * §8.6, §9). Both reference `courier_accounts` (created by 1765380000000) and are removed with
 * the account.
 */
export class Serviceability1765380100000 implements MigrationInterface {
  name = 'Serviceability1765380100000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "serviceability" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "pincode" char(6) NOT NULL,
        "mode" varchar(16) NOT NULL,
        "cod" boolean NOT NULL DEFAULT false,
        "prepaid" boolean NOT NULL DEFAULT true,
        "reverse" boolean NOT NULL DEFAULT false,
        "tat_days" integer,
        "source" varchar(16) NOT NULL DEFAULT 'manual',
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_serviceability" PRIMARY KEY ("id"),
        CONSTRAINT "ck_serviceability_mode" CHECK ("mode" IN ('surface', 'air', 'express')),
        CONSTRAINT "ck_serviceability_source" CHECK ("source" IN ('api', 'file', 'manual', 'seed')),
        CONSTRAINT "ck_serviceability_tat_days" CHECK ("tat_days" IS NULL OR "tat_days" >= 0),
        CONSTRAINT "fk_serviceability_courier_account" FOREIGN KEY ("courier_account_id")
          REFERENCES "courier_accounts" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_serviceability_org_account_pincode_mode" ON "serviceability" ("organisation_id", "courier_account_id", "pincode", "mode")`,
    );
    // Lookup by pincode across all accounts (§8.6 lookup tool, rate calculator).
    await q.query(
      `CREATE INDEX "ix_serviceability_org_pincode" ON "serviceability" ("organisation_id", "pincode")`,
    );

    await q.query(`
      CREATE TABLE "serviceability_overrides" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "pincode" char(6) NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "action" varchar(8) NOT NULL,
        "reason" varchar(255) NOT NULL,
        "created_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "expires_at" timestamptz,
        CONSTRAINT "pk_serviceability_overrides" PRIMARY KEY ("id"),
        CONSTRAINT "ck_serviceability_overrides_action" CHECK ("action" IN ('block', 'prefer')),
        CONSTRAINT "fk_serviceability_overrides_courier_account" FOREIGN KEY ("courier_account_id")
          REFERENCES "courier_accounts" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_serviceability_overrides_org_pincode_account" ON "serviceability_overrides" ("organisation_id", "pincode", "courier_account_id")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "uq_serviceability_overrides_org_pincode_account"`);
    await q.query(`DROP TABLE "serviceability_overrides"`);
    await q.query(`DROP INDEX "ix_serviceability_org_pincode"`);
    await q.query(`DROP INDEX "uq_serviceability_org_account_pincode_mode"`);
    await q.query(`DROP TABLE "serviceability"`);
  }
}
