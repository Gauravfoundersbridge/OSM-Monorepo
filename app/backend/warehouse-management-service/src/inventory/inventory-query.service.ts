import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { BatchListQuery, InventoryListQuery, LedgerQuery, PositionsQuery } from './inventory.dto';

/** Expiry buckets used on the batches screen and dashboard (task.md §7.3). */
export const EXPIRY_BUCKET_SQL = `(CASE
  WHEN bt.expires_on IS NULL THEN 'no_expiry'
  WHEN bt.expires_on < current_date THEN 'expired'
  WHEN bt.expires_on < current_date + 30 THEN 'lt30'
  WHEN bt.expires_on < current_date + 90 THEN '30to90'
  ELSE 'gt90' END)`;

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
              ss.last_movement_at AS "lastMovementAt",
              (SELECT coalesce(sum(c.qty_remaining * c.unit_cost_paise), 0)::bigint::text FROM wms.cost_layers c
                WHERE c.location_id = ss.location_id AND c.sku_id = ss.sku_id) AS "valuePaise"
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, s.code, l.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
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
    if (parsed.q) add('(s.code ILIKE ? OR b.code ILIKE ?)', `%${parsed.q}%`);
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
              i.state, i.qty::float AS qty, i.last_movement_at AS "lastMovementAt"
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
              bt.unit_cost_paise AS "unitCostPaise", oh.qty AS "onHand", oh.bins AS "binCount"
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
    return {
      stock,
      bins,
      expiry,
      reservations,
      inventoryValuePaise: value.inventoryValuePaise,
      movements,
      negativeRisk: lowStock,
    };
  }
}
