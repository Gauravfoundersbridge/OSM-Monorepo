import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 8 couriers (Build Spec 1 §13, §12 `platform.connection.health_changed`; design note 09):
 * connection health per courier account, and a pre-fetched AWB pool for couriers that hand out
 * AWB ranges (Ecom Express per mode, Delhivery bulk waybill pre-fetch).
 */
export class CourierHealthAndAwbPool1765440000000 implements MigrationInterface {
  name = 'CourierHealthAndAwbPool1765440000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "courier_accounts"
        ADD COLUMN "health" varchar(10) NOT NULL DEFAULT 'unknown',
        ADD COLUMN "health_changed_at" timestamptz,
        ADD COLUMN "last_success_at" timestamptz,
        ADD COLUMN "last_error" varchar(500),
        ADD COLUMN "last_error_at" timestamptz,
        ADD COLUMN "consecutive_failures" integer NOT NULL DEFAULT 0`);
    await q.query(
      `ALTER TABLE "courier_accounts" ADD CONSTRAINT "ck_courier_accounts_health" CHECK ("health" IN ('unknown', 'ok', 'degraded', 'down'))`,
    );

    await q.query(`
      CREATE TABLE "courier_awb_pool" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "courier_account_id" uuid NOT NULL,
        "pool" varchar(16) NOT NULL DEFAULT 'default',
        "awb" varchar(64) NOT NULL,
        "status" varchar(8) NOT NULL DEFAULT 'free',
        "fetched_at" timestamptz NOT NULL DEFAULT now(),
        "used_at" timestamptz,
        "shipment_id" uuid,
        CONSTRAINT "pk_courier_awb_pool" PRIMARY KEY ("id"),
        CONSTRAINT "fk_courier_awb_pool_account" FOREIGN KEY ("courier_account_id") REFERENCES "courier_accounts" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_courier_awb_pool_status" CHECK ("status" IN ('free', 'used', 'void'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_courier_awb_pool_account_awb" ON "courier_awb_pool" ("courier_account_id", "awb")`,
    );
    await q.query(
      `CREATE INDEX "ix_courier_awb_pool_free" ON "courier_awb_pool" ("courier_account_id", "pool", "fetched_at") WHERE "status" = 'free'`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "courier_awb_pool"`);
    await q.query(
      `ALTER TABLE "courier_accounts" DROP CONSTRAINT IF EXISTS "ck_courier_accounts_health"`,
    );
    await q.query(`
      ALTER TABLE "courier_accounts"
        DROP COLUMN "consecutive_failures",
        DROP COLUMN "last_error_at",
        DROP COLUMN "last_error",
        DROP COLUMN "last_success_at",
        DROP COLUMN "health_changed_at",
        DROP COLUMN "health"`);
  }
}
