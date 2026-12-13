import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 5 SLA track (Build Spec 1 §8.8 Allocation + SLA settings, §9 `order_settings`,
 * `sla_definitions`, §10 SLA): saved order settings, SLA definitions, location calendar
 * (timezone, business hours, holidays, priority), pickup cut-offs per location per courier,
 * SLA breaches and the `orders.sla_breached` flag.
 *
 * The §9 index `orders (tenant_id, ship_by) WHERE status IN ('confirmed','allocated','packed')`
 * already exists (`ix_orders_org_ship_by`, migration 1765280000000), so it is not created again.
 */
export class SlaAndOrderSettings1765410100000 implements MigrationInterface {
  name = 'SlaAndOrderSettings1765410100000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "order_settings" (
        "organisation_id" uuid NOT NULL,
        "settings" jsonb NOT NULL DEFAULT '{}',
        "version" integer NOT NULL DEFAULT 1,
        "updated_by" varchar(128),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_order_settings" PRIMARY KEY ("organisation_id")
      )`);

    await q.query(`
      CREATE TABLE "sla_definitions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "channel" varchar(32),
        "location_id" uuid,
        "kind" varchar(16) NOT NULL,
        "hours" integer NOT NULL,
        "business_hours_only" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_by" varchar(128),
        CONSTRAINT "pk_sla_definitions" PRIMARY KEY ("id"),
        CONSTRAINT "ck_sla_definitions_kind" CHECK ("kind" IN ('confirm', 'ship', 'pickup', 'deliver', 'ndr_response')),
        CONSTRAINT "ck_sla_definitions_hours" CHECK ("hours" > 0 AND "hours" <= 2160),
        CONSTRAINT "fk_sla_definitions_location" FOREIGN KEY ("location_id") REFERENCES "locations" ("id") ON DELETE CASCADE
      )`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_sla_definitions_scope" ON "sla_definitions" (
        "organisation_id", COALESCE("channel", ''),
        COALESCE("location_id", '00000000-0000-0000-0000-000000000000'::uuid), "kind")`);

    await q.query(`
      ALTER TABLE "locations"
        ADD COLUMN "timezone" varchar(64) NOT NULL DEFAULT 'Asia/Kolkata',
        ADD COLUMN "business_hours" jsonb NOT NULL DEFAULT '{"mon":["09:00","19:00"],"tue":["09:00","19:00"],"wed":["09:00","19:00"],"thu":["09:00","19:00"],"fri":["09:00","19:00"],"sat":["09:00","19:00"],"sun":null}',
        ADD COLUMN "holidays" date[] NOT NULL DEFAULT '{}',
        ADD COLUMN "priority" integer NOT NULL DEFAULT 100`);

    await q.query(`
      CREATE TABLE "location_cutoffs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "courier_account_id" uuid,
        "cutoff_time" varchar(5) NOT NULL,
        "days" smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_location_cutoffs" PRIMARY KEY ("id"),
        CONSTRAINT "ck_location_cutoffs_time" CHECK ("cutoff_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
        CONSTRAINT "ck_location_cutoffs_days" CHECK ("days" <@ '{1,2,3,4,5,6,7}'::smallint[]),
        CONSTRAINT "fk_location_cutoffs_location" FOREIGN KEY ("location_id") REFERENCES "locations" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_location_cutoffs_courier_account" FOREIGN KEY ("courier_account_id") REFERENCES "courier_accounts" ("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "ix_location_cutoffs_org_location" ON "location_cutoffs" ("organisation_id", "location_id")`,
    );

    await q.query(`
      CREATE TABLE "sla_breaches" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "shipment_id" uuid,
        "kind" varchar(16) NOT NULL,
        "due_at" timestamptz NOT NULL,
        "breached_at" timestamptz NOT NULL DEFAULT now(),
        "resolved_at" timestamptz,
        "reason_code" varchar(64),
        "note" text,
        "resolved_by" varchar(128),
        CONSTRAINT "pk_sla_breaches" PRIMARY KEY ("id"),
        CONSTRAINT "ck_sla_breaches_kind" CHECK ("kind" IN ('confirm', 'ship', 'pickup', 'deliver', 'ndr_response')),
        CONSTRAINT "fk_sla_breaches_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_sla_breaches_shipment" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE
      )`);
    // At most one open breach per order, shipment and kind.
    await q.query(`
      CREATE UNIQUE INDEX "uq_sla_breaches_open" ON "sla_breaches" (
        "order_id", COALESCE("shipment_id", '00000000-0000-0000-0000-000000000000'::uuid), "kind")
      WHERE "resolved_at" IS NULL`);
    await q.query(
      `CREATE INDEX "ix_sla_breaches_org_breached" ON "sla_breaches" ("organisation_id", "breached_at" DESC)`,
    );

    await q.query(`ALTER TABLE "orders" ADD COLUMN "sla_breached" boolean NOT NULL DEFAULT false`);
    await q.query(
      `CREATE INDEX "ix_orders_org_sla_breached" ON "orders" ("organisation_id") WHERE "sla_breached"`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_orders_org_sla_breached"`);
    await q.query(`ALTER TABLE "orders" DROP COLUMN "sla_breached"`);
    await q.query(`DROP TABLE "sla_breaches"`);
    await q.query(`DROP TABLE "location_cutoffs"`);
    await q.query(`
      ALTER TABLE "locations"
        DROP COLUMN "priority",
        DROP COLUMN "holidays",
        DROP COLUMN "business_hours",
        DROP COLUMN "timezone"`);
    await q.query(`DROP TABLE "sla_definitions"`);
    await q.query(`DROP TABLE "order_settings"`);
  }
}
