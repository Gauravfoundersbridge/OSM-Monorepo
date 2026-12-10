import { MigrationInterface, QueryRunner } from 'typeorm';

/** Standard columns for editable rows (task.md §6). */
const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

/**
 * WMS migration 0002 (P2-DB-01..04; task.md §6.1–6.2): locations + warehouse profiles,
 * zones, bin types, bins, the SKU read-model (D-04), reason codes, QC checklists and label
 * templates. Bins also carry `used_*` columns maintained only by the ledger posting service
 * (P3), so utilisation and auto-`full` are a single-row read.
 */
export class CreateSetupAndCatalogue1796947200000 implements MigrationInterface {
  name = 'CreateSetupAndCatalogue1796947200000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "wms"."locations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "kind" text NOT NULL,
        "sub_kind" text,
        "address" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "gstin" text,
        "state_code" text,
        "pincode" text,
        "timezone" text NOT NULL DEFAULT 'Asia/Kolkata',
        "is_sellable" boolean NOT NULL DEFAULT true,
        "is_default_ship_from" boolean NOT NULL DEFAULT false,
        "status" text NOT NULL DEFAULT 'active',
        ${STD},
        CONSTRAINT "uq_wms_locations_code" UNIQUE ("organisation_id", "code"),
        CONSTRAINT "ck_wms_locations_code" CHECK ("code" ~ '^[A-Z0-9-]{1,32}$'),
        CONSTRAINT "ck_wms_locations_kind" CHECK ("kind" IN ('warehouse', 'owned_not_controlled', 'in_transit')),
        CONSTRAINT "ck_wms_locations_sub_kind" CHECK ("sub_kind" IS NULL OR "sub_kind" IN ('marketplace_fc', 'dark_store', 'job_worker')),
        CONSTRAINT "ck_wms_locations_status" CHECK ("status" IN ('active', 'closed'))
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_wms_locations_default_ship_from" ON "wms"."locations" ("organisation_id") WHERE "is_default_ship_from"`,
    );

    await q.query(`
      CREATE TABLE "wms"."warehouse_profiles" (
        "location_id" uuid PRIMARY KEY REFERENCES "wms"."locations" ("id") ON DELETE CASCADE,
        "operating_hours" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "holidays" date[] NOT NULL DEFAULT '{}',
        "courier_cutoffs" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "receiving_bin_id" uuid,
        "qc_policy" text NOT NULL DEFAULT 'by_item_class',
        "putaway_strategy_id" uuid,
        "pick_strategy_id" uuid,
        "count_policy" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "weight_tolerance_pct" numeric(5,2) NOT NULL DEFAULT 5,
        "photo_required" boolean NOT NULL DEFAULT true,
        "manual_qty_threshold" int NOT NULL DEFAULT 10,
        "adjustment_approval_paise" bigint NOT NULL DEFAULT 500000,
        "adjustment_owner_approval_paise" bigint NOT NULL DEFAULT 5000000,
        "count_variance_pct" numeric(5,2) NOT NULL DEFAULT 2,
        "reservation_expiry_hours" int NOT NULL DEFAULT 24,
        "strict_fefo" boolean NOT NULL DEFAULT false,
        "settings" jsonb NOT NULL DEFAULT '{}'::jsonb,
        ${STD},
        CONSTRAINT "ck_wms_wp_qc_policy" CHECK ("qc_policy" IN ('none', 'by_item_class', 'all')),
        CONSTRAINT "ck_wms_wp_ranges" CHECK (
          "weight_tolerance_pct" BETWEEN 0 AND 100 AND "count_variance_pct" BETWEEN 0 AND 100
          AND "manual_qty_threshold" >= 0 AND "reservation_expiry_hours" > 0
          AND "adjustment_approval_paise" >= 0
          AND "adjustment_owner_approval_paise" >= "adjustment_approval_paise")
      )`);

    await q.query(`
      CREATE TABLE "wms"."zones" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "kind" text NOT NULL,
        "temperature_class" text NOT NULL DEFAULT 'ambient',
        "pick_sequence_start" int NOT NULL DEFAULT 1,
        "is_sellable_zone" boolean NOT NULL DEFAULT true,
        "status" text NOT NULL DEFAULT 'active',
        ${STD},
        CONSTRAINT "uq_wms_zones_code" UNIQUE ("location_id", "code"),
        CONSTRAINT "ck_wms_zones_code" CHECK ("code" ~ '^[A-Z0-9-]{1,16}$'),
        CONSTRAINT "ck_wms_zones_kind" CHECK ("kind" IN ('receiving', 'qc', 'bulk', 'pick', 'packing', 'staging', 'returns', 'quarantine', 'damaged')),
        CONSTRAINT "ck_wms_zones_temp" CHECK ("temperature_class" IN ('ambient', 'cool', 'cold', 'frozen')),
        CONSTRAINT "ck_wms_zones_status" CHECK ("status" IN ('active', 'inactive'))
      )`);

    await q.query(`
      CREATE TABLE "wms"."bin_types" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "kind" text NOT NULL,
        "length_mm" int,
        "width_mm" int,
        "height_mm" int,
        "default_capacity_units" int,
        "default_capacity_volume_cm3" bigint,
        "default_capacity_weight_g" bigint,
        "capacity_measure" text NOT NULL DEFAULT 'units',
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "uq_wms_bin_types_code" UNIQUE ("organisation_id", "code"),
        CONSTRAINT "ck_wms_bin_types_kind" CHECK ("kind" IN ('pallet', 'shelf', 'carton_flow', 'tote_slot', 'floor')),
        CONSTRAINT "ck_wms_bin_types_measure" CHECK ("capacity_measure" IN ('units', 'volume', 'weight')),
        CONSTRAINT "ck_wms_bin_types_positive" CHECK (
          coalesce("default_capacity_units", 1) > 0 AND coalesce("default_capacity_volume_cm3", 1) > 0
          AND coalesce("default_capacity_weight_g", 1) > 0)
      )`);

    await q.query(`
      CREATE TABLE "wms"."bins" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "zone_id" uuid NOT NULL REFERENCES "wms"."zones" ("id"),
        "bin_type_id" uuid NOT NULL REFERENCES "wms"."bin_types" ("id"),
        "code" text NOT NULL,
        "barcode" text NOT NULL,
        "aisle" text,
        "rack" text,
        "shelf" text,
        "position" text,
        "pick_sequence" int NOT NULL DEFAULT 0,
        "capacity_units" int,
        "capacity_volume_cm3" bigint,
        "capacity_weight_g" bigint,
        "temperature_class" text NOT NULL DEFAULT 'ambient',
        "allowed_item_classes" text[] NOT NULL DEFAULT '{}',
        "is_pickable" boolean NOT NULL DEFAULT true,
        "is_receivable" boolean NOT NULL DEFAULT true,
        "mixed_sku_allowed" boolean NOT NULL DEFAULT false,
        "mixed_batch_allowed" boolean NOT NULL DEFAULT false,
        "status" text NOT NULL DEFAULT 'active',
        "block_reason" text,
        "over_capacity" boolean NOT NULL DEFAULT false,
        "fixed_sku_id" uuid,
        "last_counted_at" timestamptz,
        "used_units" numeric(14,3) NOT NULL DEFAULT 0,
        "used_volume_cm3" numeric(18,3) NOT NULL DEFAULT 0,
        "used_weight_g" numeric(18,3) NOT NULL DEFAULT 0,
        ${STD},
        CONSTRAINT "uq_wms_bins_code" UNIQUE ("location_id", "code"),
        CONSTRAINT "uq_wms_bins_barcode" UNIQUE ("location_id", "barcode"),
        CONSTRAINT "ck_wms_bins_code" CHECK ("code" ~ '^[A-Z0-9-]{1,32}$' AND "barcode" ~ '^[A-Z0-9-]{1,32}$'),
        CONSTRAINT "ck_wms_bins_status" CHECK ("status" IN ('active', 'blocked', 'full')),
        CONSTRAINT "ck_wms_bins_blocked_reason" CHECK ("status" <> 'blocked' OR "block_reason" IS NOT NULL),
        CONSTRAINT "ck_wms_bins_temp" CHECK ("temperature_class" IN ('ambient', 'cool', 'cold', 'frozen')),
        CONSTRAINT "ck_wms_bins_used" CHECK ("used_units" >= 0 AND "used_volume_cm3" >= 0 AND "used_weight_g" >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_bins_sequence" ON "wms"."bins" ("location_id", "pick_sequence")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_bins_tree" ON "wms"."bins" ("zone_id", "aisle", "rack", "shelf")`,
    );

    await q.query(`
      CREATE TABLE "wms"."skus" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "code" text NOT NULL,
        "name" text NOT NULL,
        "category" text NOT NULL,
        "sub_category" text,
        "brand" text,
        "item_class" text NOT NULL DEFAULT 'general',
        "uom" text NOT NULL DEFAULT 'each',
        "weight_g" int,
        "weight_needs_review" boolean NOT NULL DEFAULT false,
        "length_mm" int,
        "width_mm" int,
        "height_mm" int,
        "mrp_paise" bigint,
        "standard_cost_paise" bigint,
        "hsn_code" text,
        "image_url" text,
        "is_batch_tracked" boolean NOT NULL DEFAULT false,
        "is_expiry_tracked" boolean NOT NULL DEFAULT false,
        "is_serial_captured" boolean NOT NULL DEFAULT false,
        "min_shelf_life_days" int,
        "is_bundle" boolean NOT NULL DEFAULT false,
        "abc_class" text,
        "status" text NOT NULL DEFAULT 'active',
        "source_version" int NOT NULL DEFAULT 1,
        ${STD},
        CONSTRAINT "uq_wms_skus_code" UNIQUE ("organisation_id", "code"),
        CONSTRAINT "ck_wms_skus_item_class" CHECK ("item_class" IN ('general', 'fragile', 'liquid', 'cosmetic', 'food', 'supplement', 'electronics', 'apparel')),
        CONSTRAINT "ck_wms_skus_abc" CHECK ("abc_class" IS NULL OR "abc_class" IN ('A', 'B', 'C')),
        CONSTRAINT "ck_wms_skus_status" CHECK ("status" IN ('active', 'inactive')),
        CONSTRAINT "ck_wms_skus_money" CHECK (coalesce("mrp_paise", 0) >= 0 AND coalesce("standard_cost_paise", 0) >= 0),
        CONSTRAINT "ck_wms_skus_expiry_needs_batch" CHECK (NOT "is_expiry_tracked" OR "is_batch_tracked")
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_skus_category" ON "wms"."skus" ("organisation_id", "category")`,
    );

    await q.query(`
      CREATE TABLE "wms"."sku_barcodes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id") ON DELETE CASCADE,
        "barcode" text NOT NULL,
        "kind" text NOT NULL DEFAULT 'unit',
        "qty_per" int NOT NULL DEFAULT 1,
        ${STD},
        CONSTRAINT "uq_wms_sku_barcodes" UNIQUE ("organisation_id", "barcode"),
        CONSTRAINT "ck_wms_sku_barcodes_kind" CHECK ("kind" IN ('unit', 'inner', 'case', 'gtin')),
        CONSTRAINT "ck_wms_sku_barcodes_qty" CHECK ("qty_per" > 0)
      )`);

    await q.query(`
      CREATE TABLE "wms"."bundle_components" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "bundle_sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id") ON DELETE CASCADE,
        "component_sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "qty" int NOT NULL,
        ${STD},
        CONSTRAINT "uq_wms_bundle_components" UNIQUE ("bundle_sku_id", "component_sku_id"),
        CONSTRAINT "ck_wms_bundle_components_qty" CHECK ("qty" > 0 AND "bundle_sku_id" <> "component_sku_id")
      )`);

    await q.query(`
      CREATE TABLE "wms"."reason_codes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "kind" text NOT NULL,
        "code" text NOT NULL,
        "label" text NOT NULL,
        "requires_photo" boolean NOT NULL DEFAULT false,
        "requires_approval" boolean NOT NULL DEFAULT false,
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD},
        CONSTRAINT "uq_wms_reason_codes" UNIQUE ("organisation_id", "kind", "code"),
        CONSTRAINT "ck_wms_reason_codes_kind" CHECK ("kind" IN ('adjustment', 'damage', 'short_pick', 'override', 'return_grade', 'hold', 'block', 'close_short', 'return_to_oms'))
      )`);

    await q.query(`
      CREATE TABLE "wms"."qc_checklists" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "item_class" text NOT NULL,
        "name" text NOT NULL,
        "steps" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "is_active" boolean NOT NULL DEFAULT true,
        ${STD}
      )`);

    await q.query(`
      CREATE TABLE "wms"."label_templates" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "kind" text NOT NULL,
        "name" text NOT NULL,
        "format" text NOT NULL,
        "body" text NOT NULL,
        "variables" text[] NOT NULL DEFAULT '{}',
        "is_default" boolean NOT NULL DEFAULT false,
        ${STD},
        CONSTRAINT "ck_wms_label_templates_kind" CHECK ("kind" IN ('bin', 'putaway', 'tote', 'package', 'courier')),
        CONSTRAINT "ck_wms_label_templates_format" CHECK ("format" IN ('zpl', 'pdf'))
      )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const table of [
      'label_templates',
      'qc_checklists',
      'reason_codes',
      'bundle_components',
      'sku_barcodes',
      'skus',
      'bins',
      'bin_types',
      'zones',
      'warehouse_profiles',
      'locations',
    ])
      await q.query(`DROP TABLE "wms"."${table}"`);
  }
}
