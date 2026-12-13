import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 5 allocation track (Build Spec 1 §6.1, §8.7, §9 `allocations`, `allocation_rules`, §10;
 * design note 06). Ordered courier allocation rules with version snapshots, the allocation
 * decision log, channel-to-location rules, the split-parent flag on orders, and two WMS stand-in
 * tables (`wms_stub_stock`, `wms_stub_reservations`) that are dropped when the WMS stock API lands.
 * Addendum A5/A6: channel rules by state / SKU group with a default per channel; courier value and
 * dimension limits beside max weight / COD.
 */
export class Allocation1765410000000 implements MigrationInterface {
  name = 'Allocation1765410000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "allocation_rules" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "name" varchar(120) NOT NULL,
        "priority" integer,
        "conditions" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "outcome" jsonb NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "version" integer NOT NULL DEFAULT 1,
        "created_by" varchar(128),
        "updated_by" varchar(128),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_allocation_rules" PRIMARY KEY ("id"),
        CONSTRAINT "uq_allocation_rules_org_priority" UNIQUE ("organisation_id", "priority")
          DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT "ck_allocation_rules_priority" CHECK ("priority" IS NULL OR "priority" > 0)
      )`);
    await q.query(`
      CREATE TABLE "allocation_rule_versions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "rule_id" uuid NOT NULL,
        "version" integer NOT NULL,
        "snapshot" jsonb NOT NULL,
        "changed_by" varchar(128),
        "changed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_allocation_rule_versions" PRIMARY KEY ("id"),
        CONSTRAINT "uq_allocation_rule_versions_rule_version" UNIQUE ("rule_id", "version"),
        CONSTRAINT "fk_allocation_rule_versions_rule" FOREIGN KEY ("rule_id")
          REFERENCES "allocation_rules" ("id") ON DELETE CASCADE
      )`);
    await q.query(`
      CREATE TABLE "allocations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "courier_account_id" uuid,
        "mode" varchar(16),
        "decided_by" varchar(8) NOT NULL,
        "rule_id" uuid,
        "rule_version" integer,
        "strategy" varchar(32),
        "candidates" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "recommended" jsonb,
        "is_override" boolean NOT NULL DEFAULT false,
        "reason" text,
        "reservation_ids" uuid[] NOT NULL DEFAULT '{}',
        "status" varchar(12) NOT NULL DEFAULT 'active',
        "decided_at" timestamptz NOT NULL DEFAULT now(),
        "actor" varchar(128),
        CONSTRAINT "pk_allocations" PRIMARY KEY ("id"),
        CONSTRAINT "fk_allocations_order" FOREIGN KEY ("order_id")
          REFERENCES "orders" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_allocations_decided_by" CHECK ("decided_by" IN ('auto', 'user')),
        CONSTRAINT "ck_allocations_status" CHECK ("status" IN ('active', 'released', 'superseded'))
      )`);
    await q.query(
      `CREATE INDEX "ix_allocations_org_order_decided" ON "allocations" ("organisation_id", "order_id", "decided_at" DESC)`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_allocations_order_active" ON "allocations" ("order_id") WHERE "status" = 'active'`,
    );
    await q.query(`
      CREATE TABLE "location_channel_rules" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "channel" varchar(32) NOT NULL,
        "location_id" uuid NOT NULL,
        "priority" integer NOT NULL DEFAULT 100,
        "states" text[] NOT NULL DEFAULT '{}',
        "sku_codes" text[] NOT NULL DEFAULT '{}',
        "is_default" boolean NOT NULL DEFAULT false,
        CONSTRAINT "pk_location_channel_rules" PRIMARY KEY ("id"),
        CONSTRAINT "uq_location_channel_rules" UNIQUE ("organisation_id", "channel", "location_id"),
        CONSTRAINT "fk_location_channel_rules_location" FOREIGN KEY ("location_id")
          REFERENCES "locations" ("id") ON DELETE CASCADE
      )`);
    await q.query(`
      CREATE TABLE "wms_stub_stock" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "sku_id" uuid NOT NULL,
        "on_hand" integer NOT NULL DEFAULT 0,
        "reserved" integer NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_wms_stub_stock" PRIMARY KEY ("id"),
        CONSTRAINT "uq_wms_stub_stock_location_sku" UNIQUE ("location_id", "sku_id"),
        CONSTRAINT "fk_wms_stub_stock_location" FOREIGN KEY ("location_id")
          REFERENCES "locations" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_wms_stub_stock_sku" FOREIGN KEY ("sku_id")
          REFERENCES "skus" ("id") ON DELETE CASCADE,
        CONSTRAINT "ck_wms_stub_stock_qty"
          CHECK ("on_hand" >= 0 AND "reserved" >= 0 AND "reserved" <= "on_hand")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_stub_stock_org_sku" ON "wms_stub_stock" ("organisation_id", "sku_id")`,
    );
    await q.query(`
      CREATE TABLE "wms_stub_reservations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_line_id" uuid NOT NULL,
        "sku_id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "qty" integer NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'reserved',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "released_at" timestamptz,
        CONSTRAINT "pk_wms_stub_reservations" PRIMARY KEY ("id"),
        CONSTRAINT "ck_wms_stub_reservations_qty" CHECK ("qty" > 0),
        CONSTRAINT "ck_wms_stub_reservations_status"
          CHECK ("status" IN ('reserved', 'released', 'consumed'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_stub_reservations_org_line" ON "wms_stub_reservations" ("organisation_id", "order_line_id")`,
    );
    await q.query(`
      ALTER TABLE "courier_accounts"
        ADD COLUMN "max_declared_value_paise" bigint,
        ADD COLUMN "max_length_mm" integer,
        ADD COLUMN "max_width_mm" integer,
        ADD COLUMN "max_height_mm" integer`);
    await q.query(
      `ALTER TABLE "orders" ADD COLUMN "is_split_parent" boolean NOT NULL DEFAULT false`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "orders" DROP COLUMN "is_split_parent"`);
    await q.query(`
      ALTER TABLE "courier_accounts"
        DROP COLUMN "max_height_mm",
        DROP COLUMN "max_width_mm",
        DROP COLUMN "max_length_mm",
        DROP COLUMN "max_declared_value_paise"`);
    await q.query(`DROP TABLE "wms_stub_reservations"`);
    await q.query(`DROP TABLE "wms_stub_stock"`);
    await q.query(`DROP TABLE "location_channel_rules"`);
    await q.query(`DROP TABLE "allocations"`);
    await q.query(`DROP TABLE "allocation_rule_versions"`);
    await q.query(`DROP TABLE "allocation_rules"`);
  }
}
