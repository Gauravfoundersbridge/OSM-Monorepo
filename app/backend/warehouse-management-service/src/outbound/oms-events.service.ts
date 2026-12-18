import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import {
  OmsOrderAllocatedPayload,
  OmsOrderReleasedPayload,
  OmsOrderUpdatedPayload,
  OmsShipmentLabelPayload,
  WMS_CONSUMED_OMS_SHIPMENT_EVENTS,
  WmsConsumedOmsOrderEvent,
} from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { assertLocationInScope, Ctx } from '../common/request-context';
import { ReservationsService } from '../inventory/reservations/reservations.service';
import { OmsEventDto, StubOrdersDto } from './outbound.dto';
import { loadWarehouse, OrderLineSnapshot } from './outbound-support';
import { ReadyService } from './ready.service';

export interface OmsEvent {
  id: string;
  type: WmsConsumedOmsOrderEvent | (typeof WMS_CONSUMED_OMS_SHIPMENT_EVENTS)[number];
  occurredAt?: string;
  data: Record<string, unknown>;
}

export interface OmsEventResult {
  eventId: string;
  type: string;
  result: 'applied' | 'duplicate' | 'ignored';
  detail?: string;
  orderId?: string;
}

/** Small deterministic generator (mulberry32) so stub runs can be repeated. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * OMS order events → the ready-to-pick projection (task.md §9 "Consumed by WMS", P7-INT-01).
 * `handle` is transport-agnostic and idempotent on the event id (consumers must be); the
 * stub generator plays OMS until order-management reserves through WMS: it reserves stock
 * per order line (owner `order_line`) and emits `oms.order.allocated` into `handle`.
 */
@Injectable()
export class OmsEventsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ready: ReadyService,
    private readonly reservations: ReservationsService,
    private readonly audit: AuditService,
  ) {}

  async handle(ctx: Ctx, event: OmsEvent): Promise<OmsEventResult> {
    return this.dataSource.transaction(async (m) => {
      const key = `oms-event:${event.id}`;
      const inserted = await m.query(
        `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'oms_event')
         ON CONFLICT (client_event_id) DO NOTHING RETURNING client_event_id`,
        [key, ctx.organisationId],
      );
      if (inserted.length === 0) {
        const [prior] = await m.query(
          `SELECT result FROM wms.idempotency_keys WHERE client_event_id = $1`,
          [key],
        );
        return {
          ...(prior?.result ?? {}),
          eventId: event.id,
          type: event.type,
          result: 'duplicate',
        };
      }
      let result: OmsEventResult;
      switch (event.type) {
        case 'oms.order.allocated':
          result = await this.allocated(m, ctx, event);
          break;
        case 'oms.order.deallocated':
        case 'oms.order.cancelled':
          result = await this.released(m, ctx, event);
          break;
        case 'oms.order.updated':
          result = await this.updated(m, ctx, event);
          break;
        case 'oms.shipment.label_generated':
          result = await this.labelGenerated(m, ctx, event);
          break;
        default:
          result = {
            eventId: event.id,
            type: event.type,
            result: 'ignored',
            detail: 'not consumed',
          };
      }
      await m.query(`UPDATE wms.idempotency_keys SET result = $2 WHERE client_event_id = $1`, [
        key,
        JSON.stringify(result),
      ]);
      return result;
    });
  }

  /** `oms.order.allocated`: (re)creates the order on the ready list with a line snapshot. */
  private async allocated(m: EntityManager, ctx: Ctx, event: OmsEvent): Promise<OmsEventResult> {
    const d = event.data as unknown as OmsOrderAllocatedPayload;
    if (!d.orderId || !d.locationId || !Array.isArray(d.lines) || d.lines.length === 0)
      throw new BadRequestException('oms.order.allocated needs orderId, locationId and lines');
    assertLocationInScope(ctx, d.locationId);
    const wh = await loadWarehouse(m, ctx.organisationId, d.locationId);
    if (wh.kind !== 'warehouse')
      return this.ignored(event, d.orderId, `${wh.code} is not a warehouse (no picking)`);

    const lines: OrderLineSnapshot[] = [];
    for (const l of d.lines) {
      if (!l.orderLineId || !(Number(l.qty) > 0))
        throw new BadRequestException('Every line needs orderLineId and qty > 0');
      const [sku] = await m.query(
        `SELECT id, code, is_bundle FROM wms.skus WHERE organisation_id = $1
            AND (($2::text IS NOT NULL AND id::text = $2) OR ($3::text IS NOT NULL AND code = $3))
          ORDER BY (id::text = $2) DESC NULLS LAST LIMIT 1`,
        [ctx.organisationId, l.skuId ?? null, l.sku ?? null],
      );
      if (!sku) throw new BadRequestException(`Unknown SKU ${l.sku ?? l.skuId} on ${d.orderId}`);
      if (sku.is_bundle) {
        // P8 bundle explosion: one component line per component, same order line id, so
        // pick lists carry components and packing can require every one of them.
        const components: { id: string; code: string; qty: number }[] = await m.query(
          `SELECT s.id, s.code, c.qty FROM wms.bundle_components c JOIN wms.skus s ON s.id = c.component_sku_id
            WHERE c.bundle_sku_id = $1 ORDER BY s.code`,
          [sku.id],
        );
        if (components.length === 0)
          throw new BadRequestException(`Bundle ${sku.code} on ${d.orderId} has no components`);
        for (const c of components)
          lines.push({
            orderLineId: l.orderLineId,
            skuId: c.id,
            skuCode: c.code,
            qty: Number(l.qty) * c.qty,
            omsSkuId: l.skuId ?? null,
            omsReservationId: null,
            bundle: { skuId: sku.id, skuCode: sku.code, qty: Number(l.qty), perUnit: c.qty },
          });
        continue;
      }
      lines.push({
        orderLineId: l.orderLineId,
        skuId: sku.id,
        skuCode: sku.code,
        qty: Number(l.qty),
        omsSkuId: l.skuId ?? null,
        omsReservationId: l.reservationId ?? null,
      });
    }

    const [existing] = await m.query(
      `SELECT id, status FROM wms.outbound_orders WHERE organisation_id = $1 AND order_id = $2 FOR UPDATE`,
      [ctx.organisationId, d.orderId],
    );
    if (existing && !['ready', 'returned_to_oms', 'cancelled'].includes(existing.status))
      return this.ignored(event, d.orderId, `order is already ${existing.status}`);

    const units = lines.reduce((s, l) => s + l.qty, 0);
    const priority = typeof d.priority === 'number' ? d.priority : d.priority ? 1 : 0;
    const [row] = await m.query(
      `INSERT INTO wms.outbound_orders (organisation_id, location_id, order_id, order_no, allocation_id, channel_id,
          courier_account_id, courier_mode, cutoff_at, priority, ship_by, min_shelf_life_days, status, lines,
          line_count, unit_count, allocated_at, source_event_id, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'ready', $13, $14, $15, $16, $17, $18, $18)
       ON CONFLICT ON CONSTRAINT uq_wms_outbound_orders_order DO UPDATE SET
         location_id = EXCLUDED.location_id, order_no = EXCLUDED.order_no, allocation_id = EXCLUDED.allocation_id,
         channel_id = EXCLUDED.channel_id, courier_account_id = EXCLUDED.courier_account_id,
         courier_mode = EXCLUDED.courier_mode, cutoff_at = EXCLUDED.cutoff_at, priority = EXCLUDED.priority,
         ship_by = EXCLUDED.ship_by, min_shelf_life_days = EXCLUDED.min_shelf_life_days, status = 'ready',
         wave_id = NULL, lines = EXCLUDED.lines, line_count = EXCLUDED.line_count, unit_count = EXCLUDED.unit_count,
         allocated_at = EXCLUDED.allocated_at, source_event_id = EXCLUDED.source_event_id, flagged_at = NULL,
         flag_reason = NULL, has_short = false, closed_at = NULL, closed_reason = NULL, closed_note = NULL,
         updated_by = EXCLUDED.updated_by, updated_at = now(), version = wms.outbound_orders.version + 1
       RETURNING id`,
      [
        ctx.organisationId,
        wh.id,
        d.orderId,
        d.orderNo ?? null,
        d.allocationId ?? null,
        d.channelId ?? d.channel ?? null,
        d.courier?.courierAccountId ?? null,
        d.courier?.mode ?? null,
        d.cutoffAt ?? null,
        priority,
        d.shipBy ?? null,
        d.minShelfLifeDays ?? null,
        JSON.stringify(lines),
        lines.length,
        units,
        event.occurredAt ?? new Date().toISOString(),
        event.id,
        ctx.actor.userId,
      ],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: wh.id,
      action: 'outbound.order_ready',
      subjectKind: 'outbound_order',
      subjectId: row.id,
      actorUserId: ctx.actor.userId,
      after: {
        orderId: d.orderId,
        eventId: event.id,
        lines: lines.length,
        units,
        reopened: !!existing,
      },
    });
    return { eventId: event.id, type: event.type, result: 'applied', orderId: d.orderId };
  }

  /** `oms.order.deallocated` / `oms.order.cancelled`: off the ready list, reservations released. */
  private async released(m: EntityManager, ctx: Ctx, event: OmsEvent): Promise<OmsEventResult> {
    const d = event.data as unknown as OmsOrderReleasedPayload;
    if (!d.orderId) throw new BadRequestException(`${event.type} needs orderId`);
    const [found] = await m.query(
      `SELECT id FROM wms.outbound_orders WHERE organisation_id = $1 AND order_id = $2`,
      [ctx.organisationId, d.orderId],
    );
    if (!found) return this.ignored(event, d.orderId, 'order is not on the outbound list');
    const order = await this.ready.lockOrder(m, ctx, d.orderId);
    const reason = event.type === 'oms.order.cancelled' ? 'cancelled' : 'deallocated';
    const r = await this.ready.closeFromOms(m, ctx, order, reason);
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: order.location_id,
      action: `outbound.oms_${reason}`,
      subjectKind: 'outbound_order',
      subjectId: order.id,
      actorUserId: ctx.actor.userId,
      reason: d.reason ?? null,
      before: { status: order.status },
      after: { outcome: r.outcome, releasedReservations: r.released.length, eventId: event.id },
    });
    return {
      eventId: event.id,
      type: event.type,
      result: 'applied',
      orderId: d.orderId,
      detail: r.outcome,
    };
  }

  /** `oms.order.updated`: refreshes a ready order; flags it (and its pick lists) once picking started. */
  private async updated(m: EntityManager, ctx: Ctx, event: OmsEvent): Promise<OmsEventResult> {
    const d = event.data as unknown as OmsOrderUpdatedPayload;
    if (!d.orderId) throw new BadRequestException('oms.order.updated needs orderId');
    const [order] = await m.query(
      `SELECT id, status, location_id FROM wms.outbound_orders WHERE organisation_id = $1 AND order_id = $2 FOR UPDATE`,
      [ctx.organisationId, d.orderId],
    );
    if (!order) return this.ignored(event, d.orderId, 'order is not on the outbound list');
    assertLocationInScope(ctx, order.location_id);
    if (['ready', 'waved'].includes(order.status)) {
      const priority =
        d.priority === undefined
          ? null
          : typeof d.priority === 'number'
            ? d.priority
            : d.priority
              ? 1
              : 0;
      await m.query(
        `UPDATE wms.outbound_orders SET priority = coalesce($2, priority),
                ship_by = CASE WHEN $3 THEN $4::timestamptz ELSE ship_by END,
                cutoff_at = CASE WHEN $5 THEN $6::timestamptz ELSE cutoff_at END,
                courier_account_id = coalesce($7, courier_account_id), updated_at = now(), version = version + 1
          WHERE id = $1`,
        [
          order.id,
          priority,
          d.shipBy !== undefined,
          d.shipBy ?? null,
          d.cutoffAt !== undefined,
          d.cutoffAt ?? null,
          d.courier?.courierAccountId ?? null,
        ],
      );
      return {
        eventId: event.id,
        type: event.type,
        result: 'applied',
        orderId: d.orderId,
        detail: 'refreshed',
      };
    }
    if (['returned_to_oms', 'cancelled', 'dispatched'].includes(order.status))
      return this.ignored(event, d.orderId, `order is ${order.status}`);
    const reason = `Updated in OMS during ${order.status}${d.changes?.length ? `: ${d.changes.join(', ')}` : ''}`;
    await m.query(
      `UPDATE wms.outbound_orders SET flagged_at = now(), flag_reason = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [order.id, reason],
    );
    await m.query(
      `UPDATE wms.picklists SET flagged_at = now(), flag_reason = $2, updated_at = now()
        WHERE id IN (SELECT picklist_id FROM wms.picklist_lines WHERE outbound_order_id = $1)
          AND status NOT IN ('completed', 'cancelled')`,
      [order.id, `${d.orderId}: ${reason}`],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: order.location_id,
      action: 'outbound.flagged',
      subjectKind: 'outbound_order',
      subjectId: order.id,
      actorUserId: ctx.actor.userId,
      reason,
    });
    return {
      eventId: event.id,
      type: event.type,
      result: 'applied',
      orderId: d.orderId,
      detail: 'flagged',
    };
  }

  /**
   * `oms.shipment.label_generated` (§9: label at pack, AWB for dispatch): the courier AWB for
   * one package of an order. A package that already printed with another AWB is flagged for a
   * reprint (its label goes stale); a sealed package keeps the AWB it was scanned with.
   */
  private async labelGenerated(
    m: EntityManager,
    ctx: Ctx,
    event: OmsEvent,
  ): Promise<OmsEventResult> {
    const d = event.data as unknown as OmsShipmentLabelPayload;
    if (!d.orderId || !d.awb || !(Number(d.packageNo) > 0))
      throw new BadRequestException(
        'oms.shipment.label_generated needs orderId, packageNo and awb',
      );
    const [pkg] = await m.query(
      `SELECT p.id, p.location_id, p.status, p.awb FROM wms.packages p
        WHERE p.organisation_id = $1 AND p.order_id = $2 AND p.package_no = $3 FOR UPDATE`,
      [ctx.organisationId, d.orderId, Number(d.packageNo)],
    );
    if (!pkg) return this.ignored(event, d.orderId, `no package ${d.packageNo} for this order yet`);
    assertLocationInScope(ctx, pkg.location_id);
    if (!['open', 'closed'].includes(pkg.status) || (pkg.status === 'closed' && pkg.awb))
      return this.ignored(event, d.orderId, `package is ${pkg.status} with AWB ${pkg.awb}`);
    await m.query(
      `UPDATE wms.packages SET awb = $2, shipment_id = $3, courier_account_id = coalesce($4, courier_account_id),
              label_stale = label_printed_at IS NOT NULL AND awb IS DISTINCT FROM $2, updated_at = now(),
              version = version + 1 WHERE id = $1`,
      [pkg.id, d.awb, d.shipmentId ?? null, d.courierAccountId ?? null],
    );
    return {
      eventId: event.id,
      type: event.type,
      result: 'applied',
      orderId: d.orderId,
      detail: d.awb,
    };
  }

  private ignored(event: OmsEvent, orderId: string, detail: string): OmsEventResult {
    return { eventId: event.id, type: event.type, result: 'ignored', orderId, detail };
  }

  // ---------------------------------------------------------------- stub (P7-INT-01)
  /** Accepts an OMS event as order-management would send it (until it is wired to Bull). */
  receive(ctx: Ctx, dto: OmsEventDto): Promise<OmsEventResult> {
    return this.handle(ctx, {
      id: dto.id ?? randomUUID(),
      type: dto.type,
      occurredAt: dto.occurredAt,
      data: dto.data,
    });
  }

  /**
   * Generates allocated orders from stock that can be promised at the warehouse: reserves
   * every line through `InventoryCommand.reserve` (no expiry: allocated orders are confirmed)
   * and emits `oms.order.allocated` for each order.
   */
  async stubOrders(ctx: Ctx, dto: StubOrdersDto) {
    assertLocationInScope(ctx, dto.locationId);
    const wh = await loadWarehouse(this.dataSource.manager, ctx.organisationId, dto.locationId);
    if (wh.kind !== 'warehouse') throw new BadRequestException(`${wh.code} is not a warehouse`);
    const rand = random(dto.seed ?? Date.now());
    const pickInt = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    const stock: { id: string; code: string; atp: number }[] = await this.dataSource.query(
      `SELECT s.id, s.code, greatest(ss.sellable_available_qty - ss.reserved_unpinned_qty, 0)::float AS atp
         FROM wms.stock_summary ss JOIN wms.skus s ON s.id = ss.sku_id
        WHERE ss.organisation_id = $1 AND ss.location_id = $2 AND s.status = 'active' AND NOT s.is_bundle
          AND ss.sellable_available_qty - ss.reserved_unpinned_qty >= 1 AND ($3::uuid[] IS NULL OR s.id = ANY($3))
        ORDER BY s.code`,
      [ctx.organisationId, wh.id, dto.skuIds?.length ? dto.skuIds : null],
    );
    if (stock.length === 0) throw new BadRequestException(`No stock to promise at ${wh.code}`);
    const couriers = dto.courierAccountIds?.length
      ? dto.courierAccountIds
      : ['DELHIVERY', 'BLUEDART'];
    const channels = dto.channelIds?.length ? dto.channelIds : ['web', 'amazon'];
    const prefix = dto.prefix ?? 'STUB';
    const run = dto.seed != null ? String(dto.seed) : Date.now().toString(36).toUpperCase();
    const now = Date.now();
    const orders: { orderId: string; lines: number; units: number; result: string }[] = [];
    const bundles = dto.bundleSkuIds?.length ? await this.bundleStock(wh.id, dto.bundleSkuIds) : [];
    let skipped = 0;
    for (let i = 1; i <= dto.count; i++) {
      const orderId = `${prefix}-${run}-${String(i).padStart(4, '0')}`;
      const wanted = rand() < 0.6 ? 1 : pickInt(2, Math.max(2, dto.maxLines ?? 3));
      const chosen = new Set<number>();
      const lines: OmsOrderAllocatedPayload['lines'] = [];
      for (let n = 0; n < wanted * 3 && lines.length < wanted; n++) {
        const idx = pickInt(0, stock.length - 1);
        if (chosen.has(idx) || stock[idx].atp < 1) continue;
        chosen.add(idx);
        const sku = stock[idx];
        const qty = Math.min(pickInt(1, dto.maxQty ?? 2), Math.floor(sku.atp));
        const orderLineId = `${orderId}-L${lines.length + 1}`;
        try {
          const [r] = await this.reservations.reserve(ctx, {
            locationId: wh.id,
            skuId: sku.id,
            qty,
            ownerKind: 'order_line',
            ownerId: orderLineId,
            expiresAt: null,
          });
          sku.atp -= qty;
          lines.push({
            orderLineId,
            sku: sku.code,
            skuId: sku.id,
            qty,
            reservationId: r?.id ?? null,
          });
        } catch {
          sku.atp = 0; // someone else took it; skip this SKU from now on
        }
      }
      if (bundles.length && i % (dto.bundleEvery ?? 5) === 0) {
        const b = bundles[pickInt(0, bundles.length - 1)];
        const orderLineId = `${orderId}-L${lines.length + 1}`;
        if (await this.reserveBundle(ctx, wh.id, b, orderLineId))
          lines.push({ orderLineId, sku: b.code, skuId: b.id, qty: 1, reservationId: null });
      }
      if (lines.length === 0) {
        skipped += 1;
        continue;
      }
      const cutoff = new Date(now + rand() * (dto.cutoffWithinHours ?? 8) * 3_600_000);
      const result = await this.handle(ctx, {
        id: randomUUID(),
        type: 'oms.order.allocated',
        occurredAt: new Date().toISOString(),
        data: {
          orderId,
          orderNo: orderId,
          locationId: wh.id,
          channelId: channels[pickInt(0, channels.length - 1)],
          courier: { courierAccountId: couriers[pickInt(0, couriers.length - 1)], mode: 'surface' },
          cutoffAt: cutoff.toISOString(),
          shipBy: new Date(cutoff.getTime() + 86_400_000).toISOString(),
          priority: rand() < 0.1,
          minShelfLifeDays: dto.minShelfLifeDays ?? null,
          lines,
        } satisfies OmsOrderAllocatedPayload as unknown as Record<string, unknown>,
      });
      orders.push({
        orderId,
        lines: lines.length,
        units: lines.reduce((s, l) => s + l.qty, 0),
        result: result.result,
      });
    }
    return { locationId: wh.id, created: orders.length, skipped, orders };
  }

  /** Bundle SKUs with their components (stub orders, P8). */
  private async bundleStock(locationId: string, bundleSkuIds: string[]) {
    const rows: { id: string; code: string; componentId: string; qty: number }[] =
      await this.dataSource.query(
        `SELECT s.id, s.code, c.component_sku_id AS "componentId", c.qty
           FROM wms.skus s JOIN wms.bundle_components c ON c.bundle_sku_id = s.id
          WHERE s.id = ANY($1) AND s.is_bundle ORDER BY s.code, c.component_sku_id`,
        [bundleSkuIds],
      );
    const map = new Map<
      string,
      { id: string; code: string; components: { skuId: string; qty: number }[] }
    >();
    for (const r of rows) {
      const b = map.get(r.id) ?? { id: r.id, code: r.code, components: [] };
      b.components.push({ skuId: r.componentId, qty: r.qty });
      map.set(r.id, b);
    }
    void locationId;
    return [...map.values()];
  }

  /** Reserves one bundle's components under the order line (OMS's job; stub only). */
  private async reserveBundle(
    ctx: Ctx,
    locationId: string,
    bundle: { components: { skuId: string; qty: number }[] },
    orderLineId: string,
  ): Promise<boolean> {
    const made: string[] = [];
    try {
      for (const c of bundle.components) {
        const [r] = await this.reservations.reserve(ctx, {
          locationId,
          skuId: c.skuId,
          qty: c.qty,
          ownerKind: 'order_line',
          ownerId: orderLineId,
          expiresAt: null,
        });
        if (r) made.push(r.id);
      }
      return true;
    } catch {
      for (const id of made) await this.reservations.release(ctx, id, 'stub bundle incomplete');
      return false;
    }
  }
}
