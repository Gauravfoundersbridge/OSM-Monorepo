import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsOrderReturnedToOmsPayload } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { requireReason } from '../inventory/operations/ops-support';
import { ReservationsService } from '../inventory/reservations/reservations.service';
import { OutboxService } from '../outbox/outbox.service';
import { ListReadyQuery, ReturnToOmsDto } from './outbound.dto';
import { OrderLineSnapshot } from './outbound-support';
import { PackingService } from './packing.service';
import { PickingService } from './picking.service';

export interface OutboundOrderRow {
  id: string;
  order_id: string;
  order_no: string | null;
  location_id: string;
  status: string;
  wave_id: string | null;
  wave_status: string | null;
  lines: OrderLineSnapshot[];
}

/**
 * Stock check per order, live (task.md P7-BE-01): `not_reserved` when a line's active WMS
 * reservations don't cover its quantity; `at_risk` when a line still waits on an unpinned
 * claim and its SKU's unpinned claims exceed sellable stock (negative risk); else `ok`.
 */
const STOCK_CHECK = `CASE WHEN o.status NOT IN ('ready', 'waved') THEN NULL ELSE (
  SELECT CASE
    WHEN bool_or(coalesce(r.open, 0) + 0.0005 < (l->>'qty')::numeric) THEN 'not_reserved'
    WHEN bool_or(coalesce(r.unpinned, 0) > 0 AND ss.reserved_unpinned_qty > ss.sellable_available_qty) THEN 'at_risk'
    ELSE 'ok' END
    FROM jsonb_array_elements(o.lines) l
    LEFT JOIN LATERAL (
      SELECT sum(x.qty - x.picked_qty) AS open, sum(x.qty - x.picked_qty) FILTER (WHERE x.bin_id IS NULL) AS unpinned
        FROM wms.reservations x
       WHERE x.organisation_id = o.organisation_id AND x.location_id = o.location_id AND x.owner_kind = 'order_line'
         AND x.owner_id = l->>'orderLineId' AND x.sku_id = (l->>'skuId')::uuid AND x.status = 'active') r ON true
    LEFT JOIN wms.stock_summary ss ON ss.location_id = o.location_id AND ss.sku_id = (l->>'skuId')::uuid) END`;

const ORDER_COLUMNS = `o.id, o.order_id AS "orderId", o.order_no AS "orderNo", o.status, o.location_id AS "locationId",
  loc.code AS "locationCode", o.channel_id AS "channelId", o.courier_account_id AS "courierAccountId",
  o.courier_mode AS "courierMode", o.cutoff_at AS "cutoffAt", o.priority, o.ship_by AS "shipBy",
  o.min_shelf_life_days AS "minShelfLifeDays", o.line_count AS "lineCount", o.unit_count::float AS "unitCount",
  o.lines, o.wave_id AS "waveId", w.wave_no AS "waveNo", o.allocated_at AS "allocatedAt", o.has_short AS "hasShort",
  o.flagged_at AS "flaggedAt", o.flag_reason AS "flagReason", o.closed_at AS "closedAt",
  o.closed_reason AS "closedReason", o.closed_note AS "closedNote", o.version,
  (o.cutoff_at IS NOT NULL AND o.cutoff_at < now()) AS "cutoffMissed",
  ${STOCK_CHECK} AS "stockCheck"`;

const ORDER_FROM = `FROM wms.outbound_orders o JOIN wms.locations loc ON loc.id = o.location_id
  LEFT JOIN wms.waves w ON w.id = o.wave_id`;

/**
 * Ready to pick (task.md §7.7, P7-BE-01): the projection of OMS orders allocated to this
 * warehouse, with a live stock check, and "return to OMS" (reason required; releases the
 * order's reservations and tells OMS through `wms.outbound.returned_to_oms`).
 */
@Injectable()
export class ReadyService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly reservations: ReservationsService,
    private readonly picking: PickingService,
    private readonly packing: PackingService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ctx: Ctx, query: ListReadyQuery) {
    const parsed = parseListQuery(
      query,
      ['cutoff_at', 'allocated_at', 'priority', 'order_id'] as const,
      'ASC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['o.organisation_id = $1', '($2::uuid[] IS NULL OR o.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    const status = query.status ?? 'ready';
    if (status !== 'all') add('o.status = ?', status);
    if (query.courier_account_id) add('o.courier_account_id = ?', query.courier_account_id);
    if (query.channel_id) add('o.channel_id = ?', query.channel_id);
    if (query.wave_id) add('o.wave_id = ?', query.wave_id);
    if (query.cutoff_within_hours != null)
      add(`o.cutoff_at <= now() + make_interval(hours => ?)`, query.cutoff_within_hours);
    if (query.line_mode === 'single') where.push('o.line_count = 1');
    if (query.line_mode === 'multi') where.push('o.line_count > 1');
    if (parsed.q) add('(o.order_id ILIKE ? OR o.order_no ILIKE ?)', `%${parsed.q}%`);
    const outer: string[] = [];
    if (query.stock) {
      params.push(query.stock);
      outer.push(`x."stockCheck" = $${params.length}`);
    }
    const order = {
      cutoff_at: 'x."cutoffAt"',
      allocated_at: 'x."allocatedAt"',
      priority: 'x.priority',
      order_id: 'x."orderId"',
    }[parsed.sort.field];
    const inner = `SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE ${where.join(' AND ')}`;
    const filtered = `FROM (${inner}) x ${outer.length ? `WHERE ${outer.join(' AND ')}` : ''}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${filtered}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT x.* ${filtered}
        ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, x.priority DESC, x."orderId"
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    const [summary] = await this.dataSource.query(
      `SELECT count(*)::int AS orders, coalesce(sum(x."unitCount"), 0)::float AS units,
              count(*) FILTER (WHERE x."stockCheck" = 'ok')::int AS ok,
              count(*) FILTER (WHERE x."stockCheck" = 'at_risk')::int AS "atRisk",
              count(*) FILTER (WHERE x."stockCheck" = 'not_reserved')::int AS "notReserved",
              count(*) FILTER (WHERE x."cutoffMissed")::int AS "cutoffMissed"
         ${filtered}`,
      params,
    );
    return { ...toListResponse(rows, total, parsed), summary };
  }

  /** One outbound order by its OMS order id (or the WMS row id), with its reservations. */
  async get(ctx: Ctx, orderId: string) {
    const [row] = await this.dataSource.query(
      `SELECT ${ORDER_COLUMNS} ${ORDER_FROM}
        WHERE o.organisation_id = $1 AND (o.order_id = $2 OR o.id::text = $2)`,
      [ctx.organisationId, orderId],
    );
    if (!row) throw new NotFoundException(`Order ${orderId} is not on the outbound list`);
    assertLocationInScope(ctx, row.locationId);
    const reservations = await this.dataSource.query(
      `SELECT r.id, r.owner_id AS "orderLineId", r.sku_id AS "skuId", s.code AS "skuCode", r.bin_id AS "binId",
              b.code AS "binCode", r.batch_id AS "batchId", bt.batch_no AS "batchNo", r.qty::float AS qty,
              r.picked_qty::float AS "pickedQty", r.status, r.expires_at AS "expiresAt"
         FROM wms.reservations r JOIN wms.skus s ON s.id = r.sku_id
         LEFT JOIN wms.bins b ON b.id = r.bin_id LEFT JOIN wms.batches bt ON bt.id = r.batch_id
        WHERE r.organisation_id = $1 AND r.owner_kind = 'order_line'
          AND r.owner_id = ANY(SELECT l->>'orderLineId' FROM jsonb_array_elements($2::jsonb) l)
        ORDER BY r.owner_id, r.created_at`,
      [ctx.organisationId, JSON.stringify(row.lines)],
    );
    const picklistLines = await this.dataSource.query(
      `SELECT pl.id, p.picklist_no AS "picklistNo", pl.picklist_id AS "picklistId", pl.order_line_id AS "orderLineId",
              s.code AS "skuCode", b.code AS "binCode", pl.qty_to_pick::float AS "qtyToPick",
              pl.qty_picked::float AS "qtyPicked", pl.qty_short::float AS "qtyShort", pl.status, pl.short_reason AS "shortReason"
         FROM wms.picklist_lines pl JOIN wms.picklists p ON p.id = pl.picklist_id
         JOIN wms.skus s ON s.id = pl.sku_id JOIN wms.bins b ON b.id = pl.bin_id
        WHERE pl.outbound_order_id = $1 ORDER BY p.picklist_no, pl.sequence`,
      [row.id],
    );
    return { ...row, reservations, picklistLines };
  }

  /**
   * Return to OMS (§7.7): a ready order (or one in a draft wave) goes back to OMS with a
   * reason; its reservations are released.
   */
  async returnToOms(ctx: Ctx, orderId: string, dto: ReturnToOmsDto) {
    return this.dataSource.transaction(async (m) => {
      const order = await this.lockOrder(m, ctx, orderId);
      const inDraft = order.status === 'waved' && order.wave_status === 'draft';
      if (order.status !== 'ready' && !inDraft)
        throw new WmsError(
          'ORDER_NOT_READY',
          `Order ${order.order_no ?? order.order_id} is ${order.status.replace(/_/g, ' ')}: only ready orders go back to OMS`,
        );
      await requireReason(m, ctx.organisationId, ['return_to_oms'], dto.reasonCode);
      const released = await this.releaseReservations(
        m,
        ctx,
        order,
        `return_to_oms:${dto.reasonCode}`,
      );
      await m.query(
        `UPDATE wms.outbound_orders SET status = 'returned_to_oms', wave_id = NULL, closed_at = now(), closed_reason = $2,
                closed_note = $3, updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [order.id, dto.reasonCode, dto.note ?? null, ctx.actor.userId],
      );
      if (order.wave_id) await this.refreshDraftWave(m, ctx, order.wave_id);
      const payload: WmsOrderReturnedToOmsPayload = {
        orderId: order.order_id,
        orderNo: order.order_no,
        locationId: order.location_id,
        reasonCode: dto.reasonCode,
        note: dto.note ?? null,
        releasedReservationIds: released,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.outbound.returned_to_oms',
        aggregateKind: 'order',
        aggregateId: order.order_id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: order.location_id,
        action: 'outbound.returned_to_oms',
        subjectKind: 'outbound_order',
        subjectId: order.id,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode,
        before: { status: order.status, waveId: order.wave_id },
        after: { note: dto.note ?? null, releasedReservations: released.length },
      });
      return {
        orderId: order.order_id,
        status: 'returned_to_oms',
        releasedReservationIds: released,
      };
    });
  }

  /**
   * OMS cancelled or deallocated the order (§9): off the ready list, reservations released.
   * After release the open pick lines are cancelled too; picked units stay in the tote and the
   * order is flagged for put-back. From packing on, open packages are dropped and closed ones
   * get an unpack task (P8); once a package is on a manifest the order is only flagged (RTO).
   */
  async closeFromOms(
    m: EntityManager,
    ctx: Ctx,
    order: OutboundOrderRow,
    reason: string,
  ): Promise<{ outcome: string; released: string[] }> {
    if (['returned_to_oms', 'cancelled', 'dispatched'].includes(order.status))
      return { outcome: `already ${order.status}`, released: [] };
    if (['packing', 'packed'].includes(order.status)) {
      const r = await this.packing.cancelAfterPacking(m, ctx, order, reason);
      const released =
        r.outcome === 'cancelled'
          ? await this.releaseReservations(m, ctx, order, `oms:${reason}`)
          : [];
      return { outcome: r.outcome, released };
    }
    let flag: string | null = null;
    if (order.wave_status && order.wave_status !== 'draft') {
      const r = await this.picking.cancelOrderLines(m, ctx, order.id, `oms ${reason}`);
      if (r.pickedUnits > 0)
        flag = `OMS ${reason} after picking: ${r.pickedUnits} unit(s) to put back`;
    }
    const released = await this.releaseReservations(m, ctx, order, `oms:${reason}`);
    const draft = order.wave_status === 'draft';
    await m.query(
      `UPDATE wms.outbound_orders SET status = 'cancelled', wave_id = CASE WHEN $4 THEN NULL ELSE wave_id END,
              closed_at = now(), closed_reason = $2, flagged_at = CASE WHEN $3::text IS NULL THEN flagged_at ELSE now() END,
              flag_reason = coalesce($3, flag_reason), updated_at = now(), version = version + 1
        WHERE id = $1`,
      [order.id, `oms_${reason}`, flag, draft],
    );
    if (draft && order.wave_id) await this.refreshDraftWave(m, ctx, order.wave_id);
    return { outcome: 'cancelled', released };
  }

  async lockOrder(m: EntityManager, ctx: Ctx, orderId: string): Promise<OutboundOrderRow> {
    const [order] = await m.query(
      `SELECT o.id, o.order_id, o.order_no, o.location_id, o.status, o.wave_id, w.status AS wave_status, o.lines
         FROM wms.outbound_orders o LEFT JOIN wms.waves w ON w.id = o.wave_id
        WHERE o.organisation_id = $1 AND (o.order_id = $2 OR o.id::text = $2) FOR UPDATE OF o`,
      [ctx.organisationId, orderId],
    );
    if (!order) throw new NotFoundException(`Order ${orderId} is not on the outbound list`);
    assertLocationInScope(ctx, order.location_id);
    return order;
  }

  /** Releases every active reservation of the order's lines; returns their ids. */
  private async releaseReservations(
    m: EntityManager,
    ctx: Ctx,
    order: OutboundOrderRow,
    reason: string,
  ): Promise<string[]> {
    const rows: { id: string }[] = await m.query(
      `SELECT id FROM wms.reservations WHERE organisation_id = $1 AND location_id = $2 AND owner_kind = 'order_line'
          AND owner_id = ANY($3) AND status = 'active' ORDER BY id`,
      [ctx.organisationId, order.location_id, order.lines.map((l) => l.orderLineId)],
    );
    for (const r of rows) await this.reservations.release(ctx, r.id, reason, 'released', m);
    return rows.map((r) => r.id);
  }

  /** Recounts a draft wave after an order left it; an empty draft wave is cancelled. */
  private async refreshDraftWave(m: EntityManager, ctx: Ctx, waveId: string) {
    const [t] = await m.query(
      `SELECT count(*)::int AS orders, coalesce(sum(line_count), 0)::int AS lines, coalesce(sum(unit_count), 0) AS units
         FROM wms.outbound_orders WHERE wave_id = $1 AND status = 'waved'`,
      [waveId],
    );
    await m.query(
      `UPDATE wms.waves SET order_count = $2, line_count = $3, unit_count = $4,
              status = CASE WHEN $2 = 0 THEN 'cancelled' ELSE status END,
              cancelled_reason = CASE WHEN $2 = 0 THEN 'every order left the wave' ELSE cancelled_reason END,
              updated_by = $5, updated_at = now(), version = version + 1
        WHERE id = $1 AND status = 'draft'`,
      [waveId, t.orders, t.lines, t.units, ctx.actor.userId],
    );
  }
}
