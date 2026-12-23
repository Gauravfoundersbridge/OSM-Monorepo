import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const SEQUENCES: [string, number][] = [
  ['return_receipt_no_seq', 1001],
  ['count_plan_no_seq', 1001],
  ['stn_no_seq', 1001],
  ['kitting_no_seq', 1001],
  // Books stubs (P5 / P7 style) until Books issues delivery challans and e-way bills.
  ['challan_stub_seq', 1001],
  ['eway_stub_seq', 100000000001],
];

/**
 * WMS migration 0010 (P9-DB-01; task.md §6.4, §7.8):
 * - returns: `expected_returns` (from `oms.return.approved` / RTO events), `return_receipts`
 *   and `return_receipt_items` (grade A–E, photos, disposition, to-bin);
 * - counts: `count_plans`, the P7 `count_tasks` extended (plan, blind, tolerance, counter,
 *   completion, variance summary; status `completed`), `count_lines`;
 * - transfers: `transfers` (STN), `transfer_lines`, `transfer_picks` (bin / batch pinned at
 *   the source; dispatched and received quantities per batch);
 * - kitting: `kitting_orders` and `kitting_lines`;
 * - warehouse_profiles: count bin lock, count approval limits per role, transfer approval
 *   threshold; adjustments may come from a count, move tasks from returns;
 * - floor claims accept `count` and `return`;
 * - invariant: dispatched stock at in-transit locations = what open transfers still carry.
 * `adjustments` already exist (P4) and are reused for count variances.
 */
export class CreateReturnsCountsTransfers1797638400000 implements MigrationInterface {
  name = 'CreateReturnsCountsTransfers1797638400000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [seq, start] of SEQUENCES)
      await q.query(`CREATE SEQUENCE "wms"."${seq}" START ${start}`);

    await q.query(`
      ALTER TABLE "wms"."warehouse_profiles"
        ADD COLUMN "count_bin_lock" boolean NOT NULL DEFAULT true,
        ADD COLUMN "count_supervisor_limit_paise" bigint NOT NULL DEFAULT 500000,
        ADD COLUMN "count_manager_limit_paise" bigint NOT NULL DEFAULT 5000000,
        ADD COLUMN "transfer_approval_paise" bigint NOT NULL DEFAULT 5000000,
        ADD CONSTRAINT "ck_wms_wp_p9" CHECK (
          "count_supervisor_limit_paise" >= 0 AND "count_manager_limit_paise" >= "count_supervisor_limit_paise"
          AND "transfer_approval_paise" >= 0)`);

    await q.query(`ALTER TABLE "wms"."adjustments" DROP CONSTRAINT "ck_wms_adjustments_source"`);
    await q.query(`
      ALTER TABLE "wms"."adjustments" ADD CONSTRAINT "ck_wms_adjustments_source"
        CHECK ("source_kind" IN ('manual', 'batch_sweep', 'count'))`);
    await q.query(`ALTER TABLE "wms"."move_tasks" DROP CONSTRAINT "ck_wms_move_tasks_source"`);
    await q.query(`
      ALTER TABLE "wms"."move_tasks" ADD CONSTRAINT "ck_wms_move_tasks_source"
        CHECK ("source" IN ('manual', 'min_max', 'wave_shortfall', 'quarantine', 'returns'))`);

    // ---- returns (task.md §6.4 return_receipts; expected returns from OMS events, §9)
    await q.query(`
      CREATE TABLE "wms"."expected_returns" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL,
        "oms_return_id" text,
        "oms_shipment_id" text,
        "order_id" text NOT NULL,
        "order_no" text,
        "awb" text,
        "courier_account_id" text,
        "expected_on" date,
        "reason_code" text,
        "lines" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "status" text NOT NULL DEFAULT 'expected',
        "source_event_id" text,
        "source_event_type" text,
        ${STD},
        CONSTRAINT "ck_wms_expected_returns_kind" CHECK ("kind" IN ('return', 'rto')),
        CONSTRAINT "ck_wms_expected_returns_status" CHECK ("status" IN ('expected', 'received', 'cancelled'))
      )`);
    // One expected return per OMS return, one expected RTO per shipment.
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_expected_returns_return" ON "wms"."expected_returns" ("organisation_id", "oms_return_id")
        WHERE "kind" = 'return' AND "oms_return_id" IS NOT NULL`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_expected_returns_rto" ON "wms"."expected_returns" ("organisation_id", "oms_shipment_id")
        WHERE "kind" = 'rto' AND "oms_shipment_id" IS NOT NULL`);
    await q.query(
      `CREATE INDEX "ix_wms_expected_returns_awb" ON "wms"."expected_returns" ("organisation_id", "awb")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_expected_returns_open" ON "wms"."expected_returns" ("organisation_id", "location_id", "status")`,
    );

    await q.query(`
      CREATE TABLE "wms"."return_receipts" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "receipt_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "source_kind" text NOT NULL,
        "expected_return_id" uuid REFERENCES "wms"."expected_returns" ("id"),
        "oms_return_id" text,
        "oms_shipment_id" text,
        "order_id" text,
        "awb" text,
        "status" text NOT NULL DEFAULT 'open',
        "exception" boolean NOT NULL DEFAULT false,
        "exception_reason" text,
        "returns_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "received_by" uuid,
        "received_at" timestamptz,
        "receipt_posting_id" uuid,
        "graded_by" uuid,
        "graded_at" timestamptz,
        "grade_posting_id" uuid,
        "cancel_reason" text,
        "notes" text,
        "client_event_id" text,
        ${STD},
        CONSTRAINT "uq_wms_return_receipts_no" UNIQUE ("organisation_id", "receipt_no"),
        CONSTRAINT "uq_wms_return_receipts_client_event" UNIQUE ("organisation_id", "client_event_id"),
        CONSTRAINT "ck_wms_return_receipts_source" CHECK ("source_kind" IN ('return', 'rto', 'unexpected')),
        CONSTRAINT "ck_wms_return_receipts_status" CHECK ("status" IN ('open', 'received', 'graded', 'cancelled'))
      )`);
    // An expected return is received once (a cancelled receipt frees it again).
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_return_receipts_expected" ON "wms"."return_receipts" ("expected_return_id")
        WHERE "status" <> 'cancelled'`);
    await q.query(
      `CREATE INDEX "ix_wms_return_receipts_location" ON "wms"."return_receipts" ("organisation_id", "location_id", "status")`,
    );
    await q.query(`
      CREATE TABLE "wms"."return_receipt_items" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "receipt_id" uuid NOT NULL REFERENCES "wms"."return_receipts" ("id") ON DELETE CASCADE,
        "order_line_id" text,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "missing" boolean NOT NULL DEFAULT false,
        "unexpected" boolean NOT NULL DEFAULT false,
        "grade" text,
        "reason_code" text,
        "photo_file_ids" uuid[] NOT NULL DEFAULT '{}',
        "disposition" text,
        "to_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "unit_cost_paise" bigint,
        "note" text,
        "graded_by" uuid,
        "graded_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" int NOT NULL DEFAULT 1,
        CONSTRAINT "ck_wms_return_items_qty" CHECK ("qty" > 0),
        CONSTRAINT "ck_wms_return_items_grade" CHECK ("grade" IS NULL OR "grade" IN ('A', 'B', 'C', 'D', 'E')),
        CONSTRAINT "ck_wms_return_items_disposition" CHECK (
          "disposition" IS NULL OR "disposition" IN ('restock', 'refurbish', 'damaged', 'claim', 'quarantine')),
        CONSTRAINT "ck_wms_return_items_cost" CHECK (coalesce("unit_cost_paise", 0) >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_return_items_receipt" ON "wms"."return_receipt_items" ("receipt_id")`,
    );

    // ---- counts (task.md §6.4 count_plans, count_tasks, count_lines)
    await q.query(`
      CREATE TABLE "wms"."count_plans" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "plan_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "name" text NOT NULL,
        "scope" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "schedule" jsonb NOT NULL DEFAULT '{"frequency":"once"}'::jsonb,
        "blind" boolean NOT NULL DEFAULT true,
        "tolerance_pct" numeric(5,2) NOT NULL DEFAULT 2,
        "status" text NOT NULL DEFAULT 'active',
        "last_generated_at" timestamptz,
        "next_run_on" date,
        ${STD},
        CONSTRAINT "uq_wms_count_plans_no" UNIQUE ("organisation_id", "plan_no"),
        CONSTRAINT "ck_wms_count_plans_status" CHECK ("status" IN ('active', 'paused', 'archived')),
        CONSTRAINT "ck_wms_count_plans_tolerance" CHECK ("tolerance_pct" BETWEEN 0 AND 100)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_count_plans_location" ON "wms"."count_plans" ("organisation_id", "location_id", "status")`,
    );
    await q.query(`
      ALTER TABLE "wms"."count_tasks"
        ADD CONSTRAINT "fk_wms_count_tasks_plan" FOREIGN KEY ("plan_id") REFERENCES "wms"."count_plans" ("id"),
        ADD COLUMN "blind" boolean NOT NULL DEFAULT true,
        ADD COLUMN "tolerance_pct" numeric(5,2) NOT NULL DEFAULT 2,
        ADD COLUMN "counted_by" uuid,
        ADD COLUMN "counted_at" timestamptz,
        ADD COLUMN "completed_at" timestamptz,
        ADD COLUMN "variance_lines" int NOT NULL DEFAULT 0,
        ADD COLUMN "zero_variance" boolean,
        ADD COLUMN "cancel_reason" text,
        ADD COLUMN "client_event_id" text`);
    await q.query(`ALTER TABLE "wms"."count_tasks" DROP CONSTRAINT "ck_wms_count_tasks_status"`);
    await q.query(`
      ALTER TABLE "wms"."count_tasks" ADD CONSTRAINT "ck_wms_count_tasks_status"
        CHECK ("status" IN ('open', 'in_progress', 'submitted', 'completed', 'cancelled'))`);
    // One open count per bin, whatever created it (short picks still share theirs).
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_count_tasks_open_bin" ON "wms"."count_tasks" ("bin_id")
        WHERE "status" IN ('open', 'in_progress') AND "recount_of" IS NULL AND "source" <> 'short_pick'`);
    await q.query(
      `CREATE INDEX "ix_wms_count_tasks_plan" ON "wms"."count_tasks" ("plan_id") WHERE "plan_id" IS NOT NULL`,
    );
    await q.query(`
      CREATE TABLE "wms"."count_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "task_id" uuid NOT NULL REFERENCES "wms"."count_tasks" ("id") ON DELETE CASCADE,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "expected_qty" numeric(14,3) NOT NULL,
        "counted_qty" numeric(14,3) NOT NULL,
        "variance_qty" numeric(14,3) NOT NULL,
        "unit_cost_paise" bigint,
        "variance_value_paise" bigint NOT NULL DEFAULT 0,
        "approval_level" text,
        "status" text NOT NULL,
        "approved_by" uuid,
        "approved_at" timestamptz,
        "decision_note" text,
        "adjustment_id" uuid REFERENCES "wms"."adjustments" ("id"),
        "counted_at" timestamptz,
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" int NOT NULL DEFAULT 1,
        CONSTRAINT "uq_wms_count_lines_position" UNIQUE NULLS NOT DISTINCT ("task_id", "sku_id", "batch_id"),
        CONSTRAINT "ck_wms_count_lines_qty" CHECK ("expected_qty" >= 0 AND "counted_qty" >= 0),
        CONSTRAINT "ck_wms_count_lines_status" CHECK ("status" IN ('match', 'recount', 'pending_approval', 'posted', 'rejected')),
        CONSTRAINT "ck_wms_count_lines_level" CHECK ("approval_level" IS NULL OR "approval_level" IN ('supervisor', 'manager', 'owner'))
      )`);
    await q.query(`CREATE INDEX "ix_wms_count_lines_task" ON "wms"."count_lines" ("task_id")`);
    await q.query(`
      CREATE INDEX "ix_wms_count_lines_pending" ON "wms"."count_lines" ("organisation_id")
        WHERE "status" = 'pending_approval'`);

    // ---- transfers (task.md §6.4 transfers / transfer_lines; picks pin bin + batch)
    await q.query(`
      CREATE TABLE "wms"."transfers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "stn_no" text NOT NULL,
        "from_location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "to_location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "status" text NOT NULL DEFAULT 'draft',
        "expected_days" int NOT NULL DEFAULT 3,
        "value_paise" bigint NOT NULL DEFAULT 0,
        "approval_required" boolean NOT NULL DEFAULT false,
        "approval_id" uuid REFERENCES "wms"."approvals" ("id"),
        "approved_by" uuid,
        "approved_at" timestamptz,
        "challan_no" text,
        "challan_file_id" uuid REFERENCES "wms"."files" ("id"),
        "eway_bill_no" text,
        "vehicle_no" text,
        "transporter_name" text,
        "dispatched_by" uuid,
        "dispatched_at" timestamptz,
        "expected_arrival_on" date,
        "expectation_id" uuid REFERENCES "wms"."inbound_expectations" ("id"),
        "grn_id" uuid REFERENCES "wms"."grns" ("id"),
        "received_by" uuid,
        "received_at" timestamptz,
        "in_transit_alert_at" timestamptz,
        "dispute_reason" text,
        "dispute_note" text,
        "disputed_by" uuid,
        "disputed_at" timestamptz,
        "resolution" text,
        "resolution_note" text,
        "resolved_by" uuid,
        "resolved_at" timestamptz,
        "cancel_reason" text,
        "notes" text,
        "client_event_id" text,
        ${STD},
        CONSTRAINT "uq_wms_transfers_stn" UNIQUE ("organisation_id", "stn_no"),
        CONSTRAINT "ck_wms_transfers_status" CHECK ("status" IN
          ('draft', 'approved', 'picking', 'dispatched', 'in_transit', 'received', 'closed', 'disputed', 'cancelled')),
        CONSTRAINT "ck_wms_transfers_locations" CHECK ("from_location_id" <> "to_location_id"),
        CONSTRAINT "ck_wms_transfers_days" CHECK ("expected_days" BETWEEN 0 AND 90),
        CONSTRAINT "ck_wms_transfers_resolution" CHECK ("resolution" IS NULL OR "resolution" IN ('lost_in_transit', 'found_at_destination'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_transfers_from" ON "wms"."transfers" ("organisation_id", "from_location_id", "status")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_transfers_to" ON "wms"."transfers" ("organisation_id", "to_location_id", "status")`,
    );
    await q.query(`
      CREATE TABLE "wms"."transfer_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "transfer_id" uuid NOT NULL REFERENCES "wms"."transfers" ("id") ON DELETE CASCADE,
        "line_no" int NOT NULL,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "dispatched_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "received_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "unit_cost_paise" bigint,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wms_transfer_lines_no" UNIQUE ("transfer_id", "line_no"),
        CONSTRAINT "ck_wms_transfer_lines_qty" CHECK ("qty" > 0 AND "dispatched_qty" >= 0 AND "received_qty" >= 0)
      )`);
    await q.query(`
      CREATE TABLE "wms"."transfer_picks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "transfer_id" uuid NOT NULL REFERENCES "wms"."transfers" ("id") ON DELETE CASCADE,
        "line_id" uuid NOT NULL REFERENCES "wms"."transfer_lines" ("id") ON DELETE CASCADE,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "reservation_id" uuid REFERENCES "wms"."reservations" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "dispatched_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "received_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "resolved_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "unit_cost_paise" bigint,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_wms_transfer_picks_qty" CHECK (
          "qty" > 0 AND "dispatched_qty" >= 0 AND "received_qty" >= 0 AND "resolved_qty" >= 0
          AND "received_qty" + "resolved_qty" <= "dispatched_qty")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_transfer_picks_transfer" ON "wms"."transfer_picks" ("transfer_id")`,
    );

    // ---- kitting (task.md §6.4 kitting_orders / kitting_lines)
    await q.query(`
      CREATE TABLE "wms"."kitting_orders" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "order_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL,
        "bundle_sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "output_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "source_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "output_batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "labour_cost_paise" bigint NOT NULL DEFAULT 0,
        "unit_cost_paise" bigint,
        "total_cost_paise" bigint,
        "status" text NOT NULL DEFAULT 'draft',
        "executed_by" uuid,
        "executed_at" timestamptz,
        "posting_id" uuid,
        "cancel_reason" text,
        "note" text,
        "client_event_id" text,
        ${STD},
        CONSTRAINT "uq_wms_kitting_orders_no" UNIQUE ("organisation_id", "order_no"),
        CONSTRAINT "ck_wms_kitting_orders_kind" CHECK ("kind" IN ('build', 'break')),
        CONSTRAINT "ck_wms_kitting_orders_status" CHECK ("status" IN ('draft', 'completed', 'cancelled')),
        CONSTRAINT "ck_wms_kitting_orders_qty" CHECK ("qty" > 0 AND "labour_cost_paise" >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_kitting_orders_location" ON "wms"."kitting_orders" ("organisation_id", "location_id", "status")`,
    );
    await q.query(`
      CREATE TABLE "wms"."kitting_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "order_id" uuid NOT NULL REFERENCES "wms"."kitting_orders" ("id") ON DELETE CASCADE,
        "component_sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "from_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "to_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "unit_cost_paise" bigint,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_wms_kitting_lines_qty" CHECK ("qty" > 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_kitting_lines_order" ON "wms"."kitting_lines" ("order_id")`,
    );

    // ---- floor: count and return tasks
    await q.query(
      `ALTER TABLE "wms"."floor_task_claims" DROP CONSTRAINT "ck_wms_floor_task_claims_kind"`,
    );
    await q.query(`
      ALTER TABLE "wms"."floor_task_claims" ADD CONSTRAINT "ck_wms_floor_task_claims_kind"
        CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick', 'pack', 'dispatch', 'count', 'return'))`);

    // ---- invariant: in-transit stock belongs to a transfer (task.md §5.5, §7.8)
    await q.query(`ALTER FUNCTION "wms"."check_invariants"(uuid) RENAME TO "check_invariants_p8"`);
    await q.query(`
      CREATE FUNCTION "wms"."check_invariants"(p_org uuid)
      RETURNS TABLE ("invariant" text, "detail" text)
      LANGUAGE sql STABLE AS $$
        SELECT c.invariant, c.detail FROM wms.check_invariants_p8(p_org) c
        UNION ALL
        SELECT 'transfer_in_transit', format('sku %s batch %s: dispatched in transit %s, open transfers %s',
            coalesce(i.sku_id, k.sku_id), coalesce(i.batch_id, k.batch_id), coalesce(i.qty, 0), coalesce(k.qty, 0))
        FROM (SELECT it.sku_id, it.batch_id, sum(it.qty) AS qty
                FROM wms.inventory_items it JOIN wms.locations l ON l.id = it.location_id
               WHERE it.organisation_id = p_org AND l.kind = 'in_transit' AND it.state = 'dispatched' AND it.qty <> 0
               GROUP BY 1, 2) i
        FULL JOIN (SELECT p.sku_id, p.batch_id, sum(p.dispatched_qty - p.received_qty - p.resolved_qty) AS qty
                     FROM wms.transfer_picks p WHERE p.organisation_id = p_org
                    GROUP BY 1, 2 HAVING sum(p.dispatched_qty - p.received_qty - p.resolved_qty) <> 0) k
          ON i.sku_id = k.sku_id AND i.batch_id IS NOT DISTINCT FROM k.batch_id
        WHERE coalesce(i.qty, 0) <> coalesce(k.qty, 0)
      $$`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP FUNCTION "wms"."check_invariants"(uuid)`);
    await q.query(`ALTER FUNCTION "wms"."check_invariants_p8"(uuid) RENAME TO "check_invariants"`);
    await q.query(`DELETE FROM "wms"."floor_task_claims" WHERE "task_kind" IN ('count', 'return')`);
    await q.query(
      `ALTER TABLE "wms"."floor_task_claims" DROP CONSTRAINT "ck_wms_floor_task_claims_kind"`,
    );
    await q.query(`
      ALTER TABLE "wms"."floor_task_claims" ADD CONSTRAINT "ck_wms_floor_task_claims_kind"
        CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick', 'pack', 'dispatch'))`);
    await q.query(`DROP TABLE "wms"."kitting_lines"`);
    await q.query(`DROP TABLE "wms"."kitting_orders"`);
    await q.query(`DROP TABLE "wms"."transfer_picks"`);
    await q.query(`DROP TABLE "wms"."transfer_lines"`);
    await q.query(`DROP TABLE "wms"."transfers"`);
    await q.query(`DROP TABLE "wms"."count_lines"`);
    await q.query(`DROP INDEX "wms"."ix_wms_count_tasks_plan"`);
    await q.query(`DROP INDEX "wms"."uq_wms_count_tasks_open_bin"`);
    // Completed / submitted P9 counts don't exist before P9: fold them back into P7's statuses.
    await q.query(
      `UPDATE "wms"."count_tasks" SET "status" = 'submitted' WHERE "status" = 'completed'`,
    );
    await q.query(`ALTER TABLE "wms"."count_tasks" DROP CONSTRAINT "ck_wms_count_tasks_status"`);
    await q.query(`
      ALTER TABLE "wms"."count_tasks" ADD CONSTRAINT "ck_wms_count_tasks_status"
        CHECK ("status" IN ('open', 'in_progress', 'submitted', 'cancelled'))`);
    await q.query(`UPDATE "wms"."count_tasks" SET "plan_id" = NULL WHERE "plan_id" IS NOT NULL`);
    await q.query(`
      ALTER TABLE "wms"."count_tasks"
        DROP CONSTRAINT "fk_wms_count_tasks_plan",
        DROP COLUMN "client_event_id", DROP COLUMN "cancel_reason", DROP COLUMN "zero_variance",
        DROP COLUMN "variance_lines", DROP COLUMN "completed_at", DROP COLUMN "counted_at",
        DROP COLUMN "counted_by", DROP COLUMN "tolerance_pct", DROP COLUMN "blind"`);
    await q.query(`DROP TABLE "wms"."count_plans"`);
    await q.query(`DROP TABLE "wms"."return_receipt_items"`);
    await q.query(`DROP TABLE "wms"."return_receipts"`);
    await q.query(`DROP TABLE "wms"."expected_returns"`);
    await q.query(`UPDATE "wms"."move_tasks" SET "source" = 'manual' WHERE "source" = 'returns'`);
    await q.query(`ALTER TABLE "wms"."move_tasks" DROP CONSTRAINT "ck_wms_move_tasks_source"`);
    await q.query(`
      ALTER TABLE "wms"."move_tasks" ADD CONSTRAINT "ck_wms_move_tasks_source"
        CHECK ("source" IN ('manual', 'min_max', 'wave_shortfall', 'quarantine'))`);
    await q.query(
      `UPDATE "wms"."adjustments" SET "source_kind" = 'manual' WHERE "source_kind" = 'count'`,
    );
    await q.query(`ALTER TABLE "wms"."adjustments" DROP CONSTRAINT "ck_wms_adjustments_source"`);
    await q.query(`
      ALTER TABLE "wms"."adjustments" ADD CONSTRAINT "ck_wms_adjustments_source"
        CHECK ("source_kind" IN ('manual', 'batch_sweep'))`);
    await q.query(`
      ALTER TABLE "wms"."warehouse_profiles" DROP CONSTRAINT "ck_wms_wp_p9",
        DROP COLUMN "transfer_approval_paise", DROP COLUMN "count_manager_limit_paise",
        DROP COLUMN "count_supervisor_limit_paise", DROP COLUMN "count_bin_lock"`);
    for (const [seq] of [...SEQUENCES].reverse()) await q.query(`DROP SEQUENCE "wms"."${seq}"`);
  }
}
