import { MigrationInterface, QueryRunner } from 'typeorm';

const STD = `
  "organisation_id" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "version" int NOT NULL DEFAULT 1`;

const STATES = `'received','qc_hold','available','reserved','picked','packed','dispatched','returned','damaged','scrapped'`;
/** States that occupy bin capacity (task.md §7.1). */
const CAPACITY_STATES = `'received','qc_hold','available','reserved','returned','damaged'`;

/**
 * WMS migration 0003 (P3-DB-01..06; task.md §5, §6.3): batches, the append-only partitioned
 * stock ledger, positions, per-SKU summary, FIFO cost layers, reservations, holds, partition
 * maintenance, the ledger-derived positions view and `wms.check_invariants()`.
 *
 * Only LedgerService writes stock_ledger / inventory_items / stock_summary / cost_layers /
 * bins.used_*; the refresh functions below are its helpers.
 */
export class CreateInventoryCore1797033600000 implements MigrationInterface {
  name = 'CreateInventoryCore1797033600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "wms"."batches" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_no" text NOT NULL,
        "manufactured_on" date,
        "expires_on" date,
        "received_on" date NOT NULL DEFAULT current_date,
        "supplier_party_id" uuid,
        "unit_cost_paise" bigint,
        "status" text NOT NULL DEFAULT 'active',
        "source_kind" text NOT NULL DEFAULT 'grn',
        "source_grn_id" uuid,
        ${STD},
        CONSTRAINT "uq_wms_batches" UNIQUE ("organisation_id", "sku_id", "batch_no"),
        CONSTRAINT "ck_wms_batches_dates" CHECK ("expires_on" IS NULL OR "manufactured_on" IS NULL OR "expires_on" >= "manufactured_on"),
        CONSTRAINT "ck_wms_batches_status" CHECK ("status" IN ('active', 'expired', 'recalled', 'blocked')),
        CONSTRAINT "ck_wms_batches_source" CHECK ("source_kind" IN ('grn', 'return', 'kit', 'opening')),
        CONSTRAINT "ck_wms_batches_cost" CHECK (coalesce("unit_cost_paise", 0) >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_batches_expiry" ON "wms"."batches" ("sku_id", "expires_on")`,
    );

    await q.query(`
      CREATE TABLE "wms"."stock_ledger" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "posting_id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "sku_id" uuid NOT NULL,
        "batch_id" uuid,
        "from_bin_id" uuid,
        "to_bin_id" uuid,
        "from_state" text,
        "to_state" text,
        "qty" numeric(14,3) NOT NULL,
        "uom" text NOT NULL DEFAULT 'each',
        "reason_code" text NOT NULL,
        "document_kind" text NOT NULL,
        "document_id" text NOT NULL,
        "document_line_id" text,
        "unit_cost_paise" bigint,
        "cost_layer_id" uuid,
        "actor_user_id" uuid,
        "device_id" uuid,
        "station_id" uuid,
        "occurred_at" timestamptz NOT NULL,
        "recorded_at" timestamptz NOT NULL DEFAULT now(),
        "client_event_id" text,
        "note" text,
        PRIMARY KEY ("id", "recorded_at"),
        CONSTRAINT "ck_wms_ledger_qty" CHECK ("qty" > 0),
        CONSTRAINT "ck_wms_ledger_direction" CHECK ("from_state" IS NOT NULL OR "to_state" IS NOT NULL),
        CONSTRAINT "ck_wms_ledger_states" CHECK (
          ("from_state" IS NULL OR "from_state" IN (${STATES})) AND ("to_state" IS NULL OR "to_state" IN (${STATES}))),
        CONSTRAINT "ck_wms_ledger_reason" CHECK ("reason_code" IN (
          'receipt','putaway','pick','pack','dispatch','return_receipt','grade','adjust_count','adjust_damage',
          'adjust_found','transfer_out','transfer_in','kit_build','kit_break','scrap','opening_balance',
          'reserve','unreserve','unpack','move','replenish','qc_accept','qc_reject')),
        CONSTRAINT "ck_wms_ledger_document" CHECK ("document_kind" IN (
          'grn','picklist','package','manifest','count','adjustment','stn','return_receipt','kitting_order',
          'stock_import','move_task','replenishment_task','putaway_task','reservation'))
      ) PARTITION BY RANGE ("recorded_at")`);
    await q.query(
      `CREATE TABLE "wms"."stock_ledger_default" PARTITION OF "wms"."stock_ledger" DEFAULT`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_ledger_sku" ON "wms"."stock_ledger" ("location_id", "sku_id", "recorded_at")`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_ledger_document" ON "wms"."stock_ledger" ("document_kind", "document_id")`,
    );
    await q.query(`CREATE INDEX "ix_wms_ledger_batch" ON "wms"."stock_ledger" ("batch_id")`);
    await q.query(`CREATE INDEX "ix_wms_ledger_from_bin" ON "wms"."stock_ledger" ("from_bin_id")`);
    await q.query(`CREATE INDEX "ix_wms_ledger_to_bin" ON "wms"."stock_ledger" ("to_bin_id")`);
    await q.query(
      `CREATE INDEX "ix_wms_ledger_keyset" ON "wms"."stock_ledger" ("organisation_id", "recorded_at" DESC, "id" DESC)`,
    );
    await q.query(`
      CREATE TRIGGER "trg_wms_stock_ledger_append_only"
        BEFORE UPDATE OR DELETE ON "wms"."stock_ledger"
        FOR EACH ROW EXECUTE FUNCTION "wms"."reject_mutation"()`);
    await q.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "wms"."stock_ledger" FROM PUBLIC`);

    // Monthly partitions; the default partition catches strays (P3-DB-05).
    await q.query(`
      CREATE FUNCTION "wms"."ensure_ledger_partitions"(months_ahead int DEFAULT 3) RETURNS int
      LANGUAGE plpgsql AS $$
      DECLARE
        m date := date_trunc('month', now())::date - interval '1 month';
        created int := 0;
        name text;
      BEGIN
        FOR i IN 0..months_ahead + 1 LOOP
          name := 'stock_ledger_' || to_char(m, 'YYYY_MM');
          IF to_regclass('wms.' || name) IS NULL THEN
            EXECUTE format('CREATE TABLE wms.%I PARTITION OF wms.stock_ledger FOR VALUES FROM (%L) TO (%L)',
              name, m, (m + interval '1 month')::date);
            created := created + 1;
          END IF;
          m := (m + interval '1 month')::date;
        END LOOP;
        RETURN created;
      END;
      $$`);
    await q.query(`SELECT "wms"."ensure_ledger_partitions"(3)`);

    await q.query(`
      CREATE TABLE "wms"."inventory_items" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "state" text NOT NULL,
        "qty" numeric(14,3) NOT NULL DEFAULT 0,
        "uom" text NOT NULL DEFAULT 'each',
        "last_movement_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wms_inventory_items" UNIQUE NULLS NOT DISTINCT ("location_id", "bin_id", "sku_id", "batch_id", "state"),
        CONSTRAINT "ck_wms_inventory_items_qty" CHECK ("qty" >= 0),
        CONSTRAINT "ck_wms_inventory_items_state" CHECK ("state" IN (${STATES}))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_inventory_items_sku" ON "wms"."inventory_items" ("sku_id", "location_id") WHERE "qty" > 0`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_inventory_items_bin" ON "wms"."inventory_items" ("bin_id") WHERE "qty" > 0`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_inventory_items_batch" ON "wms"."inventory_items" ("batch_id") WHERE "qty" > 0`,
    );

    await q.query(`
      CREATE TABLE "wms"."stock_summary" (
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "organisation_id" uuid NOT NULL,
        "available_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "sellable_available_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "reserved_unpinned_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "reserved_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "received_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "qc_hold_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "picked_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "packed_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "damaged_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "returned_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "in_transit_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "on_hand_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "last_movement_at" timestamptz,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("location_id", "sku_id")
      )`);

    await q.query(`
      CREATE TABLE "wms"."cost_layers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "source_kind" text NOT NULL,
        "source_id" text NOT NULL,
        "received_at" timestamptz NOT NULL,
        "qty_in" numeric(14,3) NOT NULL,
        "qty_remaining" numeric(14,3) NOT NULL,
        "unit_cost_paise" bigint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_wms_cost_layers_qty" CHECK ("qty_in" > 0 AND "qty_remaining" >= 0 AND "qty_remaining" <= "qty_in"),
        CONSTRAINT "ck_wms_cost_layers_cost" CHECK ("unit_cost_paise" >= 0)
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_cost_layers_fifo" ON "wms"."cost_layers" ("location_id", "sku_id", "received_at") WHERE "qty_remaining" > 0`,
    );

    await q.query(`
      CREATE TABLE "wms"."reservations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid NOT NULL REFERENCES "wms"."locations" ("id"),
        "sku_id" uuid NOT NULL REFERENCES "wms"."skus" ("id"),
        "batch_id" uuid REFERENCES "wms"."batches" ("id"),
        "bin_id" uuid REFERENCES "wms"."bins" ("id"),
        "qty" numeric(14,3) NOT NULL,
        "picked_qty" numeric(14,3) NOT NULL DEFAULT 0,
        "owner_kind" text NOT NULL,
        "owner_id" text NOT NULL,
        "status" text NOT NULL DEFAULT 'active',
        "expires_at" timestamptz,
        "released_at" timestamptz,
        "release_reason" text,
        ${STD},
        CONSTRAINT "ck_wms_reservations_qty" CHECK ("qty" > 0 AND "picked_qty" >= 0 AND "picked_qty" <= "qty"),
        CONSTRAINT "ck_wms_reservations_owner" CHECK ("owner_kind" IN ('order_line', 'transfer_line', 'kitting')),
        CONSTRAINT "ck_wms_reservations_status" CHECK ("status" IN ('active', 'picked', 'released', 'expired', 'consumed'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_reservations_owner" ON "wms"."reservations" ("owner_kind", "owner_id")`,
    );
    await q.query(`
      CREATE UNIQUE INDEX "uq_wms_reservations_active_owner" ON "wms"."reservations"
        ("organisation_id", "owner_kind", "owner_id", "sku_id", "bin_id", "batch_id") NULLS NOT DISTINCT
        WHERE "status" = 'active'`);
    await q.query(
      `CREATE INDEX "ix_wms_reservations_active" ON "wms"."reservations" ("location_id", "sku_id") WHERE "status" = 'active'`,
    );
    await q.query(
      `CREATE INDEX "ix_wms_reservations_expiry" ON "wms"."reservations" ("expires_at") WHERE "status" = 'active'`,
    );

    await q.query(`
      CREATE TABLE "wms"."holds" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "location_id" uuid REFERENCES "wms"."locations" ("id"),
        "scope_kind" text NOT NULL,
        "scope_id" uuid NOT NULL,
        "reason_code" text NOT NULL,
        "note" text,
        "placed_by" uuid,
        "placed_at" timestamptz NOT NULL DEFAULT now(),
        "released_by" uuid,
        "released_at" timestamptz,
        "release_reason" text,
        ${STD},
        CONSTRAINT "ck_wms_holds_scope" CHECK ("scope_kind" IN ('bin', 'batch', 'sku', 'item'))
      )`);
    await q.query(
      `CREATE INDEX "ix_wms_holds_active" ON "wms"."holds" ("scope_kind", "scope_id") WHERE "released_at" IS NULL`,
    );

    // Summary refresh: one row per (location, sku), recomputed from positions + reservations.
    // Sellable = available in active pickable bins of active sellable zones at a sellable,
    // active location, excluding expired / recalled / blocked batches (task.md §5.4, §7.3). Bins with no bin (owned-not-controlled) count as sellable
    // when the location is sellable.
    await q.query(`
      CREATE FUNCTION "wms"."refresh_stock_summary"(p_org uuid, p_location uuid, p_sku uuid) RETURNS void
      LANGUAGE plpgsql AS $$
      BEGIN
        -- Lock the row first; the UPDATE below then runs in a new statement whose snapshot
        -- sees every reservation / position committed before the lock was granted.
        INSERT INTO wms.stock_summary (organisation_id, location_id, sku_id)
        VALUES (p_org, p_location, p_sku) ON CONFLICT DO NOTHING;
        PERFORM 1 FROM wms.stock_summary WHERE location_id = p_location AND sku_id = p_sku FOR UPDATE;
        UPDATE wms.stock_summary s SET
          available_qty = x.available, sellable_available_qty = x.sellable, reserved_unpinned_qty = x.claimed,
          reserved_qty = x.reserved, received_qty = x.received, qc_hold_qty = x.qc_hold, picked_qty = x.picked,
          packed_qty = x.packed, damaged_qty = x.damaged, returned_qty = x.returned, in_transit_qty = x.in_transit,
          on_hand_qty = x.on_hand, last_movement_at = coalesce(x.last_movement, s.last_movement_at), updated_at = now()
        FROM (
          SELECT
            coalesce(sum(i.qty) FILTER (WHERE i.state = 'available'), 0) AS available,
            coalesce(sum(i.qty) FILTER (WHERE i.state = 'available' AND l.is_sellable AND l.status = 'active'
              AND (i.bin_id IS NULL OR (b.is_pickable AND b.status <> 'blocked' AND z.status = 'active' AND z.is_sellable_zone))
              AND (i.batch_id IS NULL OR (bt.status = 'active' AND (bt.expires_on IS NULL OR bt.expires_on >= current_date)))), 0) AS sellable,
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
            coalesce(sum(i.qty) FILTER (WHERE i.state NOT IN ('scrapped', 'dispatched')), 0) AS on_hand,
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
      $$`);

    // Bin usage by the bin type's measure; auto full/active unless blocked (task.md §7.1).
    await q.query(`
      CREATE FUNCTION "wms"."refresh_bin_usage"(p_bin uuid) RETURNS void
      LANGUAGE sql AS $$
        WITH used AS (
          SELECT coalesce(sum(i.qty), 0) AS units,
                 coalesce(sum(i.qty * coalesce(s.length_mm, 0) * coalesce(s.width_mm, 0) * coalesce(s.height_mm, 0) / 1000.0), 0) AS volume,
                 coalesce(sum(i.qty * coalesce(s.weight_g, 0)), 0) AS weight
          FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id
          WHERE i.bin_id = p_bin AND i.qty > 0 AND i.state IN (${CAPACITY_STATES})
        ), util AS (
          SELECT b.id,
                 CASE bt.capacity_measure
                   WHEN 'units' THEN u.units / nullif(b.capacity_units, 0)
                   WHEN 'volume' THEN u.volume / nullif(b.capacity_volume_cm3, 0)
                   ELSE u.weight / nullif(b.capacity_weight_g, 0) END AS ratio,
                 u.units, u.volume, u.weight
          FROM wms.bins b JOIN wms.bin_types bt ON bt.id = b.bin_type_id, used u
          WHERE b.id = p_bin
        )
        UPDATE wms.bins b SET
          used_units = util.units, used_volume_cm3 = util.volume, used_weight_g = util.weight,
          status = CASE WHEN b.status = 'blocked' THEN 'blocked'
                        WHEN coalesce(util.ratio, 0) >= 1 THEN 'full' ELSE 'active' END,
          over_capacity = coalesce(util.ratio, 0) > 1 AND b.over_capacity
        FROM util WHERE b.id = util.id;
      $$`);

    // Ledger-derived positions (P3-DB-06).
    await q.query(`
      CREATE VIEW "wms"."v_ledger_positions" AS
      SELECT location_id, bin_id, sku_id, batch_id, state, sum(delta) AS qty
      FROM (
        SELECT location_id, to_bin_id AS bin_id, sku_id, batch_id, to_state AS state, qty AS delta
          FROM wms.stock_ledger WHERE to_state IS NOT NULL
        UNION ALL
        SELECT location_id, from_bin_id, sku_id, batch_id, from_state, -qty
          FROM wms.stock_ledger WHERE from_state IS NOT NULL
      ) d
      GROUP BY location_id, bin_id, sku_id, batch_id, state`);

    // Invariants (task.md §5.5). Returns one row per violation; empty = healthy.
    await q.query(`
      CREATE FUNCTION "wms"."check_invariants"(p_org uuid)
      RETURNS TABLE ("invariant" text, "detail" text)
      LANGUAGE sql STABLE AS $$
        -- 1. positions = ledger sum
        SELECT 'positions_match_ledger', format('loc %s bin %s sku %s batch %s %s: table %s ledger %s',
            coalesce(i.location_id, v.location_id), coalesce(i.bin_id, v.bin_id), coalesce(i.sku_id, v.sku_id),
            coalesce(i.batch_id, v.batch_id), coalesce(i.state, v.state), coalesce(i.qty, 0), coalesce(v.qty, 0))
        FROM (SELECT * FROM wms.inventory_items WHERE organisation_id = p_org AND qty <> 0) i
        FULL JOIN (SELECT v.* FROM wms.v_ledger_positions v JOIN wms.locations l ON l.id = v.location_id
                   WHERE l.organisation_id = p_org AND v.qty <> 0) v
          ON i.location_id = v.location_id AND i.bin_id IS NOT DISTINCT FROM v.bin_id AND i.sku_id = v.sku_id
         AND i.batch_id IS NOT DISTINCT FROM v.batch_id AND i.state = v.state
        WHERE coalesce(i.qty, 0) <> coalesce(v.qty, 0)
        UNION ALL
        -- 2. no negative quantity
        SELECT 'no_negative_qty', format('item %s qty %s', id, qty)
        FROM wms.inventory_items WHERE organisation_id = p_org AND qty < 0
        UNION ALL
        -- 3. active reservations <= available + reserved + picked (any bin) per SKU and location
        SELECT 'reservations_covered', format('loc %s sku %s reserved %s stock %s', s.location_id, s.sku_id,
            r.open, s.available_qty + s.reserved_qty + s.picked_qty)
        FROM wms.stock_summary s
        JOIN (SELECT location_id, sku_id, sum(qty - picked_qty) AS open FROM wms.reservations
              WHERE organisation_id = p_org AND status = 'active' GROUP BY 1, 2) r
          ON r.location_id = s.location_id AND r.sku_id = s.sku_id
        WHERE r.open > s.available_qty + s.reserved_qty + s.picked_qty
        UNION ALL
        -- 6. FIFO cost layers = on hand per SKU and location
        SELECT 'cost_layers_match_on_hand', format('loc %s sku %s layers %s on hand %s',
            coalesce(c.location_id, h.location_id), coalesce(c.sku_id, h.sku_id), coalesce(c.qty, 0), coalesce(h.qty, 0))
        FROM (SELECT location_id, sku_id, sum(qty_remaining) qty FROM wms.cost_layers
              WHERE organisation_id = p_org GROUP BY 1, 2) c
        FULL JOIN (SELECT location_id, sku_id, sum(qty) qty FROM wms.inventory_items
                   WHERE organisation_id = p_org AND state NOT IN ('scrapped', 'dispatched') GROUP BY 1, 2) h
          ON c.location_id = h.location_id AND c.sku_id = h.sku_id
        WHERE coalesce(c.qty, 0) <> coalesce(h.qty, 0)
        UNION ALL
        -- summary on_hand = positions
        SELECT 'summary_matches_positions', format('loc %s sku %s summary %s items %s', s.location_id, s.sku_id,
            s.on_hand_qty, coalesce(h.qty, 0))
        FROM wms.stock_summary s
        LEFT JOIN (SELECT location_id, sku_id, sum(qty) qty FROM wms.inventory_items
                   WHERE organisation_id = p_org AND state NOT IN ('scrapped', 'dispatched') GROUP BY 1, 2) h
          ON h.location_id = s.location_id AND h.sku_id = s.sku_id
        WHERE s.organisation_id = p_org AND s.on_hand_qty <> coalesce(h.qty, 0)
      $$`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP FUNCTION "wms"."check_invariants"(uuid)`);
    await q.query(`DROP VIEW "wms"."v_ledger_positions"`);
    await q.query(`DROP FUNCTION "wms"."refresh_bin_usage"(uuid)`);
    await q.query(`DROP FUNCTION "wms"."refresh_stock_summary"(uuid, uuid, uuid)`);
    for (const table of [
      'holds',
      'reservations',
      'cost_layers',
      'stock_summary',
      'inventory_items',
    ])
      await q.query(`DROP TABLE "wms"."${table}"`);
    await q.query(`DROP TABLE "wms"."stock_ledger"`); // drops every partition with it
    await q.query(`DROP FUNCTION "wms"."ensure_ledger_partitions"(int)`);
    await q.query(`DROP TABLE "wms"."batches"`);
  }
}
