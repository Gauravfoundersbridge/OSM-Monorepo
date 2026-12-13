import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const INBOUND_KINDS = `'po', 'asn', 'transfer', 'return', 'blind'`;

/**
 * WMS migration 0005 (P5-DB-01; task.md §6.4, §7.6): inbound expectations (PO / ASN stand-in)
 * with lines, goods receipts (GRN) with lines, QC checks, put-away rules, put-away tasks with
 * their executed lines, and the `files` register for photos and labels (D-10). Warehouse
 * profiles gain the excess-receipt tolerance and the put-away ageing alert threshold.
 *
 * Stock itself still moves only through LedgerService: a GRN books `receipt` postings into
 * `received` / `qc_hold`, QC posts `qc_accept` / `qc_reject`, put-away posts `putaway` into
 * `available`. Nothing here is sellable until put-away completes.
 */
export class CreateInbound1797206400000 implements MigrationInterface {
  name = 'CreateInbound1797206400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "wms"."warehouse_profiles"
        ADD COLUMN "receipt_excess_tolerance_pct" numeric(5,2) NOT NULL DEFAULT 5,
        ADD COLUMN "putaway_ageing_hours" int NOT NULL DEFAULT 24,
        ADD CONSTRAINT "ck_wms_wp_inbound" CHECK (
          "receipt_excess_tolerance_pct" BETWEEN 0 AND 100 AND "putaway_ageing_hours" > 0)`);

    for (const seq of ['expectation_no_seq', 'grn_no_seq', 'putaway_task_no_seq'])
      await q.query(`CREATE SEQUENCE "wms"."${seq}" START 1001`);

    // ---- files (D-10): metadata for objects kept in the FileStore
    await q.query(`
      CREATE TABLE "wms"."files" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL,
        "storage_key" text NOT NULL,
        "file_name" text,
        "content_type" text NOT NULL,
        "size_bytes" int NOT NULL,
        "sha256" text NOT NULL,
        "owner_kind" text,
        "owner_id" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "created_by" uuid,
        CONSTRAINT "uq_wms_files_key" UNIQUE ("storage_key"),
        CONSTRAINT "ck_wms_files_kind" CHECK ("kind" IN ('photo', 'label', 'signature', 'document')),
        CONSTRAINT "ck_wms_files_size" CHECK ("size_bytes" >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_files_owner" ON "wms"."files" ("organisation_id", "owner_kind", "owner_id")`,
    );

    // ---- inbound expectations (PO / ASN / transfer / return stand-in, task.md §19)
    await q.query(`
      CREATE TABLE "wms"."inbound_expectations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "expectation_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "kind" text NOT NULL DEFAULT 'po',
        "reference_no" text NOT NULL,
        "source_kind" text NOT NULL DEFAULT 'manual',
        "source_id" text,
        "vendor_party_id" uuid,
        "vendor_name" text,
        "expected_on" date NOT NULL,
        "appointment_at" timestamptz,
        "dock" text,
        "status" text NOT NULL DEFAULT 'expected',
        "close_reason" text,
        "close_note" text,
        "closed_by" uuid,
        "closed_at" timestamptz,
        "notes" text,
        ${STD},
        CONSTRAINT "uq_wms_expectations_no" UNIQUE ("organisation_id", "expectation_no"),
        CONSTRAINT "ck_wms_expectations_kind" CHECK ("kind" IN (${INBOUND_KINDS})),
        CONSTRAINT "ck_wms_expectations_source" CHECK ("source_kind" IN ('manual', 'csv', 'books', 'transfer', 'oms')),
        CONSTRAINT "ck_wms_expectations_status" CHECK ("status" IN ('expected', 'overdue', 'partially_received', 'received', 'closed', 'cancelled'))
      )`);
    // Idempotent intake of upstream documents (Books PO approved, transfers): one per source.
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_expectations_source" ON "wms"."inbound_expectations" ("organisation_id", "source_kind", "source_id")
        WHERE "source_id" IS NOT NULL`);
    await q.query(
      `CREATE INDEX "ix_wms_expectations_status" ON "wms"."inbound_expectations" ("organisation_id", "location_id", "status", "expected_on")`,
    );
    await q.query(`
      CREATE TABLE "wms"."inbound_expectation_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "expectation_id" uuid NOT NULL REFERENCES "wms"."inbound_expectations" ("id") ON DELETE CASCADE,
        "line_no" int NOT NULL,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "expected_qty" numeric(14,3) NOT NULL,
        "received_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "unit_cost_paise" bigint,
        "batch_required" boolean NOT NULL DEFAULT false,
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wms_expectation_lines_no" UNIQUE ("expectation_id", "line_no"),
        CONSTRAINT "uq_wms_expectation_lines_sku" UNIQUE ("expectation_id", "sku_id"),
        CONSTRAINT "ck_wms_expectation_lines_qty" CHECK ("expected_qty" > 0 AND "received_qty" >= 0),
        CONSTRAINT "ck_wms_expectation_lines_cost" CHECK (coalesce("unit_cost_paise", 0) >= 0)
      )`);

    // ---- goods receipts
    await q.query(`
      CREATE TABLE "wms"."grns" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "grn_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "expectation_id" uuid REFERENCES "wms"."inbound_expectations" ("id"),
        "kind" text NOT NULL,
        "is_blind" boolean NOT NULL DEFAULT false,
        "blind_reason" text,
        "vendor_party_id" uuid,
        "vendor_name" text,
        "vehicle_no" text,
        "docket_no" text,
        "receiving_bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "received_by" uuid,
        "started_at" timestamptz NOT NULL DEFAULT now(),
        "completed_at" timestamptz,
        "status" text NOT NULL DEFAULT 'open',
        "qc_required" boolean NOT NULL DEFAULT false,
        "excess_status" text NOT NULL DEFAULT 'none',
        "excess_decided_by" uuid,
        "excess_decided_at" timestamptz,
        "excess_note" text,
        "receipt_posting_id" uuid,
        "posted_at" timestamptz,
        "posted_by" uuid,
        "putaway_completed_at" timestamptz,
        "cancelled_reason" text,
        "notes" text,
        ${STD},
        CONSTRAINT "uq_wms_grns_no" UNIQUE ("organisation_id", "grn_no"),
        CONSTRAINT "ck_wms_grns_kind" CHECK ("kind" IN (${INBOUND_KINDS})),
        CONSTRAINT "ck_wms_grns_status" CHECK ("status" IN ('open', 'counting', 'qc_pending', 'qc_done', 'putaway_pending', 'posted', 'cancelled')),
        CONSTRAINT "ck_wms_grns_excess" CHECK ("excess_status" IN ('none', 'pending', 'approved', 'rejected')),
        CONSTRAINT "ck_wms_grns_blind" CHECK ("is_blind" OR "expectation_id" IS NOT NULL)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_grns_status" ON "wms"."grns" ("organisation_id", "location_id", "status")`,
    );
    await q.query(`CREATE INDEX "ix_wms_grns_expectation" ON "wms"."grns" ("expectation_id")`);
    await q.query(`
      CREATE TABLE "wms"."grn_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "grn_id" uuid NOT NULL REFERENCES "wms"."grns" ("id") ON DELETE CASCADE,
        "line_no" int NOT NULL,
        "expectation_line_id" uuid REFERENCES "wms"."inbound_expectation_lines" ("id"),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "expected_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "received_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "accepted_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "rejected_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "batch_no" text,
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "manufactured_on" date,
        "expires_on" date,
        "unit_weight_g" int,
        "unit_cost_paise" bigint,
        "damage_photo_ids" uuid[] NOT NULL DEFAULT '{}',
        "qc_required" boolean NOT NULL DEFAULT false,
        "qc_status" text NOT NULL DEFAULT 'not_required',
        "putaway_status" text NOT NULL DEFAULT 'pending',
        "serials" text[] NOT NULL DEFAULT '{}',
        "notes" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wms_grn_lines_no" UNIQUE ("grn_id", "line_no"),
        CONSTRAINT "ck_wms_grn_lines_qty" CHECK (
          "expected_qty" >= 0 AND "received_qty" >= 0 AND "accepted_qty" >= 0 AND "rejected_qty" >= 0
          AND "accepted_qty" + "rejected_qty" <= "received_qty"),
        CONSTRAINT "ck_wms_grn_lines_qc" CHECK ("qc_status" IN ('not_required', 'pending', 'passed', 'failed', 'partial')),
        CONSTRAINT "ck_wms_grn_lines_putaway" CHECK ("putaway_status" IN ('pending', 'in_progress', 'done', 'not_required')),
        CONSTRAINT "ck_wms_grn_lines_cost" CHECK (coalesce("unit_cost_paise", 0) >= 0 AND coalesce("unit_weight_g", 1) > 0),
        CONSTRAINT "ck_wms_grn_lines_dates" CHECK ("expires_on" IS NULL OR "manufactured_on" IS NULL OR "expires_on" >= "manufactured_on")
      )`);
    await q.query(`CREATE INDEX "ix_wms_grn_lines_grn" ON "wms"."grn_lines" ("grn_id")`);

    // ---- QC checks (GRN lines now; return items in P9)
    await q.query(`
      CREATE TABLE "wms"."qc_checks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "grn_line_id" uuid REFERENCES "wms"."grn_lines" ("id"),
        "return_item_id" uuid,
        "checklist_id" uuid REFERENCES "wms"."qc_checklists" ("id"),
        "results" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "sample_size" int,
        "outcome" text NOT NULL,
        "accepted_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "rejected_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "reason_code" text,
        "rejected_to" text,
        "batch_hold_id" uuid REFERENCES "wms"."holds" ("id"),
        "photo_file_ids" uuid[] NOT NULL DEFAULT '{}',
        "note" text,
        "posting_id" uuid,
        "checked_by" uuid,
        "checked_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_wms_qc_checks_subject" CHECK ("grn_line_id" IS NOT NULL OR "return_item_id" IS NOT NULL),
        CONSTRAINT "ck_wms_qc_checks_outcome" CHECK ("outcome" IN ('pass', 'fail', 'partial')),
        CONSTRAINT "ck_wms_qc_checks_qty" CHECK ("accepted_qty" >= 0 AND "rejected_qty" >= 0),
        CONSTRAINT "ck_wms_qc_checks_rejected_to" CHECK ("rejected_to" IS NULL OR "rejected_to" IN ('damaged', 'vendor_return'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_wms_qc_checks_grn_line" ON "wms"."qc_checks" ("grn_line_id")`,
    );

    // ---- put-away rules, evaluated in priority order (task.md §7.6)
    await q.query(`
      CREATE TABLE "wms"."putaway_rules" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "priority" int NOT NULL,
        "name" text NOT NULL,
        "conditions" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "target_kind" text NOT NULL,
        "target_zone_id" uuid REFERENCES "wms"."zones" ("id"),
        "target_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "ck_wms_putaway_rules_target" CHECK ("target_kind" IN ('fixed_bin', 'same_sku_bin', 'zone', 'nearest_empty', 'bulk_or_pick')),
        CONSTRAINT "ck_wms_putaway_rules_zone" CHECK ("target_kind" <> 'zone' OR "target_zone_id" IS NOT NULL),
        CONSTRAINT "ck_wms_putaway_rules_priority" CHECK ("priority" > 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_putaway_rules_location" ON "wms"."putaway_rules" ("location_id", "priority") WHERE "is_active"`,
    );

    // ---- put-away tasks: one per accepted GRN line; split execution in task lines
    await q.query(`
      CREATE TABLE "wms"."putaway_tasks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "task_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "grn_id" uuid NOT NULL REFERENCES "wms"."grns" ("id"),
        "grn_line_id" uuid NOT NULL REFERENCES "wms"."grn_lines" ("id"),
        "label_no" text NOT NULL,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "qty_done" numeric(14,3) NOT NULL DEFAULT 0,
        "from_bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "suggested_bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "rule_id" uuid REFERENCES "wms"."putaway_rules" ("id"),
        "suggestions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "assigned_to" uuid,
        "status" text NOT NULL DEFAULT 'open',
        "exception_note" text,
        "started_at" timestamptz,
        "completed_at" timestamptz,
        ${STD},
        CONSTRAINT "uq_wms_putaway_tasks_no" UNIQUE ("organisation_id", "task_no"),
        CONSTRAINT "uq_wms_putaway_tasks_label" UNIQUE ("organisation_id", "label_no"),
        CONSTRAINT "ck_wms_putaway_tasks_status" CHECK ("status" IN ('open', 'in_progress', 'done', 'exception', 'cancelled')),
        CONSTRAINT "ck_wms_putaway_tasks_qty" CHECK ("qty" > 0 AND "qty_done" >= 0 AND "qty_done" <= "qty")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_putaway_tasks_open" ON "wms"."putaway_tasks" ("organisation_id", "location_id", "status")`,
    );
    await q.query(`CREATE INDEX "ix_wms_putaway_tasks_grn" ON "wms"."putaway_tasks" ("grn_id")`);
    await q.query(`
      CREATE TABLE "wms"."putaway_task_lines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "task_id" uuid NOT NULL REFERENCES "wms"."putaway_tasks" ("id") ON DELETE CASCADE,
        "to_bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "override_reason" text,
        "forced_capacity" boolean NOT NULL DEFAULT false,
        "posting_id" uuid NOT NULL,
        "executed_by" uuid,
        "executed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_wms_putaway_task_lines_qty" CHECK ("qty" > 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_putaway_task_lines_task" ON "wms"."putaway_task_lines" ("task_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const table of [
      'putaway_task_lines',
      'putaway_tasks',
      'putaway_rules',
      'qc_checks',
      'grn_lines',
      'grns',
      'inbound_expectation_lines',
      'inbound_expectations',
      'files',
    ])
      await q.query(`DROP TABLE "wms"."${table}"`);
    for (const seq of ['putaway_task_no_seq', 'grn_no_seq', 'expectation_no_seq'])
      await q.query(`DROP SEQUENCE "wms"."${seq}"`);
    await q.query(`
      ALTER TABLE "wms"."warehouse_profiles"
        DROP CONSTRAINT "ck_wms_wp_inbound",
        DROP COLUMN "putaway_ageing_hours",
        DROP COLUMN "receipt_excess_tolerance_pct"`);
  }
}
