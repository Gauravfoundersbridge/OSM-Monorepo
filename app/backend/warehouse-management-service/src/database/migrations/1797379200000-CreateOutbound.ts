import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const SEQUENCES = ['wave_no_seq', 'picklist_no_seq', 'count_task_no_seq'];

/**
 * WMS migration 0007 (P7-DB-01; task.md §6.1, §6.4, §7.7): pick strategies and wave rules,
 * the ready-to-pick projection of OMS orders (`outbound_orders`), waves, pick lists with
 * their lines, totes, and the minimal `count_tasks` table a short pick writes to (P9 adds
 * plans, lines and submission).
 */
export class CreateOutbound1797379200000 implements MigrationInterface {
  name = 'CreateOutbound1797379200000';

  public async up(q: QueryRunner): Promise<void> {
    for (const seq of SEQUENCES) await q.query(`CREATE SEQUENCE "wms"."${seq}" START 1001`);

    // ---- rules (task.md §6.1 generic rule shape: conditions → outcome, by priority)
    await q.query(`
      CREATE TABLE "wms"."pick_strategies" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "name" text NOT NULL,
        "priority" int NOT NULL,
        "conditions" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "outcome" jsonb NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "ck_wms_pick_strategies_priority" CHECK ("priority" > 0),
        CONSTRAINT "ck_wms_pick_strategies_outcome" CHECK ("outcome" ->> 'allocation' IN ('fefo', 'fifo'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_pick_strategies_location" ON "wms"."pick_strategies" ("location_id", "priority") WHERE "is_active"`,
    );
    await q.query(`
      CREATE TABLE "wms"."wave_rules" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "name" text NOT NULL,
        "priority" int NOT NULL,
        "conditions" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "outcome" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "ck_wms_wave_rules_priority" CHECK ("priority" > 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_wave_rules_location" ON "wms"."wave_rules" ("location_id", "priority") WHERE "is_active"`,
    );

    // ---- waves
    await q.query(`
      CREATE TABLE "wms"."waves" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "wave_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL,
        "rule_id" uuid REFERENCES "wms"."wave_rules" ("id"),
        "criteria" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "status" text NOT NULL DEFAULT 'draft',
        "order_count" int NOT NULL DEFAULT 0,
        "line_count" int NOT NULL DEFAULT 0,
        "unit_count" numeric(14,3) NOT NULL DEFAULT 0,
        "picklist_count" int NOT NULL DEFAULT 0,
        "released_at" timestamptz,
        "released_by" uuid,
        "completed_at" timestamptz,
        "cancelled_reason" text,
        ${STD},
        CONSTRAINT "uq_wms_waves_no" UNIQUE ("organisation_id", "wave_no"),
        CONSTRAINT "ck_wms_waves_kind" CHECK ("kind" IN ('single', 'batch', 'cluster', 'transfer', 'mixed')),
        CONSTRAINT "ck_wms_waves_status" CHECK ("status" IN ('draft', 'released', 'picking', 'picked', 'packing', 'complete', 'cancelled'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_waves_location" ON "wms"."waves" ("organisation_id", "location_id", "status")`,
    );

    // ---- ready-to-pick projection, built from oms.order.allocated (task.md §7.7)
    await q.query(`
      CREATE TABLE "wms"."outbound_orders" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "order_id" text NOT NULL,
        "order_no" text,
        "allocation_id" text,
        "channel_id" text,
        "courier_account_id" text,
        "courier_mode" text,
        "cutoff_at" timestamptz,
        "priority" int NOT NULL DEFAULT 0,
        "ship_by" timestamptz,
        "min_shelf_life_days" int,
        "status" text NOT NULL DEFAULT 'ready',
        "wave_id" uuid REFERENCES "wms"."waves" ("id"),
        "lines" jsonb NOT NULL,
        "line_count" int NOT NULL,
        "unit_count" numeric(14,3) NOT NULL,
        "allocated_at" timestamptz NOT NULL DEFAULT now(),
        "source_event_id" text,
        "flagged_at" timestamptz,
        "flag_reason" text,
        "has_short" boolean NOT NULL DEFAULT false,
        "closed_at" timestamptz,
        "closed_reason" text,
        "closed_note" text,
        ${STD},
        CONSTRAINT "uq_wms_outbound_orders_order" UNIQUE ("organisation_id", "order_id"),
        CONSTRAINT "ck_wms_outbound_orders_status" CHECK ("status" IN ('ready', 'waved', 'picking', 'picked', 'packing', 'packed', 'dispatched', 'returned_to_oms', 'cancelled')),
        CONSTRAINT "ck_wms_outbound_orders_counts" CHECK ("line_count" > 0 AND "unit_count" > 0),
        CONSTRAINT "ck_wms_outbound_orders_wave" CHECK ("status" IN ('ready', 'returned_to_oms', 'cancelled') OR "wave_id" IS NOT NULL)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_outbound_orders_ready" ON "wms"."outbound_orders" ("organisation_id", "location_id", "status", "cutoff_at")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_outbound_orders_wave" ON "wms"."outbound_orders" ("wave_id")`,
    );

    // ---- totes (task.md §6.4)
    await q.query(`
      CREATE TABLE "wms"."totes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "code" text NOT NULL,
        "status" text NOT NULL DEFAULT 'available',
        "current_picklist_id" uuid,
        "current_order_id" text,
        ${STD},
        CONSTRAINT "uq_wms_totes_code" UNIQUE ("location_id", "code"),
        CONSTRAINT "ck_wms_totes_code" CHECK ("code" ~ '^[A-Z0-9-]{1,32}$'),
        CONSTRAINT "ck_wms_totes_status" CHECK ("status" IN ('available', 'in_use', 'inactive'))
      )`);

    // ---- pick lists + lines (task.md §6.4)
    await q.query(`
      CREATE TABLE "wms"."picklists" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "picklist_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "wave_id" uuid NOT NULL REFERENCES "wms"."waves" ("id"),
        "kind" text NOT NULL,
        "assigned_to" uuid,
        "tote_ids" text[] NOT NULL DEFAULT '{}',
        "status" text NOT NULL DEFAULT 'open',
        "order_count" int NOT NULL,
        "line_count" int NOT NULL,
        "unit_count" numeric(14,3) NOT NULL,
        "started_at" timestamptz,
        "completed_at" timestamptz,
        "bin_visits" int,
        "duration_s" int,
        "flagged_at" timestamptz,
        "flag_reason" text,
        ${STD},
        CONSTRAINT "uq_wms_picklists_no" UNIQUE ("organisation_id", "picklist_no"),
        CONSTRAINT "ck_wms_picklists_kind" CHECK ("kind" IN ('single', 'batch', 'cluster')),
        CONSTRAINT "ck_wms_picklists_status" CHECK ("status" IN ('open', 'assigned', 'in_progress', 'completed', 'cancelled'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_picklists_open" ON "wms"."picklists" ("organisation_id", "location_id", "status")`,
    );
    await q.query(`CREATE INDEX "ix_wms_picklists_wave" ON "wms"."picklists" ("wave_id")`);
    await q.query(`
      ALTER TABLE "wms"."totes" ADD CONSTRAINT "fk_wms_totes_picklist"
        FOREIGN KEY ("current_picklist_id") REFERENCES "wms"."picklists" ("id")`);
    await q.query(`
      CREATE TABLE "wms"."picklist_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "picklist_id" uuid NOT NULL REFERENCES "wms"."picklists" ("id") ON DELETE CASCADE,
        "sequence" int NOT NULL,
        "outbound_order_id" uuid NOT NULL REFERENCES "wms"."outbound_orders" ("id"),
        "order_id" text NOT NULL,
        "order_line_id" text NOT NULL,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "reservation_id" uuid REFERENCES "wms"."reservations" ("id"),
        "qty_to_pick" numeric(14,3) NOT NULL,
        "qty_picked" numeric(14,3) NOT NULL DEFAULT 0,
        "qty_short" numeric(14,3) NOT NULL DEFAULT 0,
        "tote_slot" int,
        "tote_id" uuid REFERENCES "wms"."totes" ("id"),
        "status" text NOT NULL DEFAULT 'open',
        "short_reason" text,
        "skipped_at" timestamptz,
        "picked_at" timestamptz,
        "picked_by" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" int NOT NULL DEFAULT 1,
        CONSTRAINT "ck_wms_picklist_lines_qty" CHECK (
          "qty_to_pick" > 0 AND "qty_picked" >= 0 AND "qty_short" >= 0 AND "qty_picked" + "qty_short" <= "qty_to_pick"),
        CONSTRAINT "ck_wms_picklist_lines_status" CHECK ("status" IN ('open', 'picked', 'short', 'cancelled'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_picklist_lines_picklist" ON "wms"."picklist_lines" ("picklist_id", "sequence")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_picklist_lines_order" ON "wms"."picklist_lines" ("outbound_order_id")`,
    );

    // ---- count tasks (task.md §6.4 count_tasks; P7 creates them on a short pick, P9 completes them)
    await q.query(`
      CREATE TABLE "wms"."count_tasks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "task_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "plan_id" uuid,
        "bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "source" text NOT NULL,
        "source_ref" text,
        "reason_code" text,
        "assigned_to" uuid,
        "status" text NOT NULL DEFAULT 'open',
        "started_at" timestamptz,
        "submitted_at" timestamptz,
        "recount_of" uuid REFERENCES "wms"."count_tasks" ("id"),
        "note" text,
        ${STD},
        CONSTRAINT "uq_wms_count_tasks_no" UNIQUE ("organisation_id", "task_no"),
        CONSTRAINT "ck_wms_count_tasks_source" CHECK ("source" IN ('short_pick', 'manual', 'plan')),
        CONSTRAINT "ck_wms_count_tasks_status" CHECK ("status" IN ('open', 'in_progress', 'submitted', 'cancelled'))
      )`);
    // One open short-pick count per bin: later shorts on the same bin join it.
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_count_tasks_open_short" ON "wms"."count_tasks" ("bin_id")
        WHERE "source" = 'short_pick' AND "status" IN ('open', 'in_progress')`);
    await q.query(
      `CREATE INDEX "ix_wms_count_tasks_open" ON "wms"."count_tasks" ("organisation_id", "location_id", "status")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "wms"."count_tasks"`);
    await q.query(`DROP TABLE "wms"."picklist_lines"`);
    await q.query(`ALTER TABLE "wms"."totes" DROP CONSTRAINT "fk_wms_totes_picklist"`);
    await q.query(`DROP TABLE "wms"."picklists"`);
    await q.query(`DROP TABLE "wms"."totes"`);
    await q.query(`DROP TABLE "wms"."outbound_orders"`);
    await q.query(`DROP TABLE "wms"."waves"`);
    await q.query(`DROP TABLE "wms"."wave_rules"`);
    await q.query(`DROP TABLE "wms"."pick_strategies"`);
    for (const seq of [...SEQUENCES].reverse()) await q.query(`DROP SEQUENCE "wms"."${seq}"`);
  }
}
