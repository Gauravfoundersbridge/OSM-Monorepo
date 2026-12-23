import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const SEQUENCES: [string, number][] = [
  ['package_ref_seq', 1001],
  ['manifest_no_seq', 1001],
  // Stub courier AWBs until OMS sends `oms.shipment.label_generated` (P7-INT-01 style).
  ['awb_stub_seq', 100000001],
];

/**
 * WMS migration 0009 (P8-DB-01; task.md §6.4, §7.7): packages with their items, courier
 * manifests (WMS side; `oms_manifest_id` keeps OMS's id), manifest scans and dispatch
 * signatures. Also:
 * - `warehouse_profiles.pack_photo_required` (photo after sealing, on by default);
 * - `skus.weight_flagged_at` / `weight_reviewed_at` (weights flagged after 3 overrides);
 * - `outbound_orders.packed_at`, `dispatched_at`, `put_back_at`;
 * - floor claims accept `pack` (task = outbound order) and `dispatch` (task = manifest);
 * - invariant 4 "every packed quantity belongs to a package" joins `wms.check_invariants`.
 */
export class CreatePacking1797552000000 implements MigrationInterface {
  name = 'CreatePacking1797552000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [seq, start] of SEQUENCES)
      await q.query(`CREATE SEQUENCE "wms"."${seq}" START ${start}`);

    await q.query(
      `ALTER TABLE "wms"."warehouse_profiles" ADD COLUMN "pack_photo_required" boolean NOT NULL DEFAULT true`,
    );
    await q.query(`
      ALTER TABLE "wms"."skus" ADD COLUMN "weight_flagged_at" timestamptz,
        ADD COLUMN "weight_reviewed_at" timestamptz`);
    await q.query(`
      ALTER TABLE "wms"."outbound_orders" ADD COLUMN "packed_at" timestamptz,
        ADD COLUMN "dispatched_at" timestamptz, ADD COLUMN "put_back_at" timestamptz`);

    // ---- manifests: one open manifest per courier per warehouse (§7.7)
    await q.query(`
      CREATE TABLE "wms"."manifests" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "manifest_no" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "courier_account_id" text NOT NULL,
        "oms_manifest_id" text,
        "status" text NOT NULL DEFAULT 'open',
        "closed_at" timestamptz,
        "closed_by" uuid,
        "exceptions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "exceptions_accepted_by" uuid,
        "exception_reason" text,
        "dispatched_at" timestamptz,
        ${STD},
        CONSTRAINT "uq_wms_manifests_no" UNIQUE ("organisation_id", "manifest_no"),
        CONSTRAINT "ck_wms_manifests_status" CHECK ("status" IN ('open', 'closed', 'dispatched'))
      )`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_manifests_open_courier" ON "wms"."manifests" ("location_id", "courier_account_id")
        WHERE "status" = 'open'`);
    await q.query(
      `CREATE INDEX "ix_wms_manifests_location" ON "wms"."manifests" ("organisation_id", "location_id", "status")`,
    );

    // ---- packages + items (task.md §6.4)
    await q.query(`
      CREATE TABLE "wms"."packages" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "ref" text NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "outbound_order_id" uuid NOT NULL REFERENCES "wms"."outbound_orders" ("id"),
        "order_id" text NOT NULL,
        "shipment_id" text,
        "awb" text,
        "courier_account_id" text,
        "package_no" int NOT NULL,
        "package_count" int NOT NULL DEFAULT 1,
        "station_id" uuid REFERENCES "wms"."stations" ("id"),
        "packed_by" uuid,
        "box_preset_id" uuid REFERENCES "wms"."box_presets" ("id"),
        "length_mm" int,
        "width_mm" int,
        "height_mm" int,
        "tare_g" int NOT NULL DEFAULT 0,
        "weight_g" int,
        "weight_source" text,
        "scale_id" uuid REFERENCES "wms"."scales" ("id"),
        "expected_weight_g" int,
        "expected_weight_min_g" int,
        "expected_weight_max_g" int,
        "weight_status" text NOT NULL DEFAULT 'pending',
        "weight_override_by" uuid,
        "weight_override_reason" text,
        "weight_override_note" text,
        "weight_override_at" timestamptz,
        "photo_file_ids" uuid[] NOT NULL DEFAULT '{}',
        "label_file_id" uuid,
        "invoice_file_id" uuid,
        "label_printed_at" timestamptz,
        "label_stale" boolean NOT NULL DEFAULT false,
        "awb_verified_at" timestamptz,
        "status" text NOT NULL DEFAULT 'open',
        "closed_at" timestamptz,
        "manifest_id" uuid REFERENCES "wms"."manifests" ("id"),
        "dispatched_at" timestamptz,
        "unpack_required_at" timestamptz,
        "unpack_reason" text,
        "unpacked_at" timestamptz,
        "unpacked_by" uuid,
        "dispatch_exception_at" timestamptz,
        "client_event_id" text,
        ${STD},
        CONSTRAINT "uq_wms_packages_ref" UNIQUE ("organisation_id", "ref"),
        CONSTRAINT "uq_wms_packages_order_no" UNIQUE ("outbound_order_id", "package_no"),
        CONSTRAINT "uq_wms_packages_client_event" UNIQUE ("organisation_id", "client_event_id"),
        CONSTRAINT "ck_wms_packages_status" CHECK ("status" IN ('open', 'closed', 'manifested', 'dispatched', 'unpacked')),
        CONSTRAINT "ck_wms_packages_weight_source" CHECK ("weight_source" IS NULL OR "weight_source" IN ('scale', 'manual')),
        CONSTRAINT "ck_wms_packages_weight_status" CHECK ("weight_status" IN ('pending', 'ok', 'out_of_tolerance', 'overridden', 'unchecked')),
        CONSTRAINT "ck_wms_packages_numbers" CHECK ("package_no" > 0 AND "package_count" >= "package_no"),
        CONSTRAINT "ck_wms_packages_dims" CHECK (
          coalesce("length_mm", 1) > 0 AND coalesce("width_mm", 1) > 0 AND coalesce("height_mm", 1) > 0
          AND coalesce("weight_g", 1) > 0 AND "tare_g" >= 0),
        CONSTRAINT "ck_wms_packages_manifest" CHECK ("status" NOT IN ('manifested', 'dispatched') OR "manifest_id" IS NOT NULL)
      )`);
    // Only one package per order is being filled at a time ("Add box" opens the next one).
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_packages_open_per_order" ON "wms"."packages" ("outbound_order_id")
        WHERE "status" = 'open'`);
    await q.query(
      `CREATE INDEX "ix_wms_packages_location" ON "wms"."packages" ("organisation_id", "location_id", "status")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_packages_awb" ON "wms"."packages" ("organisation_id", "awb") WHERE "awb" IS NOT NULL`,
    );
    await q.query(`CREATE INDEX "ix_wms_packages_manifest" ON "wms"."packages" ("manifest_id")`);
    await q.query(`
      CREATE TABLE "wms"."package_items" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "package_id" uuid NOT NULL REFERENCES "wms"."packages" ("id") ON DELETE CASCADE,
        "outbound_order_id" uuid NOT NULL REFERENCES "wms"."outbound_orders" ("id"),
        "order_line_id" text NOT NULL,
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "bin_id" uuid NOT NULL REFERENCES "wms"."bins" ("id"),
        "bundle_sku_id" uuid REFERENCES "wms"."skus" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "serials" text[] NOT NULL DEFAULT '{}',
        "scanned_by" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" int NOT NULL DEFAULT 1,
        CONSTRAINT "ck_wms_package_items_qty" CHECK ("qty" > 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_package_items_package" ON "wms"."package_items" ("package_id")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_package_items_order" ON "wms"."package_items" ("outbound_order_id")`,
    );

    // ---- manifest scans and dispatch signatures (task.md §6.4)
    await q.query(`
      CREATE TABLE "wms"."manifest_scans" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "manifest_id" uuid NOT NULL REFERENCES "wms"."manifests" ("id"),
        "package_id" uuid NOT NULL REFERENCES "wms"."packages" ("id"),
        "awb" text,
        "scanned_by" uuid,
        "scanned_at" timestamptz NOT NULL DEFAULT now(),
        "device_id" uuid,
        "client_event_id" text,
        CONSTRAINT "uq_wms_manifest_scans_package" UNIQUE ("package_id")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_manifest_scans_manifest" ON "wms"."manifest_scans" ("manifest_id")`,
    );
    await q.query(`
      CREATE TABLE "wms"."dispatch_signatures" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "manifest_id" uuid NOT NULL REFERENCES "wms"."manifests" ("id"),
        "signature_file_id" uuid,
        "courier_rep_name" text NOT NULL,
        "vehicle_no" text,
        "signed_at" timestamptz NOT NULL DEFAULT now(),
        "signed_by" uuid,
        "device_id" uuid,
        CONSTRAINT "uq_wms_dispatch_signatures_manifest" UNIQUE ("manifest_id")
      )`);

    // ---- floor: pack and dispatch tasks
    await q.query(
      `ALTER TABLE "wms"."floor_task_claims" DROP CONSTRAINT "ck_wms_floor_task_claims_kind"`,
    );
    await q.query(`
      ALTER TABLE "wms"."floor_task_claims" ADD CONSTRAINT "ck_wms_floor_task_claims_kind"
        CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick', 'pack', 'dispatch'))`);

    // ---- invariant 4 (task.md §5.5): packed stock = items of closed / manifested packages
    await q.query(
      `ALTER FUNCTION "wms"."check_invariants"(uuid) RENAME TO "check_invariants_core"`,
    );
    await q.query(`
      CREATE FUNCTION "wms"."check_invariants"(p_org uuid)
      RETURNS TABLE ("invariant" text, "detail" text)
      LANGUAGE sql STABLE AS $$
        SELECT c.invariant, c.detail FROM wms.check_invariants_core(p_org) c
        UNION ALL
        SELECT 'packed_in_packages', format('loc %s bin %s sku %s batch %s: packed %s in packages %s',
            coalesce(i.location_id, k.location_id), coalesce(i.bin_id, k.bin_id), coalesce(i.sku_id, k.sku_id),
            coalesce(i.batch_id, k.batch_id), coalesce(i.qty, 0), coalesce(k.qty, 0))
        FROM (SELECT location_id, bin_id, sku_id, batch_id, sum(qty) AS qty FROM wms.inventory_items
               WHERE organisation_id = p_org AND state = 'packed' AND qty <> 0 GROUP BY 1, 2, 3, 4) i
        FULL JOIN (SELECT p.location_id, pi.bin_id, pi.sku_id, pi.batch_id, sum(pi.qty) AS qty
                     FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
                    WHERE p.organisation_id = p_org AND p.status IN ('closed', 'manifested') GROUP BY 1, 2, 3, 4) k
          ON i.location_id = k.location_id AND i.bin_id IS NOT DISTINCT FROM k.bin_id AND i.sku_id = k.sku_id
         AND i.batch_id IS NOT DISTINCT FROM k.batch_id
        WHERE coalesce(i.qty, 0) <> coalesce(k.qty, 0)
      $$`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP FUNCTION "wms"."check_invariants"(uuid)`);
    await q.query(
      `ALTER FUNCTION "wms"."check_invariants_core"(uuid) RENAME TO "check_invariants"`,
    );
    await q.query(
      `DELETE FROM "wms"."floor_task_claims" WHERE "task_kind" IN ('pack', 'dispatch')`,
    );
    await q.query(
      `ALTER TABLE "wms"."floor_task_claims" DROP CONSTRAINT "ck_wms_floor_task_claims_kind"`,
    );
    await q.query(`
      ALTER TABLE "wms"."floor_task_claims" ADD CONSTRAINT "ck_wms_floor_task_claims_kind"
        CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick'))`);
    await q.query(`DROP TABLE "wms"."dispatch_signatures"`);
    await q.query(`DROP TABLE "wms"."manifest_scans"`);
    await q.query(`DROP TABLE "wms"."package_items"`);
    await q.query(`DROP TABLE "wms"."packages"`);
    await q.query(`DROP TABLE "wms"."manifests"`);
    await q.query(`
      ALTER TABLE "wms"."outbound_orders" DROP COLUMN "put_back_at", DROP COLUMN "dispatched_at",
        DROP COLUMN "packed_at"`);
    await q.query(
      `ALTER TABLE "wms"."skus" DROP COLUMN "weight_reviewed_at", DROP COLUMN "weight_flagged_at"`,
    );
    await q.query(`ALTER TABLE "wms"."warehouse_profiles" DROP COLUMN "pack_photo_required"`);
    for (const [seq] of [...SEQUENCES].reverse()) await q.query(`DROP SEQUENCE "wms"."${seq}"`);
  }
}
