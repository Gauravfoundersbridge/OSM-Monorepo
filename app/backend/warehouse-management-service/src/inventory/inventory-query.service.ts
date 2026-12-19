import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { BatchListQuery, InventoryListQuery, LedgerQuery, PositionsQuery } from './inventory.dto';
import { StockByBinQuery } from './operations/operations.dto';

/** Expiry buckets used on the batches screen and dashboard (task.md §7.3). */
export const EXPIRY_BUCKET_SQL = `(CASE
  WHEN bt.expires_on IS NULL THEN 'no_expiry'
  WHEN bt.expires_on < current_date THEN 'expired'
  WHEN bt.expires_on < current_date + 30 THEN 'lt30'
  WHEN bt.expires_on < current_date + 90 THEN '30to90'
  ELSE 'gt90' END)`;

/** Bin utilisation % by its bin type's capacity measure. */
const UTIL_SQL = `(CASE bt.capacity_measure WHEN 'units' THEN b.used_units * 100.0 / nullif(b.capacity_units, 0)
  WHEN 'volume' THEN b.used_volume_cm3 * 100.0 / nullif(b.capacity_volume_cm3, 0)
  ELSE b.used_weight_g * 100.0 / nullif(b.capacity_weight_g, 0) END)`;

/** inventory_items row `i` is covered by an active hold (task.md §7.5). */
const HELD_SQL = `wms.position_held(i.organisation_id, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)`;

/** Outbound orders still in the warehouse's hands, in flow order (dashboard, task.md §10). */
export const OUTBOUND_STAGES = [
  'ready',
  'waved',
  'picking',
  'picked',
  'packing',
  'packed',
] as const;
export type OutboundStage = (typeof OUTBOUND_STAGES)[number];

export interface OutboundStageRow {
  stage: OutboundStage;
  orders: number;
  units: number;
  /** Cut-off already passed. */
  pastCutoff: number;
  /** Cut-off within the next 2 hours. */
  dueSoon: number;
  nextCutoffAt: string | null;
}

/** Every stage once, in flow order; stages with no orders read as zero. */
export function outboundStages(rows: Partial<OutboundStageRow>[]): OutboundStageRow[] {
  const byStage = new Map(rows.map((r) => [r.stage, r]));
  return OUTBOUND_STAGES.map((stage) => {
    const r = byStage.get(stage);
    return {
      stage,
      orders: r?.orders ?? 0,
      units: r?.units ?? 0,
      pastCutoff: r?.pastCutoff ?? 0,
      dueSoon: r?.dueSoon ?? 0,
      nextCutoffAt: r?.nextCutoffAt ? new Date(r.nextCutoffAt).toISOString() : null,
    };
  });
}

/** Read side of the stock engine (P3-BE-06/07/08). Never writes. */
@Injectable()
export class InventoryQueryService {
  constructor(private readonly dataSource: DataSource) {}

  private locations(ctx: Ctx, locationId?: string): string[] | null {
    if (locationId) {
      assertLocationInScope(ctx, locationId);
      return [locationId];
    }
    return scopedLocations(ctx);
  }

  /** Stock by SKU × location, from stock_summary. */
  async list(ctx: Ctx, query: InventoryListQuery) {
    const parsed = parseListQuery(query, [
      'sku',
      'on_hand',
      'available',
      'reserved',
      'last_movement',
    ] as const);
    const params: unknown[] = [ctx.organisationId, this.locations(ctx, query.location_id)];
    const where = ['ss.organisation_id = $1', '($2::uuid[] IS NULL OR ss.location_id = ANY($2))'];
    if (query.include_zero !== 'true')
      where.push('(ss.on_hand_qty > 0 OR ss.reserved_unpinned_qty > 0)');
    if (query.sku_id) {
      params.push(query.sku_id);
      where.push(`ss.sku_id = $${params.length}`);
    }
    if (query.category) {
      params.push(query.category);
      where.push(`s.category = $${params.length}`);
    }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`(s.code ILIKE $${params.length} OR s.name ILIKE $${params.length})`);
    }
    if (query.negative_risk === 'true')
      where.push('ss.reserved_unpinned_qty > ss.sellable_available_qty');
    if (query.zero_available === 'true')
      where.push('ss.sellable_available_qty - ss.reserved_unpinned_qty <= 0');
    if (query.held === 'true') where.push('ss.held_qty > 0');
    if (query.batch_tracked) {
      params.push(query.batch_tracked === 'true');
      where.push(`s.is_batch_tracked = $${params.length}`);
    }
    if (query.abc) {
      params.push(query.abc);
      where.push(`s.abc_class = $${params.length}`);
    }
    if (query.zone_id) {
      params.push(query.zone_id);
      where.push(`EXISTS (SELECT 1 FROM wms.inventory_items zi JOIN wms.bins zb ON zb.id = zi.bin_id
        WHERE zi.location_id = ss.location_id AND zi.sku_id = ss.sku_id AND zi.qty > 0 AND zb.zone_id = $${params.length})`);
    }
    if (query.state) {
      params.push(query.state);
      where.push(`EXISTS (SELECT 1 FROM wms.inventory_items si WHERE si.location_id = ss.location_id
        AND si.sku_id = ss.sku_id AND si.qty > 0 AND si.state = $${params.length})`);
    }
    if (query.expiring_within !== undefined) {
      params.push(query.expiring_within);
      where.push(`EXISTS (SELECT 1 FROM wms.inventory_items ei JOIN wms.batches eb ON eb.id = ei.batch_id
        WHERE ei.location_id = ss.location_id AND ei.sku_id = ss.sku_id AND ei.qty > 0
          AND ei.state NOT IN ('dispatched', 'scrapped') AND eb.expires_on < current_date + $${params.length}::int)`);
    }
    const order = {
      sku: 's.code',
      on_hand: 'ss.on_hand_qty',
      available: 'ss.sellable_available_qty - ss.reserved_unpinned_qty',
      reserved: 'ss.reserved_unpinned_qty + ss.reserved_qty',
      last_movement: 'ss.last_movement_at',
    }[parsed.sort.field];
    const from = `FROM wms.stock_summary ss JOIN wms.skus s ON s.id = ss.sku_id JOIN wms.locations l ON l.id = ss.location_id
                  WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT ss.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", s.category, s.is_expiry_tracked AS "isExpiryTracked",
              ss.location_id AS "locationId", l.code AS "locationCode",
              ss.on_hand_qty::float AS "onHand", ss.available_qty::float AS available,
              ss.sellable_available_qty::float AS "sellableAvailable", ss.reserved_unpinned_qty::float AS "reservedUnpinned",
              ss.reserved_qty::float AS "reservedPinned", ss.received_qty::float AS received, ss.qc_hold_qty::float AS "qcHold",
              ss.picked_qty::float AS picked, ss.packed_qty::float AS packed, ss.damaged_qty::float AS damaged,
              ss.returned_qty::float AS returned, ss.in_transit_qty::float AS "inTransit",
              greatest(ss.sellable_available_qty - ss.reserved_unpinned_qty, 0)::float AS "availableToPromise",
              (ss.reserved_unpinned_qty > ss.sellable_available_qty) AS "negativeRisk",
              ss.last_movement_at AS "lastMovementAt", ss.held_qty::float AS "heldQty",
              s.image_url AS "imageUrl", s.abc_class AS "abcClass", s.is_batch_tracked AS "isBatchTracked",
              agg.bins AS "binCount", agg.nearest_expiry AS "nearestExpiry",
              (SELECT coalesce(sum(c.qty_remaining * c.unit_cost_paise), 0)::bigint::text FROM wms.cost_layers c
                WHERE c.location_id = ss.location_id AND c.sku_id = ss.sku_id) AS "valuePaise"
       ${from.replace(
         'WHERE',
         `LEFT JOIN LATERAL (SELECT count(DISTINCT i.bin_id)::int AS bins, min(bt.expires_on) AS nearest_expiry
            FROM wms.inventory_items i LEFT JOIN wms.batches bt ON bt.id = i.batch_id
           WHERE i.location_id = ss.location_id AND i.sku_id = ss.sku_id AND i.qty > 0
             AND i.state NOT IN ('dispatched', 'scrapped')) agg ON true WHERE`,
       )} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, s.code, l.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  /** Positions by bin / batch / state (P3-BE-06). */
  async positions(ctx: Ctx, query: PositionsQuery) {
    const parsed = parseListQuery(query, ['bin', 'sku', 'expiry', 'qty'] as const);
    const params: unknown[] = [ctx.organisationId, this.locations(ctx, query.location_id)];
    const where = [
      'i.organisation_id = $1',
      '($2::uuid[] IS NULL OR i.location_id = ANY($2))',
      'i.qty > 0',
    ];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.sku_id) add('i.sku_id = ?', query.sku_id);
    if (query.bin_id) add('i.bin_id = ?', query.bin_id);
    if (query.zone_id) add('b.zone_id = ?', query.zone_id);
    if (query.batch_id) add('i.batch_id = ?', query.batch_id);
    if (query.state) add('i.state = ?', query.state);
    if (query.held === 'true') where.push(HELD_SQL);
    if (parsed.q) add('(s.code ILIKE ? OR b.code ILIKE ? OR bt.batch_no ILIKE ?)', `%${parsed.q}%`);
    const order = { bin: 'b.pick_sequence', sku: 's.code', expiry: 'bt.expires_on', qty: 'i.qty' }[
      parsed.sort.field
    ];
    const from = `FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id JOIN wms.locations l ON l.id = i.location_id
                  LEFT JOIN wms.bins b ON b.id = i.bin_id LEFT JOIN wms.zones z ON z.id = b.zone_id
                  LEFT JOIN wms.batches bt ON bt.id = i.batch_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT i.id, i.location_id AS "locationId", l.code AS "locationCode", i.bin_id AS "binId", b.code AS "binCode",
              z.code AS "zoneCode", b.status AS "binStatus", i.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              i.batch_id AS "batchId", bt.batch_no AS "batchNo", bt.expires_on AS "expiresOn", bt.status AS "batchStatus",
              i.state, i.qty::float AS qty, i.last_movement_at AS "lastMovementAt",
              ${HELD_SQL} AS held, z.kind AS "zoneKind", l.kind AS "locationKind"
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, b.code, s.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  /** Batches with on-hand and expiry bucket (P3-BE-03). */
  async batches(ctx: Ctx, query: BatchListQuery) {
    const parsed = parseListQuery(query, ['expiry', 'batch', 'sku', 'on_hand'] as const);
    const scope = this.locations(ctx, query.location_id);
    const params: unknown[] = [ctx.organisationId, scope];
    const where = ['bt.organisation_id = $1'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.sku_id) add('bt.sku_id = ?', query.sku_id);
    if (query.status) add('bt.status = ?', query.status);
    if (query.bucket) add(`${EXPIRY_BUCKET_SQL} = ?`, query.bucket);
    if (query.expiring_within)
      add(
        'bt.expires_on >= current_date AND bt.expires_on < current_date + ?::int',
        query.expiring_within,
      );
    if (parsed.q) add('(bt.batch_no ILIKE ? OR s.code ILIKE ?)', `%${parsed.q}%`);
    if (query.in_stock !== 'false') where.push('oh.qty > 0');
    const order = {
      expiry: 'bt.expires_on',
      batch: 'bt.batch_no',
      sku: 's.code',
      on_hand: 'oh.qty',
    }[parsed.sort.field];
    const from = `FROM wms.batches bt JOIN wms.skus s ON s.id = bt.sku_id
      LEFT JOIN LATERAL (SELECT coalesce(sum(i.qty), 0)::float AS qty, count(DISTINCT i.bin_id)::int AS bins
                           FROM wms.inventory_items i WHERE i.batch_id = bt.id AND i.qty > 0
                            AND i.state NOT IN ('dispatched', 'scrapped') AND ($2::uuid[] IS NULL OR i.location_id = ANY($2))) oh ON true
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT bt.id, bt.batch_no AS "batchNo", bt.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              bt.manufactured_on AS "manufacturedOn", bt.expires_on AS "expiresOn", bt.received_on AS "receivedOn",
              bt.status, ${EXPIRY_BUCKET_SQL} AS "expiryBucket", (bt.expires_on - current_date) AS "daysToExpiry",
              bt.unit_cost_paise AS "unitCostPaise", oh.qty AS "onHand", oh.bins AS "binCount",
              bt.status_reason AS "statusReason", bt.status_note AS "statusNote", bt.status_changed_at AS "statusChangedAt",
              (SELECT coalesce(jsonb_object_agg(x.state, x.qty), '{}'::jsonb) FROM (
                 SELECT i.state, sum(i.qty)::float AS qty FROM wms.inventory_items i
                  WHERE i.batch_id = bt.id AND i.qty > 0 AND ($2::uuid[] IS NULL OR i.location_id = ANY($2)) GROUP BY i.state) x) AS "qtyByState",
              (SELECT count(DISTINCT i.location_id)::int FROM wms.inventory_items i WHERE i.batch_id = bt.id AND i.qty > 0
                 AND i.state NOT IN ('dispatched', 'scrapped')) AS "locationCount"
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, bt.batch_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    const buckets = await this.dataSource.query(
      `SELECT ${EXPIRY_BUCKET_SQL} AS bucket, count(*)::int AS batches, coalesce(sum(oh.qty), 0)::float AS qty
         FROM wms.batches bt
         JOIN LATERAL (SELECT coalesce(sum(i.qty), 0) AS qty FROM wms.inventory_items i WHERE i.batch_id = bt.id AND i.qty > 0
                        AND i.state NOT IN ('dispatched', 'scrapped') AND ($2::uuid[] IS NULL OR i.location_id = ANY($2))) oh ON oh.qty > 0
        WHERE bt.organisation_id = $1 GROUP BY 1`,
      [ctx.organisationId, scope],
    );
    return { ...toListResponse(rows, total, parsed), buckets };
  }

  /** Ledger browser with keyset paging (P3-BE-07). Cursor = "<recorded_at ISO>|<id>". */
  async ledger(ctx: Ctx, query: LedgerQuery) {
    const limit = Math.min(query.limit ?? 50, query.format === 'csv' ? 50_000 : 200);
    const params: unknown[] = [ctx.organisationId, this.locations(ctx, query.location_id)];
    const where = ['g.organisation_id = $1', '($2::uuid[] IS NULL OR g.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.sku_id) add('g.sku_id = ?', query.sku_id);
    if (query.bin_id) add('(g.from_bin_id = ? OR g.to_bin_id = ?)', query.bin_id);
    if (query.batch_id) add('g.batch_id = ?', query.batch_id);
    if (query.reason) add('g.reason_code = ?', query.reason);
    if (query.document_id) add('g.document_id = ?', query.document_id);
    if (query.posting_id) add('g.posting_id = ?', query.posting_id);
    if (query.from) add('g.recorded_at >= ?', query.from);
    if (query.to) add('g.recorded_at < ?', query.to);
    if (query.cursor) {
      const [at, id] = query.cursor.split('|');
      if (!at || !id || Number.isNaN(Date.parse(at)))
        throw new BadRequestException('Invalid cursor');
      params.push(at, id);
      where.push(
        `(g.recorded_at, g.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }
    const rows: Record<string, unknown>[] = await this.dataSource.query(
      `SELECT g.id, g.posting_id AS "postingId", g.recorded_at AS "recordedAt", g.occurred_at AS "occurredAt",
              l.code AS "locationCode", s.code AS "skuCode", s.name AS "skuName", bt.batch_no AS "batchNo",
              fb.code AS "fromBin", tb.code AS "toBin", g.from_state AS "fromState", g.to_state AS "toState",
              g.qty::float AS qty, g.reason_code AS "reasonCode", g.document_kind AS "documentKind", g.document_id AS "documentId",
              g.unit_cost_paise AS "unitCostPaise", g.actor_user_id AS "actorUserId", u.display_name AS "actorName", g.note
         FROM wms.stock_ledger g JOIN wms.skus s ON s.id = g.sku_id JOIN wms.locations l ON l.id = g.location_id
         LEFT JOIN wms.batches bt ON bt.id = g.batch_id LEFT JOIN wms.bins fb ON fb.id = g.from_bin_id
         LEFT JOIN wms.bins tb ON tb.id = g.to_bin_id
         LEFT JOIN LATERAL (SELECT display_name FROM wms.user_location_scopes x WHERE x.user_id = g.actor_user_id LIMIT 1) u ON true
        WHERE ${where.join(' AND ')}
        ORDER BY g.recorded_at DESC, g.id DESC LIMIT ${limit + 1}`,
      params,
    );
    const more = rows.length > limit;
    const data = rows.slice(0, limit);
    const last = data[data.length - 1];
    const nextCursor =
      more && last ? `${new Date(last.recordedAt as string).toISOString()}|${last.id}` : null;
    return { data, meta: { limit, next_cursor: nextCursor } };
  }

  ledgerCsv(rows: Record<string, unknown>[], includeCost: boolean): string {
    const cols = [
      'recordedAt',
      'occurredAt',
      'postingId',
      'locationCode',
      'skuCode',
      'batchNo',
      'fromBin',
      'toBin',
      'fromState',
      'toState',
      'qty',
      'reasonCode',
      'documentKind',
      'documentId',
      'actorName',
      'note',
    ];
    if (includeCost) cols.push('unitCostPaise');
    const cell = (v: unknown): string => {
      if (v === null || v === undefined) return '';
      const s = v instanceof Date ? v.toISOString() : String(v);
      // Guard against CSV formula injection when opened in a spreadsheet.
      const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  }

  /** Stock by bin (P4-FE-02, spec §5.7): bins with utilisation and their contents. */
  async stockByBin(ctx: Ctx, query: StockByBinQuery) {
    const parsed = parseListQuery(query, ['bin', 'utilisation', 'zone', 'last_counted'] as const);
    const params: unknown[] = [ctx.organisationId, this.locations(ctx, query.location_id)];
    const where = ['b.organisation_id = $1', '($2::uuid[] IS NULL OR b.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.zone_id) add('b.zone_id = ?', query.zone_id);
    if (query.status) add('b.status = ?', query.status);
    if (query.has_stock !== 'false') where.push('b.used_units > 0');
    if (query.min_utilisation !== undefined) add(`${UTIL_SQL} >= ?`, query.min_utilisation);
    if (parsed.q)
      add(
        `(b.code ILIKE ? OR EXISTS (SELECT 1 FROM wms.inventory_items qi JOIN wms.skus qs ON qs.id = qi.sku_id
            WHERE qi.bin_id = b.id AND qi.qty > 0 AND qs.code ILIKE ?))`,
        `%${parsed.q}%`,
      );
    const order = {
      bin: 'b.pick_sequence',
      utilisation: UTIL_SQL,
      zone: 'z.code',
      last_counted: 'b.last_counted_at',
    }[parsed.sort.field];
    const from = `FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id JOIN wms.bin_types bt ON bt.id = b.bin_type_id
      JOIN wms.locations l ON l.id = b.location_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT b.id, b.code, b.location_id AS "locationId", l.code AS "locationCode", z.code AS "zoneCode", z.kind AS "zoneKind",
              bt.code AS "binTypeCode", bt.capacity_measure AS "capacityMeasure", b.status, b.block_reason AS "blockReason",
              b.over_capacity AS "overCapacity", b.is_pickable AS "isPickable", b.last_counted_at AS "lastCountedAt",
              round(${UTIL_SQL}, 1)::float AS "utilisationPct", b.used_units::float AS "usedUnits",
              EXISTS (SELECT 1 FROM wms.holds h WHERE h.scope_kind = 'bin' AND h.scope_id = b.id AND h.released_at IS NULL) AS "binHeld",
              (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'id', i.id, 'skuId', i.sku_id, 'skuCode', s.code, 'skuName', s.name, 'batchId', i.batch_id,
                  'batchNo', ib.batch_no, 'expiresOn', ib.expires_on, 'state', i.state, 'qty', i.qty::float,
                  'held', ${HELD_SQL}) ORDER BY s.code, i.state), '[]'::jsonb)
                 FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id LEFT JOIN wms.batches ib ON ib.id = i.batch_id
                WHERE i.bin_id = b.id AND i.qty > 0) AS contents
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, b.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  /** One SKU across locations with bin positions (P3-BE-06 /inventory/skus/:id). */
  async sku(ctx: Ctx, skuId: string) {
    const [sku] = await this.dataSource.query(
      `SELECT id, code, name, category FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
      [skuId, ctx.organisationId],
    );
    if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);
    const byLocation = (
      await this.list(ctx, {
        sku_id: skuId,
        page_size: 200,
        include_zero: 'true',
      } as InventoryListQuery)
    ).data;
    const positions = await this.positions(ctx, {
      sku_id: skuId,
      page_size: 200,
    } as PositionsQuery);
    return { sku, byLocation, positions: positions.data };
  }

  /** Live dashboard KPIs (P3-FE-06): stock by state, utilisation, expiry, negative risk. */
  async dashboard(ctx: Ctx, locationId?: string) {
    const scope = this.locations(ctx, locationId);
    const p = [ctx.organisationId, scope];
    const [stock] = await this.dataSource.query(
      `SELECT count(DISTINCT sku_id) FILTER (WHERE on_hand_qty > 0)::int AS "skusInStock",
              coalesce(sum(on_hand_qty), 0)::float AS "onHand", coalesce(sum(available_qty), 0)::float AS available,
              coalesce(sum(sellable_available_qty), 0)::float AS "sellableAvailable",
              coalesce(sum(greatest(sellable_available_qty - reserved_unpinned_qty, 0)), 0)::float AS "availableToPromise",
              coalesce(sum(reserved_unpinned_qty + reserved_qty), 0)::float AS reserved,
              coalesce(sum(reserved_qty), 0)::float AS "reservedPinned",
              coalesce(sum(received_qty), 0)::float AS received, coalesce(sum(qc_hold_qty), 0)::float AS "qcHold",
              coalesce(sum(picked_qty), 0)::float AS picked, coalesce(sum(packed_qty), 0)::float AS packed,
              coalesce(sum(damaged_qty), 0)::float AS damaged, coalesce(sum(returned_qty), 0)::float AS returned,
              coalesce(sum(in_transit_qty), 0)::float AS "inTransit",
              count(*) FILTER (WHERE reserved_unpinned_qty > sellable_available_qty)::int AS "negativeRiskSkus"
         FROM wms.stock_summary WHERE organisation_id = $1 AND ($2::uuid[] IS NULL OR location_id = ANY($2))`,
      p,
    );
    const [bins] = await this.dataSource.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE b.used_units > 0)::int AS occupied,
              count(*) FILTER (WHERE b.status = 'full')::int AS full, count(*) FILTER (WHERE b.status = 'blocked')::int AS blocked,
              count(*) FILTER (WHERE b.over_capacity)::int AS "overCapacity",
              round(coalesce(avg(CASE bt.capacity_measure WHEN 'units' THEN b.used_units * 100.0 / nullif(b.capacity_units, 0)
                    WHEN 'volume' THEN b.used_volume_cm3 * 100.0 / nullif(b.capacity_volume_cm3, 0)
                    ELSE b.used_weight_g * 100.0 / nullif(b.capacity_weight_g, 0) END), 0), 1)::float AS "avgUtilisationPct"
         FROM wms.bins b JOIN wms.bin_types bt ON bt.id = b.bin_type_id
        WHERE b.organisation_id = $1 AND ($2::uuid[] IS NULL OR b.location_id = ANY($2))`,
      p,
    );
    const expiry = await this.dataSource.query(
      `SELECT ${EXPIRY_BUCKET_SQL} AS bucket, count(DISTINCT bt.id)::int AS batches, sum(i.qty)::float AS qty
         FROM wms.inventory_items i JOIN wms.batches bt ON bt.id = i.batch_id
        WHERE i.organisation_id = $1 AND ($2::uuid[] IS NULL OR i.location_id = ANY($2)) AND i.qty > 0
          AND i.state NOT IN ('dispatched', 'scrapped') GROUP BY 1`,
      p,
    );
    const [reservations] = await this.dataSource.query(
      `SELECT count(*)::int AS active, coalesce(sum(qty - picked_qty), 0)::float AS qty,
              count(*) FILTER (WHERE expires_at < now() + interval '2 hours')::int AS "expiringSoon"
         FROM wms.reservations WHERE organisation_id = $1 AND status = 'active' AND ($2::uuid[] IS NULL OR location_id = ANY($2))`,
      p,
    );
    const [value] = await this.dataSource.query(
      `SELECT coalesce(sum(qty_remaining * unit_cost_paise), 0)::bigint::text AS "inventoryValuePaise"
         FROM wms.cost_layers WHERE organisation_id = $1 AND ($2::uuid[] IS NULL OR location_id = ANY($2))`,
      p,
    );
    const movements = await this.dataSource.query(
      `SELECT reason_code AS "reasonCode", count(DISTINCT posting_id)::int AS postings, sum(qty)::float AS qty
         FROM wms.stock_ledger WHERE organisation_id = $1 AND ($2::uuid[] IS NULL OR location_id = ANY($2))
          AND occurred_at > now() - interval '7 days' GROUP BY 1 ORDER BY 3 DESC`,
      p,
    );
    const lowStock = await this.dataSource.query(
      `SELECT s.id AS "skuId", s.code AS "skuCode", s.name AS "skuName", l.code AS "locationCode",
              ss.sellable_available_qty::float AS "sellableAvailable", ss.reserved_unpinned_qty::float AS "reservedUnpinned"
         FROM wms.stock_summary ss JOIN wms.skus s ON s.id = ss.sku_id JOIN wms.locations l ON l.id = ss.location_id
        WHERE ss.organisation_id = $1 AND ($2::uuid[] IS NULL OR ss.location_id = ANY($2))
          AND ss.reserved_unpinned_qty > ss.sellable_available_qty
        ORDER BY ss.reserved_unpinned_qty - ss.sellable_available_qty DESC LIMIT 10`,
      p,
    );
    const [transit] = await this.dataSource.query(
      `SELECT coalesce(sum(ss.on_hand_qty), 0)::float AS qty FROM wms.stock_summary ss JOIN wms.locations l ON l.id = ss.location_id
        WHERE ss.organisation_id = $1 AND l.kind = 'in_transit'`,
      [ctx.organisationId],
    );
    stock.inTransit += transit.qty;
    // P4: open work and controls (task.md §10 dashboard "open tasks by type").
    const [operations] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.holds WHERE organisation_id = $1 AND released_at IS NULL
                 AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "activeHolds",
              (SELECT coalesce(sum(held_qty), 0)::float FROM wms.stock_summary WHERE organisation_id = $1
                 AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "heldQty",
              (SELECT count(*)::int FROM wms.adjustments WHERE organisation_id = $1 AND status = 'pending_approval'
                 AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "pendingApprovals",
              (SELECT count(*)::int FROM wms.adjustments WHERE organisation_id = $1 AND status IN ('draft', 'approved')
                 AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "openAdjustments",
              (SELECT count(*)::int FROM wms.move_tasks WHERE organisation_id = $1 AND kind = 'move'
                 AND status IN ('open', 'in_progress') AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "openMoves",
              (SELECT count(*)::int FROM wms.move_tasks WHERE organisation_id = $1 AND kind = 'replenishment'
                 AND status IN ('open', 'in_progress') AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "openReplenishment",
              (SELECT count(*)::int FROM wms.batches WHERE organisation_id = $1 AND status IN ('blocked', 'recalled')) AS "blockedBatches"`,
      p,
    );
    // P5: inbound vs received today and the put-away ageing alert (task.md §10, §7.6).
    const [inbound] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.inbound_expectations e WHERE e.organisation_id = $1
                 AND ($2::uuid[] IS NULL OR e.location_id = ANY($2)) AND e.expected_on = current_date
                 AND e.status <> 'cancelled') AS "expectedToday",
              (SELECT coalesce(sum(el.expected_qty), 0)::float FROM wms.inbound_expectation_lines el
                 JOIN wms.inbound_expectations e ON e.id = el.expectation_id WHERE e.organisation_id = $1
                 AND ($2::uuid[] IS NULL OR e.location_id = ANY($2)) AND e.expected_on = current_date
                 AND e.status <> 'cancelled') AS "expectedTodayQty",
              (SELECT coalesce(sum(gl.received_qty), 0)::float FROM wms.grn_lines gl JOIN wms.grns g ON g.id = gl.grn_id
                 WHERE g.organisation_id = $1 AND ($2::uuid[] IS NULL OR g.location_id = ANY($2))
                 AND g.status <> 'cancelled' AND g.started_at >= current_date) AS "receivedTodayQty",
              (SELECT count(*)::int FROM wms.inbound_expectations e WHERE e.organisation_id = $1
                 AND ($2::uuid[] IS NULL OR e.location_id = ANY($2)) AND e.status = 'overdue') AS overdue,
              (SELECT count(*)::int FROM wms.grns g WHERE g.organisation_id = $1
                 AND ($2::uuid[] IS NULL OR g.location_id = ANY($2)) AND g.status IN ('open', 'counting')) AS "openGrns",
              (SELECT count(*)::int FROM wms.grns g WHERE g.organisation_id = $1
                 AND ($2::uuid[] IS NULL OR g.location_id = ANY($2)) AND g.excess_status = 'pending') AS "excessPending",
              (SELECT count(*)::int FROM wms.grn_lines gl JOIN wms.grns g ON g.id = gl.grn_id
                 WHERE g.organisation_id = $1 AND ($2::uuid[] IS NULL OR g.location_id = ANY($2))
                 AND gl.qc_required AND gl.qc_status = 'pending' AND gl.received_qty > 0
                 AND g.status NOT IN ('open', 'counting', 'cancelled')) AS "qcPending",
              (SELECT count(*)::int FROM wms.putaway_tasks t WHERE t.organisation_id = $1
                 AND ($2::uuid[] IS NULL OR t.location_id = ANY($2))
                 AND t.status IN ('open', 'in_progress', 'exception')) AS "putawayOpen"`,
      p,
    );
    const [ageing] = await this.dataSource.query(
      `SELECT count(*)::int AS tasks, coalesce(sum(t.qty - t.qty_done), 0)::float AS units, min(t.created_at) AS oldest
         FROM wms.putaway_tasks t JOIN wms.warehouse_profiles wp ON wp.location_id = t.location_id
        WHERE t.organisation_id = $1 AND ($2::uuid[] IS NULL OR t.location_id = ANY($2))
          AND t.status IN ('open', 'in_progress', 'exception')
          AND t.created_at < now() - make_interval(hours => wp.putaway_ageing_hours)`,
      p,
    );
    // P7: outbound by stage against cut-offs, pick work and short picks (task.md §10).
    const stageRows = await this.dataSource.query(
      `SELECT status AS stage, count(*)::int AS orders, coalesce(sum(unit_count), 0)::float AS units,
              count(*) FILTER (WHERE cutoff_at < now())::int AS "pastCutoff",
              count(*) FILTER (WHERE cutoff_at >= now() AND cutoff_at < now() + interval '2 hours')::int AS "dueSoon",
              min(cutoff_at) FILTER (WHERE cutoff_at >= now()) AS "nextCutoffAt"
         FROM wms.outbound_orders WHERE organisation_id = $1 AND ($2::uuid[] IS NULL OR location_id = ANY($2))
          AND status = ANY($3) GROUP BY status`,
      [...p, OUTBOUND_STAGES],
    );
    const [picking] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.waves WHERE organisation_id = $1 AND status = 'draft'
                 AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "draftWaves",
              (SELECT count(*)::int FROM wms.picklists WHERE organisation_id = $1
                 AND status IN ('open', 'assigned', 'in_progress') AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "openPicklists",
              (SELECT count(*)::int FROM wms.picklists WHERE organisation_id = $1 AND status = 'open'
                 AND assigned_to IS NULL AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "unassignedPicklists",
              (SELECT count(*)::int FROM wms.picklist_lines pl JOIN wms.picklists l ON l.id = pl.picklist_id
                 WHERE l.organisation_id = $1 AND ($2::uuid[] IS NULL OR l.location_id = ANY($2))
                 AND pl.qty_short > 0 AND pl.updated_at >= current_date) AS "shortLinesToday",
              (SELECT coalesce(sum(pl.qty_short), 0)::float FROM wms.picklist_lines pl JOIN wms.picklists l ON l.id = pl.picklist_id
                 WHERE l.organisation_id = $1 AND ($2::uuid[] IS NULL OR l.location_id = ANY($2))
                 AND pl.qty_short > 0 AND pl.updated_at >= current_date) AS "shortUnitsToday",
              (SELECT count(*)::int FROM wms.count_tasks WHERE organisation_id = $1 AND source = 'short_pick'
                 AND status IN ('open', 'in_progress') AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "openShortCounts",
              (SELECT count(*)::int FROM wms.outbound_orders WHERE organisation_id = $1 AND has_short
                 AND status = ANY($3) AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "ordersWithShort",
              (SELECT count(*)::int FROM wms.outbound_orders WHERE organisation_id = $1 AND flagged_at IS NOT NULL
                 AND status = ANY($3) AND ($2::uuid[] IS NULL OR location_id = ANY($2))) AS "flaggedOrders"`,
      [...p, OUTBOUND_STAGES],
    );
    // P8: packing work, weight evidence and dispatch (task.md §10 "outbound by stage").
    const inScope = `organisation_id = $1 AND ($2::uuid[] IS NULL OR location_id = ANY($2))`;
    const [packing] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND status = 'open') AS "openPackages",
              (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND status IN ('closed', 'manifested', 'dispatched')
                 AND closed_at >= current_date) AS "packedToday",
              (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND status = 'closed'
                 AND unpack_required_at IS NULL) AS "awaitingManifest",
              (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND status = 'closed'
                 AND unpack_required_at IS NOT NULL) AS "unpackRequired",
              (SELECT count(*)::int FROM wms.outbound_orders o WHERE o.organisation_id = $1 AND ($2::uuid[] IS NULL OR o.location_id = ANY($2))
                 AND o.status IN ('cancelled', 'returned_to_oms') AND o.put_back_at IS NULL
                 AND EXISTS (SELECT 1 FROM wms.picklist_lines x WHERE x.outbound_order_id = o.id AND x.qty_picked > 0)
                 AND (SELECT coalesce(sum(x.qty_picked), 0) FROM wms.picklist_lines x WHERE x.outbound_order_id = o.id)
                   > (SELECT coalesce(sum(pi.qty), 0) FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
                       WHERE pi.outbound_order_id = o.id AND p.status <> 'unpacked')) AS "putBackOrders",
              (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND weight_override_at >= current_date) AS "weightOverridesToday",
              (SELECT count(DISTINCT pi.sku_id)::int FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
                 JOIN wms.skus s ON s.id = pi.sku_id
                WHERE p.organisation_id = $1 AND ($2::uuid[] IS NULL OR p.location_id = ANY($2))
                  AND s.weight_flagged_at IS NOT NULL) AS "flaggedSkuWeights"`,
      p,
    );
    const [dispatch] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.manifests WHERE ${inScope} AND status = 'open') AS "openManifests",
              (SELECT count(*)::int FROM wms.manifests WHERE ${inScope} AND status = 'closed') AS "awaitingSignature",
              (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND status = 'dispatched'
                 AND dispatched_at >= current_date) AS "dispatchedPackagesToday",
              (SELECT count(*)::int FROM wms.outbound_orders WHERE ${inScope} AND status = 'dispatched'
                 AND dispatched_at >= current_date) AS "dispatchedOrdersToday",
              (SELECT count(*)::int FROM wms.packages WHERE ${inScope} AND status IN ('closed', 'manifested')
                 AND dispatch_exception_at IS NOT NULL) AS exceptions`,
      p,
    );
    // P9: returns, counts, transfers and kitting (task.md §10 "count variances pending, returns pending").
    const [returns] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.expected_returns WHERE ${inScope} AND status = 'expected') AS expected,
              (SELECT count(*)::int FROM wms.expected_returns WHERE ${inScope} AND status = 'expected'
                 AND expected_on < current_date) AS "expectedOverdue",
              (SELECT count(*)::int FROM wms.return_receipts WHERE ${inScope} AND status = 'received') AS "awaitingGrading",
              (SELECT count(*)::int FROM wms.return_receipts WHERE ${inScope} AND status = 'graded'
                 AND graded_at >= current_date) AS "gradedToday",
              (SELECT count(*)::int FROM wms.return_receipts WHERE ${inScope} AND exception
                 AND status IN ('open', 'received')) AS exceptions,
              (SELECT coalesce(sum(i.qty), 0)::float FROM wms.return_receipt_items i JOIN wms.return_receipts r ON r.id = i.receipt_id
                WHERE r.organisation_id = $1 AND ($2::uuid[] IS NULL OR r.location_id = ANY($2))
                  AND i.disposition = 'restock' AND r.graded_at >= current_date) AS "restockedUnitsToday"`,
      p,
    );
    const [counts] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.count_tasks WHERE ${inScope} AND status = 'open') AS "openTasks",
              (SELECT count(*)::int FROM wms.count_tasks WHERE ${inScope} AND status = 'in_progress') AS "inProgress",
              (SELECT count(*)::int FROM wms.count_tasks WHERE ${inScope} AND recount_of IS NOT NULL
                 AND status IN ('open', 'in_progress')) AS "recountsOpen",
              (SELECT count(*)::int FROM wms.count_lines cl JOIN wms.count_tasks c ON c.id = cl.task_id
                WHERE c.organisation_id = $1 AND ($2::uuid[] IS NULL OR c.location_id = ANY($2))
                  AND cl.status = 'pending_approval') AS "pendingVariances",
              (SELECT count(*)::int FROM wms.count_tasks WHERE ${inScope} AND recount_of IS NULL
                 AND status IN ('submitted', 'completed') AND submitted_at >= now() - interval '30 days') AS "binsCounted30d",
              (SELECT count(*)::int FROM wms.count_tasks WHERE ${inScope} AND recount_of IS NULL AND zero_variance
                 AND status IN ('submitted', 'completed') AND submitted_at >= now() - interval '30 days') AS "zero30d"`,
      p,
    );
    const transferScope = `organisation_id = $1`;
    const [transfers] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.transfers WHERE ${transferScope} AND status = 'draft'
                 AND ($2::uuid[] IS NULL OR from_location_id = ANY($2))) AS drafts,
              (SELECT count(*)::int FROM wms.transfers WHERE ${transferScope} AND status IN ('approved', 'picking')
                 AND ($2::uuid[] IS NULL OR from_location_id = ANY($2))) AS "awaitingDispatch",
              (SELECT count(*)::int FROM wms.transfers WHERE ${transferScope} AND status IN ('dispatched', 'in_transit')
                 AND ($2::uuid[] IS NULL OR from_location_id = ANY($2))) AS "inTransitOut",
              (SELECT count(*)::int FROM wms.transfers WHERE ${transferScope} AND status IN ('dispatched', 'in_transit')
                 AND ($2::uuid[] IS NULL OR to_location_id = ANY($2))) AS "inTransitIn",
              (SELECT count(*)::int FROM wms.transfers WHERE ${transferScope} AND status IN ('dispatched', 'in_transit')
                 AND dispatched_at + make_interval(days => expected_days + 3) < now()
                 AND ($2::uuid[] IS NULL OR from_location_id = ANY($2) OR to_location_id = ANY($2))) AS overdue,
              (SELECT count(*)::int FROM wms.transfers WHERE ${transferScope} AND status IN ('received', 'disputed')
                 AND ($2::uuid[] IS NULL OR from_location_id = ANY($2) OR to_location_id = ANY($2))) AS disputed`,
      p,
    );
    const [kitting] = await this.dataSource.query(
      `SELECT (SELECT count(*)::int FROM wms.kitting_orders WHERE ${inScope} AND status = 'draft') AS drafts,
              (SELECT count(*)::int FROM wms.kitting_orders WHERE ${inScope} AND status = 'completed'
                 AND executed_at >= current_date) AS "completedToday",
              (SELECT coalesce(sum(qty), 0)::float FROM wms.kitting_orders WHERE ${inScope} AND status = 'completed'
                 AND kind = 'build' AND executed_at >= current_date) AS "unitsBuiltToday"`,
      p,
    );
    const { zero30d, ...countBlock } = counts ?? {};
    return {
      returns: returns ?? null,
      counts: counts
        ? {
            ...countBlock,
            accuracyPct30d:
              counts.binsCounted30d > 0
                ? Math.round((zero30d / counts.binsCounted30d) * 1000) / 10
                : null,
          }
        : null,
      transfers: transfers ?? null,
      kitting: kitting ?? null,
      stock,
      bins,
      expiry,
      reservations,
      inventoryValuePaise: value.inventoryValuePaise,
      movements,
      negativeRisk: lowStock,
      operations,
      inbound: { ...inbound, putawayAgeing: ageing },
      outbound: {
        stages: outboundStages(stageRows),
        ...picking,
        packing: packing ?? null,
        dispatch: dispatch ?? null,
      },
    };
  }
}
