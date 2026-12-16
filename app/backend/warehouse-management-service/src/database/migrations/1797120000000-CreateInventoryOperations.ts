import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const STATES = `'received','qc_hold','available','reserved','picked','packed','dispatched','returned','damaged','scrapped'`;

/**
 * A position is held when an active hold covers it by item, bin, batch or SKU (task.md §7.5).
 * Batch and SKU holds apply at their location, or everywhere when the hold has no location.
 */
const POSITION_HELD = `
  CREATE FUNCTION "wms"."position_held"(p_org uuid, p_item uuid, p_location uuid, p_bin uuid, p_sku uuid, p_batch uuid)
  RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
      SELECT 1 FROM wms.holds h
       WHERE h.organisation_id = p_org AND h.released_at IS NULL
         AND ((h.scope_kind = 'item' AND h.scope_id = p_item)
           OR (h.scope_kind = 'bin' AND h.scope_id = p_bin)
           OR (h.scope_kind = 'batch' AND h.scope_id = p_batch AND (h.location_id IS NULL OR h.location_id = p_location))
           OR (h.scope_kind = 'sku' AND h.scope_id = p_sku AND (h.location_id IS NULL OR h.location_id = p_location))))
  $$`;

/** Summary refresh as in migration 0003, plus held stock: it stays available but is not sellable. */
const refreshSummary = (withHolds: boolean): string => `
  CREATE OR REPLACE FUNCTION "wms"."refresh_stock_summary"(p_org uuid, p_location uuid, p_sku uuid) RETURNS void
  LANGUAGE plpgsql AS $$
  BEGIN
    INSERT INTO wms.stock_summary (organisation_id, location_id, sku_id)
    VALUES (p_org, p_location, p_sku) ON CONFLICT DO NOTHING;
    PERFORM 1 FROM wms.stock_summary WHERE location_id = p_location AND sku_id = p_sku FOR UPDATE;
    UPDATE wms.stock_summary s SET
      available_qty = x.available, sellable_available_qty = x.sellable, reserved_unpinned_qty = x.claimed,
      reserved_qty = x.reserved, received_qty = x.received, qc_hold_qty = x.qc_hold, picked_qty = x.picked,
      packed_qty = x.packed, damaged_qty = x.damaged, returned_qty = x.returned, in_transit_qty = x.in_transit,
      on_hand_qty = x.on_hand,${withHolds ? ' held_qty = x.held,' : ''} last_movement_at = coalesce(x.last_movement, s.last_movement_at), updated_at = now()
    FROM (
      SELECT
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'available'), 0) AS available,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'available' AND l.is_sellable AND l.status = 'active'
          AND (i.bin_id IS NULL OR (b.is_pickable AND b.status <> 'blocked' AND z.status = 'active' AND z.is_sellable_zone))
          AND (i.batch_id IS NULL OR (bt.status = 'active' AND (bt.expires_on IS NULL OR bt.expires_on >= current_date)))${
            withHolds
              ? `
          AND NOT wms.position_held(p_org, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)`
              : ''
          }), 0) AS sellable,
        (SELECT coalesce(sum(r.qty - r.picked_qty), 0) FROM wms.reservations r
          WHERE r.location_id = p_location AND r.sku_id = p_sku AND r.status = 'active' AND r.bin_id IS NULL) AS claimed,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'reserved'), 0) AS reserved,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'received'), 0) AS received,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'qc_hold'), 0) AS qc_hold,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'picked'), 0) AS picked,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'packed'), 0) AS packed,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'damaged'), 0) AS damaged,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'returned'), 0) AS returned,
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'dispatched'), 0) AS in_transit,
        coalesce(sum(i.qty) FILTER (WHERE i.state NOT IN ('scrapped', 'dispatched')), 0) AS on_hand,${
          withHolds
            ? `
        coalesce(sum(i.qty) FILTER (WHERE i.state = 'available'
          AND wms.position_held(p_org, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)), 0) AS held,`
            : ''
        }
        max(i.last_movement_at) AS last_movement
      FROM wms.locations l
      LEFT JOIN wms.inventory_items i ON i.location_id = l.id AND i.sku_id = p_sku AND i.qty > 0
      LEFT JOIN wms.bins b ON b.id = i.bin_id
      LEFT JOIN wms.zones z ON z.id = b.zone_id
      LEFT JOIN wms.batches bt ON bt.id = i.batch_id
      WHERE l.id = p_location
    ) x
    WHERE s.location_id = p_location AND s.sku_id = p_sku;
  END;
  $$`;

/**
 * WMS migration 0004 (P4; task.md §6.4, §7.5): holds become effective on sellable stock,
 * adjustments with lines and approval data, move and replenishment tasks, min/max
 * replenishment rules, and batch status audit columns for block / recall / expiry.
 */
export class CreateInventoryOperations1797120000000 implements MigrationInterface {
  name = 'CreateInventoryOperations1797120000000';

  public async up(q: QueryRunner): Promise<void> {
    // ---- holds: one active hold per scope and location; reason codes come from kind 'hold'.
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_holds_active_scope" ON "wms"."holds" ("organisation_id", "scope_kind", "scope_id", "location_id")
        NULLS NOT DISTINCT WHERE "released_at" IS NULL`);
    await q.query(POSITION_HELD);
    await q.query(
      `ALTER TABLE "wms"."stock_summary" ADD COLUMN "held_qty" numeric(14,3) NOT NULL DEFAULT 0`,
    );
    await q.query(refreshSummary(true));

    // ---- batches: who changed the status and why (block / recall / unblock / expiry sweep).
    await q.query(`
      ALTER TABLE "wms"."batches"
        ADD COLUMN "status_reason" text,
        ADD COLUMN "status_note" text,
        ADD COLUMN "status_changed_at" timestamptz,
        ADD COLUMN "status_changed_by" uuid`);

    // ---- adjustments (task.md §6.4, §7.5)
    await q.query(`CREATE SEQUENCE "wms"."adjustment_no_seq" START 1001`);
    await q.query(`CREATE SEQUENCE "wms"."move_task_no_seq" START 1001`);
    await q.query(`
      CREATE TABLE "wms"."adjustments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "adjustment_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL,
        "reason_code" text NOT NULL,
        "note" text,
        "status" text NOT NULL DEFAULT 'draft',
        "negative_value_paise" bigint NOT NULL DEFAULT 0,
        "positive_value_paise" bigint NOT NULL DEFAULT 0,
        "total_value_paise" bigint NOT NULL DEFAULT 0,
        "required_level" text NOT NULL DEFAULT 'none',
        "approval_id" uuid REFERENCES "wms"."approvals" ("id"),
        "source_kind" text NOT NULL DEFAULT 'manual',
        "source_id" text,
        "submitted_by" uuid,
        "submitted_at" timestamptz,
        "decided_by" uuid,
        "decided_at" timestamptz,
        "decision_note" text,
        "posted_by" uuid,
        "posted_at" timestamptz,
        "posting_id" uuid,
        ${STD},
        CONSTRAINT "uq_wms_adjustments_no" UNIQUE ("organisation_id", "adjustment_no"),
        CONSTRAINT "ck_wms_adjustments_kind" CHECK ("kind" IN ('count', 'damage', 'found', 'scrap', 'correction')),
        CONSTRAINT "ck_wms_adjustments_status" CHECK ("status" IN ('draft', 'pending_approval', 'approved', 'posted', 'rejected', 'cancelled')),
        CONSTRAINT "ck_wms_adjustments_level" CHECK ("required_level" IN ('none', 'manager', 'owner')),
        CONSTRAINT "ck_wms_adjustments_source" CHECK ("source_kind" IN ('manual', 'batch_sweep')),
        CONSTRAINT "ck_wms_adjustments_values" CHECK ("negative_value_paise" >= 0 AND "positive_value_paise" >= 0 AND "total_value_paise" >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_adjustments_status" ON "wms"."adjustments" ("organisation_id", "location_id", "status")`,
    );
    // The expiry / recall sweep creates at most one live draft per batch and location.
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_adjustments_sweep" ON "wms"."adjustments" ("organisation_id", "location_id", "source_id")
        WHERE "source_kind" = 'batch_sweep' AND "status" NOT IN ('rejected', 'cancelled')`);
    await q.query(`
      CREATE TABLE "wms"."adjustment_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "adjustment_id" uuid NOT NULL REFERENCES "wms"."adjustments" ("id") ON DELETE CASCADE,
        "line_no" int NOT NULL,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "to_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "state" text NOT NULL DEFAULT 'available',
        "qty_delta" numeric(14,3) NOT NULL,
        "unit_cost_paise" bigint NOT NULL DEFAULT 0,
        "value_paise" bigint NOT NULL DEFAULT 0,
        "photo_file_ids" uuid[] NOT NULL DEFAULT '{}',
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wms_adjustment_lines_no" UNIQUE ("adjustment_id", "line_no"),
        CONSTRAINT "ck_wms_adjustment_lines_qty" CHECK ("qty_delta" <> 0),
        CONSTRAINT "ck_wms_adjustment_lines_state" CHECK ("state" IN (${STATES})),
        CONSTRAINT "ck_wms_adjustment_lines_cost" CHECK ("unit_cost_paise" >= 0 AND "value_paise" >= 0)
      )`);

    // ---- replenishment rules: min/max per pick face (task.md §7.5, spec §5.9)
    await q.query(`
      CREATE TABLE "wms"."replenishment_rules" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "min_qty" numeric(14,3) NOT NULL,
        "max_qty" numeric(14,3) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "uq_wms_replenishment_rules" UNIQUE ("bin_id", "sku_id"),
        CONSTRAINT "ck_wms_replenishment_rules_qty" CHECK ("min_qty" >= 0 AND "max_qty" > "min_qty")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_replenishment_rules_location" ON "wms"."replenishment_rules" ("location_id") WHERE "is_active"`,
    );

    // ---- move and replenishment tasks (task.md §6.4 move_tasks / replenishment_tasks)
    await q.query(`
      CREATE TABLE "wms"."move_tasks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "task_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL DEFAULT 'move',
        "source" text NOT NULL DEFAULT 'manual',
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "from_bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "to_bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "state" text NOT NULL DEFAULT 'available',
        "qty" numeric(14,3) NOT NULL,
        "moved_qty" numeric(14,3),
        "status" text NOT NULL DEFAULT 'open',
        "rule_id" uuid REFERENCES "wms"."replenishment_rules" ("id"),
        "assigned_to" uuid,
        "note" text,
        "executed_by" uuid,
        "executed_at" timestamptz,
        "posting_id" uuid,
        "cancelled_reason" text,
        ${STD},
        CONSTRAINT "uq_wms_move_tasks_no" UNIQUE ("organisation_id", "task_no"),
        CONSTRAINT "ck_wms_move_tasks_kind" CHECK ("kind" IN ('move', 'replenishment')),
        CONSTRAINT "ck_wms_move_tasks_source" CHECK ("source" IN ('manual', 'min_max', 'wave_shortfall', 'quarantine')),
        CONSTRAINT "ck_wms_move_tasks_status" CHECK ("status" IN ('open', 'in_progress', 'done', 'cancelled')),
        CONSTRAINT "ck_wms_move_tasks_state" CHECK ("state" IN ('available', 'received', 'qc_hold', 'returned', 'damaged')),
        CONSTRAINT "ck_wms_move_tasks_qty" CHECK ("qty" > 0 AND ("moved_qty" IS NULL OR "moved_qty" > 0)),
        CONSTRAINT "ck_wms_move_tasks_bins" CHECK ("from_bin_id" <> "to_bin_id")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_move_tasks_open" ON "wms"."move_tasks" ("organisation_id", "location_id", "kind", "status")`,
    );
    await q.query(`
      CREATE INDEX "ix_wms_move_tasks_rule_open" ON "wms"."move_tasks" ("rule_id")
        WHERE "status" IN ('open', 'in_progress')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "wms"."move_tasks"`);
    await q.query(`DROP TABLE "wms"."replenishment_rules"`);
    await q.query(`DROP TABLE "wms"."adjustment_lines"`);
    await q.query(`DROP TABLE "wms"."adjustments"`);
    await q.query(`DROP SEQUENCE "wms"."move_task_no_seq"`);
    await q.query(`DROP SEQUENCE "wms"."adjustment_no_seq"`);
    await q.query(`
      ALTER TABLE "wms"."batches"
        DROP COLUMN "status_changed_by", DROP COLUMN "status_changed_at",
        DROP COLUMN "status_note", DROP COLUMN "status_reason"`);
    await q.query(refreshSummary(false));
    await q.query(`ALTER TABLE "wms"."stock_summary" DROP COLUMN "held_qty"`);
    await q.query(`DROP FUNCTION "wms"."position_held"(uuid, uuid, uuid, uuid, uuid, uuid)`);
    await q.query(`DROP INDEX "wms"."uq_wms_holds_active_scope"`);
  }
}
