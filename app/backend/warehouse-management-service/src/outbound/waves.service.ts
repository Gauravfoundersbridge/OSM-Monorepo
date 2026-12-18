import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsPicklistCreatedPayload, WmsWaveCriteria } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { LedgerService } from '../inventory/ledger/ledger.service';
import { userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import { CancelWaveDto, ListWavesQuery, WaveRequestDto } from './outbound.dto';
import {
  asCandidates,
  loadBinFacts,
  loadPickCandidates,
  loadSkuFacts,
  loadStrategies,
  loadWarehouse,
  nextOutboundNo,
  OrderLineSnapshot,
  WarehouseRow,
} from './outbound-support';
import {
  allocateWave,
  allocationMethod,
  BinFacts,
  compareReady,
  OrderToAllocate,
  PlanLine,
  PlannedPicklist,
  planPicklists,
  ReadyOrder,
  selectWaveOrders,
  waveKind,
} from './wave-planner';

const EPS = 1e-9;

export interface ReadyRow extends ReadyOrder {
  orderNo: string | null;
  unitCount: number;
  lines: OrderLineSnapshot[];
  minShelfLifeDays: number | null;
}

export interface Exclusion {
  orderId: string;
  orderNo: string | null;
  reason: 'not_reserved' | 'stock_short';
  skuId: string | null;
  skuCode: string | null;
  shortQty: number | null;
}

export interface WavePlan {
  orders: ReadyRow[];
  included: ReadyRow[];
  excluded: Exclusion[];
  picklists: PlannedPicklist[];
  bins: Map<string, BinFacts & { zoneId: string }>;
  skuCodes: Map<string, string>;
}

/**
 * Waves (task.md §7.7, P7-BE-02): wave rules + ad-hoc criteria select ready orders (cut-off
 * window, courier, channel, priority, single / multi-line, caps); preview simulates FEFO /
 * FIFO allocation and the pick lists without writing; create makes a draft wave; release
 * allocates for real: unpinned reservations are pinned to bin + batch (ledger `reserve`,
 * available → reserved) and single, batch and cluster pick lists are written in bin-path order.
 */
@Injectable()
export class WavesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // ---------------------------------------------------------------- preview / create
  async preview(ctx: Ctx, dto: WaveRequestDto) {
    assertLocationInScope(ctx, dto.locationId);
    const m = this.dataSource.manager;
    const wh = await this.warehouse(m, ctx, dto.locationId);
    const { criteria, ruleId } = await this.criteria(m, ctx, dto);
    const ready = await this.readyOrders(m, ctx, wh.id, { orderIds: dto.orderIds });
    const selection = selectWaveOrders(ready, criteria, new Date());
    const plan = await this.plan(m, ctx, wh, selection.selected, criteria);
    return {
      locationId: wh.id,
      ruleId,
      criteria,
      readyOrders: ready.length,
      matched: selection.matched,
      cappedOut: selection.cappedOut,
      kind: plan.picklists.length ? waveKind(plan.picklists) : null,
      totals: totals(plan),
      excluded: plan.excluded,
      picklists: plan.picklists.map((p) => this.picklistView(p, plan)),
    };
  }

  async create(ctx: Ctx, dto: WaveRequestDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const wh = await this.warehouse(m, ctx, dto.locationId);
      const { criteria, ruleId } = await this.criteria(m, ctx, dto);
      const ready = await this.readyOrders(m, ctx, wh.id, { orderIds: dto.orderIds, lock: true });
      const selection = selectWaveOrders(ready, criteria, new Date());
      if (selection.selected.length === 0)
        throw new BadRequestException('No ready orders match these wave criteria');
      const plan = await this.plan(m, ctx, wh, selection.selected, criteria);
      if (plan.included.length === 0)
        throw new WmsError(
          'INSUFFICIENT_AVAILABLE',
          `None of the ${selection.selected.length} matching orders can be picked from stock now`,
        );
      const waveNo = await nextOutboundNo(m, 'wave_no_seq', 'WV', wh.code);
      const t = totals(plan);
      const [wave] = await m.query(
        `INSERT INTO wms.waves (organisation_id, wave_no, location_id, kind, rule_id, criteria, order_count, line_count,
            unit_count, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING id`,
        [
          ctx.organisationId,
          waveNo,
          wh.id,
          waveKind(plan.picklists),
          ruleId,
          JSON.stringify(criteria),
          t.orders,
          t.lines,
          t.units,
          ctx.actor.userId,
        ],
      );
      await m.query(
        `UPDATE wms.outbound_orders SET status = 'waved', wave_id = $2, updated_by = $3, updated_at = now(), version = version + 1
          WHERE id = ANY($1)`,
        [plan.included.map((o) => o.id), wave.id, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: wh.id,
        action: 'wave.created',
        subjectKind: 'wave',
        subjectId: wave.id,
        actorUserId: ctx.actor.userId,
        after: { waveNo, ruleId, criteria, ...t, excluded: plan.excluded.length },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.wave.created',
        aggregateKind: 'wave',
        aggregateId: wave.id,
        payload: {
          waveId: wave.id,
          waveNo,
          locationId: wh.id,
          orderIds: plan.included.map((o) => o.orderId),
        },
      });
      return { id: wave.id as string, waveNo, status: 'draft', ...t, excluded: plan.excluded };
    });
  }

  // ---------------------------------------------------------------- release
  async release(ctx: Ctx, id: string) {
    return this.dataSource.transaction(async (m) => {
      const wave = await this.lockWave(m, ctx, id);
      if (wave.status !== 'draft')
        throw new WmsError('INVALID_STATUS', `Wave ${wave.wave_no} is ${wave.status}`);
      const wh = await this.warehouse(m, ctx, wave.location_id);
      const orders = (await this.readyOrders(m, ctx, wh.id, { waveId: id, lock: true })).sort(
        compareReady,
      );
      if (orders.length === 0) throw new BadRequestException(`Wave ${wave.wave_no} has no orders`);

      // Serialise against other releases / reservations of the same SKUs (no double allocation).
      const skuIds = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.skuId)))].sort();
      await m.query(
        `INSERT INTO wms.stock_summary (organisation_id, location_id, sku_id)
         SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`,
        [ctx.organisationId, wh.id, skuIds],
      );
      await m.query(
        `SELECT 1 FROM wms.stock_summary WHERE location_id = $1 AND sku_id = ANY($2) ORDER BY sku_id FOR UPDATE`,
        [wh.id, skuIds],
      );

      const plan = await this.plan(m, ctx, wh, orders, wave.criteria as WmsWaveCriteria);
      if (plan.included.length === 0)
        throw new WmsError(
          'INSUFFICIENT_AVAILABLE',
          `Nothing in wave ${wave.wave_no} can be allocated from pickable stock now`,
        );
      if (plan.excluded.length)
        await m.query(
          `UPDATE wms.outbound_orders SET status = 'ready', wave_id = NULL, updated_at = now(), version = version + 1
            WHERE wave_id = $1 AND order_id = ANY($2)`,
          [id, plan.excluded.map((e) => e.orderId)],
        );

      const byKey = new Map(plan.included.map((o) => [o.id, o]));
      const created: { id: string; picklistNo: string; kind: string }[] = [];
      for (const list of plan.picklists) {
        const picklistNo = await nextOutboundNo(m, 'picklist_no_seq', 'PL', wh.code);
        const [row] = await m.query(
          `INSERT INTO wms.picklists (organisation_id, picklist_no, location_id, wave_id, kind, order_count, line_count,
              unit_count, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
          [
            ctx.organisationId,
            picklistNo,
            wh.id,
            id,
            list.kind,
            list.orderKeys.length,
            list.lines.length,
            list.units,
            ctx.actor.userId,
          ],
        );

        // Pin each unpinned reservation to its allocated bin + batch (one row per part).
        const reservationOf = new Map<number, string | null>();
        const used = new Set<string>();
        for (const [i, line] of list.lines.entries()) {
          if (line.pinnedReservationId) {
            reservationOf.set(i, line.pinnedReservationId);
            continue;
          }
          if (!line.reservationId) {
            reservationOf.set(i, null);
            continue;
          }
          if (!used.has(line.reservationId)) {
            used.add(line.reservationId);
            await m.query(
              `UPDATE wms.reservations SET bin_id = $2, batch_id = $3, qty = $4, expires_at = NULL,
                      updated_by = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
              [line.reservationId, line.binId, line.batchId, line.qty, ctx.actor.userId],
            );
            reservationOf.set(i, line.reservationId);
          } else {
            const [r] = await m.query(
              `INSERT INTO wms.reservations (organisation_id, location_id, sku_id, batch_id, bin_id, qty, owner_kind, owner_id,
                  status, expires_at, created_by, updated_by)
               SELECT organisation_id, location_id, sku_id, $2, $3, $4, owner_kind, owner_id, 'active', NULL, $5, $5
                 FROM wms.reservations WHERE id = $1 RETURNING id`,
              [line.reservationId, line.batchId, line.binId, line.qty, ctx.actor.userId],
            );
            reservationOf.set(i, r.id);
          }
        }
        const pinnedIds = list.lines
          .map((l) => l.pinnedReservationId)
          .filter((x): x is string => !!x);
        if (pinnedIds.length)
          await m.query(
            `UPDATE wms.reservations SET expires_at = NULL, updated_at = now() WHERE id = ANY($1)`,
            [pinnedIds],
          );

        const toPin = list.lines.filter((l) => !l.pinnedReservationId);
        if (toPin.length)
          await this.ledger.post(
            {
              organisationId: ctx.organisationId,
              locationId: wh.id,
              reasonCode: 'reserve',
              documentKind: 'picklist',
              documentId: picklistNo,
              actorUserId: ctx.actor.userId,
              lines: toPin.map((l) => ({
                skuId: l.skuId,
                batchId: l.batchId,
                fromBinId: l.binId,
                toBinId: l.binId,
                fromState: 'available' as const,
                toState: 'reserved' as const,
                qty: l.qty,
                documentLineId: l.orderLineId,
              })),
            },
            m,
          );

        await m.query(
          `INSERT INTO wms.picklist_lines (organisation_id, picklist_id, sequence, outbound_order_id, order_id, order_line_id,
              sku_id, bin_id, batch_id, reservation_id, qty_to_pick, tote_slot)
           SELECT $1, $2, x.sequence, x.outbound_order_id, x.order_id, x.order_line_id, x.sku_id, x.bin_id, x.batch_id,
                  x.reservation_id, x.qty, x.tote_slot
             FROM jsonb_to_recordset($3::jsonb) AS x(sequence int, outbound_order_id uuid, order_id text, order_line_id text,
                  sku_id uuid, bin_id uuid, batch_id uuid, reservation_id uuid, qty numeric, tote_slot int)`,
          [
            ctx.organisationId,
            row.id,
            JSON.stringify(
              list.lines.map((l, i) => ({
                sequence: l.sequence,
                outbound_order_id: l.orderKey,
                order_id: byKey.get(l.orderKey)!.orderId,
                order_line_id: l.orderLineId,
                sku_id: l.skuId,
                bin_id: l.binId,
                batch_id: l.batchId,
                reservation_id: reservationOf.get(i) ?? null,
                qty: l.qty,
                tote_slot: l.toteSlot,
              })),
            ),
          ],
        );
        const payload: WmsPicklistCreatedPayload = {
          picklistId: row.id,
          picklistNo,
          waveId: id,
          waveNo: wave.wave_no,
          locationId: wh.id,
          kind: list.kind,
          orderIds: list.orderKeys.map((k) => byKey.get(k)!.orderId),
          lines: list.lines.length,
          units: list.units,
        };
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.picklist.created',
          aggregateKind: 'picklist',
          aggregateId: row.id,
          payload: payload as unknown as Record<string, unknown>,
        });
        created.push({ id: row.id, picklistNo, kind: list.kind });
      }
      // Pinning moved claims from unpinned to pinned: refresh every SKU's summary.
      for (const skuId of skuIds)
        await m.query(`SELECT wms.refresh_stock_summary($1, $2, $3)`, [
          ctx.organisationId,
          wh.id,
          skuId,
        ]);

      const t = totals(plan);
      const kind = waveKind(plan.picklists);
      await m.query(
        `UPDATE wms.waves SET status = 'released', kind = $2, order_count = $3, line_count = $4, unit_count = $5,
                picklist_count = $6, released_at = now(), released_by = $7, updated_by = $7, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, kind, t.orders, t.lines, t.units, created.length, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: wh.id,
        action: 'wave.released',
        subjectKind: 'wave',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { kind, ...t, picklists: created.length, excluded: plan.excluded },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.wave.released',
        aggregateKind: 'wave',
        aggregateId: id,
        payload: {
          waveId: id,
          waveNo: wave.wave_no,
          locationId: wh.id,
          kind,
          picklistIds: created.map((c) => c.id),
          orderIds: plan.included.map((o) => o.orderId),
          excludedOrderIds: plan.excluded.map((e) => e.orderId),
        },
      });
      return {
        id,
        waveNo: wave.wave_no,
        status: 'released',
        kind,
        ...t,
        picklists: created,
        excluded: plan.excluded,
      };
    });
  }

  /** Cancels a draft wave; its orders go back to the ready list. */
  async cancel(ctx: Ctx, id: string, dto: CancelWaveDto) {
    return this.dataSource.transaction(async (m) => {
      const wave = await this.lockWave(m, ctx, id);
      if (wave.status !== 'draft')
        throw new WmsError(
          'INVALID_STATUS',
          `Only a draft wave can be cancelled; ${wave.wave_no} is ${wave.status}`,
        );
      await m.query(
        `UPDATE wms.outbound_orders SET status = 'ready', wave_id = NULL, updated_by = $2, updated_at = now(), version = version + 1
          WHERE wave_id = $1 AND status = 'waved'`,
        [id, ctx.actor.userId],
      );
      await m.query(
        `UPDATE wms.waves SET status = 'cancelled', cancelled_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, dto.reason, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: wave.location_id,
        action: 'wave.cancelled',
        subjectKind: 'wave',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.reason,
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.wave.cancelled',
        aggregateKind: 'wave',
        aggregateId: id,
        payload: {
          waveId: id,
          waveNo: wave.wave_no,
          locationId: wave.location_id,
          reason: dto.reason,
        },
      });
      return { id, status: 'cancelled' };
    });
  }

  // ---------------------------------------------------------------- reads
  async list(ctx: Ctx, query: ListWavesQuery) {
    const parsed = parseListQuery(query, ['created_at', 'wave_no', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['w.organisation_id = $1', '($2::uuid[] IS NULL OR w.location_id = ANY($2))'];
    if (query.status) {
      params.push(query.status);
      where.push(`w.status = $${params.length}`);
    }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`w.wave_no ILIKE $${params.length}`);
    }
    const from = `FROM wms.waves w JOIN wms.locations l ON l.id = w.location_id
      LEFT JOIN wms.wave_rules r ON r.id = w.rule_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { created_at: 'w.created_at', wave_no: 'w.wave_no', status: 'w.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT ${WAVE_COLUMNS} ${from}
        ORDER BY ${order} ${parsed.sort.direction}, w.wave_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string) {
    const [wave] = await this.dataSource.query(
      `SELECT ${WAVE_COLUMNS} FROM wms.waves w JOIN wms.locations l ON l.id = w.location_id
         LEFT JOIN wms.wave_rules r ON r.id = w.rule_id WHERE w.id = $1 AND w.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!wave) throw new NotFoundException(`Wave ${id} not found`);
    assertLocationInScope(ctx, wave.locationId);
    const orders = await this.dataSource.query(
      `SELECT o.id, o.order_id AS "orderId", o.order_no AS "orderNo", o.status, o.cutoff_at AS "cutoffAt",
              o.courier_account_id AS "courierAccountId", o.channel_id AS "channelId", o.priority,
              o.line_count AS "lineCount", o.unit_count::float AS "unitCount", o.has_short AS "hasShort",
              o.flag_reason AS "flagReason"
         FROM wms.outbound_orders o WHERE o.wave_id = $1 ORDER BY o.cutoff_at NULLS LAST, o.order_id`,
      [id],
    );
    const picklists = await this.dataSource.query(
      `SELECT p.id, p.picklist_no AS "picklistNo", p.kind, p.status, p.order_count AS "orderCount",
              p.line_count AS "lineCount", p.unit_count::float AS "unitCount", p.assigned_to AS "assignedTo",
              ${userName('p.assigned_to')} AS "assignedToName",
              (SELECT coalesce(sum(x.qty_picked), 0) FROM wms.picklist_lines x WHERE x.picklist_id = p.id)::float AS "unitsPicked",
              (SELECT coalesce(sum(x.qty_short), 0) FROM wms.picklist_lines x WHERE x.picklist_id = p.id)::float AS "unitsShort"
         FROM wms.picklists p WHERE p.wave_id = $1 ORDER BY p.picklist_no`,
      [id],
    );
    return { ...wave, orders, picklists };
  }

  // ---------------------------------------------------------------- internals
  private async warehouse(m: EntityManager, ctx: Ctx, locationId: string): Promise<WarehouseRow> {
    const wh = await loadWarehouse(m, ctx.organisationId, locationId);
    if (wh.kind !== 'warehouse')
      throw new BadRequestException(`${wh.code} is not a warehouse: waves need bins`);
    return wh;
  }

  private async lockWave(m: EntityManager, ctx: Ctx, id: string) {
    const [wave] = await m.query(
      `SELECT id, wave_no, location_id, status, criteria FROM wms.waves WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!wave) throw new NotFoundException(`Wave ${id} not found`);
    assertLocationInScope(ctx, wave.location_id);
    return wave as {
      id: string;
      wave_no: string;
      location_id: string;
      status: string;
      criteria: unknown;
    };
  }

  /** Rule conditions + outcome, overridden by the request's criteria. */
  private async criteria(m: EntityManager, ctx: Ctx, dto: WaveRequestDto) {
    let base: WmsWaveCriteria = {};
    if (dto.ruleId) {
      const [rule] = await m.query(
        `SELECT conditions, outcome FROM wms.wave_rules WHERE id = $1 AND organisation_id = $2 AND location_id = $3`,
        [dto.ruleId, ctx.organisationId, dto.locationId],
      );
      if (!rule) throw new NotFoundException('Wave rule not found at this warehouse');
      base = { ...rule.conditions, ...rule.outcome };
    }
    const overrides = Object.fromEntries(
      Object.entries(dto.criteria ?? {}).filter(([, v]) => v !== undefined),
    );
    return { criteria: { ...base, ...overrides } as WmsWaveCriteria, ruleId: dto.ruleId ?? null };
  }

  private async readyOrders(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    opts: { orderIds?: string[]; waveId?: string; lock?: boolean },
  ): Promise<ReadyRow[]> {
    const params: unknown[] = [ctx.organisationId, locationId];
    const where = ['o.organisation_id = $1', 'o.location_id = $2'];
    if (opts.waveId) {
      params.push(opts.waveId);
      where.push(`o.wave_id = $${params.length} AND o.status = 'waved'`);
    } else where.push(`o.status = 'ready'`);
    if (opts.orderIds?.length) {
      params.push(opts.orderIds);
      where.push(`o.order_id = ANY($${params.length})`);
    }
    const rows = await m.query(
      `SELECT o.id, o.order_id AS "orderId", o.order_no AS "orderNo", o.cutoff_at AS "cutoffAt", o.priority,
              o.ship_by AS "shipBy", o.allocated_at AS "allocatedAt", o.courier_account_id AS "courierAccountId",
              o.channel_id AS "channelId", o.line_count AS "lineCount", o.unit_count::float AS "unitCount",
              o.lines, o.min_shelf_life_days AS "minShelfLifeDays"
         FROM wms.outbound_orders o WHERE ${where.join(' AND ')}
        ORDER BY o.id ${opts.lock ? 'FOR UPDATE' : ''}`,
      params,
    );
    return rows.map((r: ReadyRow) => ({
      ...r,
      cutoffAt: r.cutoffAt ? new Date(r.cutoffAt) : null,
      shipBy: r.shipBy ? new Date(r.shipBy) : null,
      allocatedAt: new Date(r.allocatedAt),
    }));
  }

  /**
   * Allocation simulation for a set of orders (in wave order): reservations per line, pick
   * strategies, pickable candidates, FEFO / FIFO allocation, pick-list grouping and path.
   */
  private async plan(
    m: EntityManager,
    ctx: Ctx,
    wh: WarehouseRow,
    orders: ReadyRow[],
    criteria: WmsWaveCriteria,
  ): Promise<WavePlan> {
    const lineIds = orders.flatMap((o) => o.lines.map((l) => l.orderLineId));
    const reservations: {
      id: string;
      ownerId: string;
      skuId: string;
      binId: string | null;
      batchId: string | null;
      open: number;
    }[] = lineIds.length
      ? await m.query(
          `SELECT id, owner_id AS "ownerId", sku_id AS "skuId", bin_id AS "binId", batch_id AS "batchId",
                  (qty - picked_qty)::float AS open
             FROM wms.reservations
            WHERE organisation_id = $1 AND location_id = $2 AND owner_kind = 'order_line' AND owner_id = ANY($3)
              AND status = 'active'
            ORDER BY created_at, id`,
          [ctx.organisationId, wh.id, lineIds],
        )
      : [];
    const byOwner = new Map<string, typeof reservations>();
    for (const r of reservations)
      byOwner.set(`${r.ownerId}|${r.skuId}`, [
        ...(byOwner.get(`${r.ownerId}|${r.skuId}`) ?? []),
        r,
      ]);

    const skuIds = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.skuId)))];
    const skuFacts = await loadSkuFacts(m, skuIds);
    const strategies = await loadStrategies(m, ctx.organisationId, wh.id);
    const skuCodes = new Map([...skuFacts.values()].map((s) => [s.id, s.code]));
    const skuOptions = new Map(
      [...skuFacts.values()].map((s) => [
        s.id,
        { method: allocationMethod(s, strategies), minShelfLifeDays: s.minShelfLifeDays },
      ]),
    );

    const excluded: Exclusion[] = [];
    const toAllocate: OrderToAllocate[] = [];
    for (const o of orders) {
      const lines: OrderToAllocate['lines'] = [];
      let missing: OrderLineSnapshot | null = null;
      for (const l of o.lines) {
        const rs = byOwner.get(`${l.orderLineId}|${l.skuId}`) ?? [];
        const total = rs.reduce((s, r) => s + r.open, 0);
        const unpinned = rs.find((r) => !r.binId);
        if (Math.abs(total - l.qty) > EPS) {
          missing = l;
          break;
        }
        lines.push({
          orderLineId: l.orderLineId,
          skuId: l.skuId,
          qty: l.qty,
          reservationId: unpinned?.id ?? null,
          pinned: rs
            .filter((r) => r.binId)
            .map((r) => ({
              binId: r.binId!,
              batchId: r.batchId,
              qty: r.open,
              reservationId: r.id,
            })),
        });
      }
      if (missing)
        excluded.push({
          orderId: o.orderId,
          orderNo: o.orderNo,
          reason: 'not_reserved',
          skuId: missing.skuId,
          skuCode: missing.skuCode,
          shortQty: null,
        });
      else toAllocate.push({ key: o.id, minShelfLifeDays: o.minShelfLifeDays, lines });
    }

    const candidates = await loadPickCandidates(m, wh.id, skuIds);
    const allocation = allocateWave(toAllocate, asCandidates(candidates), skuOptions, new Date());
    const byId = new Map(orders.map((o) => [o.id, o]));
    for (const e of allocation.excluded) {
      const o = byId.get(e.key)!;
      excluded.push({
        orderId: o.orderId,
        orderNo: o.orderNo,
        reason: 'stock_short',
        skuId: e.skuId,
        skuCode: skuCodes.get(e.skuId) ?? null,
        shortQty: e.shortQty,
      });
    }
    const planLines: PlanLine[] = allocation.allocated.flatMap((o) =>
      o.lines.flatMap((l) =>
        l.parts.map((p) => ({
          orderKey: o.key,
          orderLineId: l.orderLineId,
          skuId: l.skuId,
          binId: p.binId,
          batchId: p.batchId,
          qty: p.qty,
          reservationId: p.pinnedReservationId ? null : l.reservationId,
          pinnedReservationId: p.pinnedReservationId,
        })),
      ),
    );
    const bins = await loadBinFacts(
      m,
      planLines.map((l) => l.binId),
    );
    const included = allocation.allocated.map((a) => byId.get(a.key)!);
    const picklists = planPicklists(
      included.map((o) => o.id),
      planLines,
      bins,
      criteria,
    );
    return { orders, included, excluded, picklists, bins, skuCodes };
  }

  private picklistView(p: PlannedPicklist, plan: WavePlan) {
    const byId = new Map(plan.included.map((o) => [o.id, o]));
    return {
      kind: p.kind,
      orderIds: p.orderKeys.map((k) => byId.get(k)!.orderId),
      lineCount: p.lines.length,
      units: p.units,
      bins: p.bins,
      lines: p.lines.map((l) => ({
        sequence: l.sequence,
        orderId: byId.get(l.orderKey)!.orderId,
        orderLineId: l.orderLineId,
        skuId: l.skuId,
        skuCode: plan.skuCodes.get(l.skuId) ?? null,
        binId: l.binId,
        binCode: plan.bins.get(l.binId)?.code ?? null,
        batchId: l.batchId,
        qty: l.qty,
        toteSlot: l.toteSlot,
      })),
    };
  }
}

function totals(plan: WavePlan) {
  const lines = plan.included.reduce((s, o) => s + o.lineCount, 0);
  const byKind: Record<string, number> = {};
  for (const p of plan.picklists) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
  return {
    orders: plan.included.length,
    lines,
    units: plan.picklists.reduce((s, p) => s + p.units, 0),
    picklists: plan.picklists.length,
    picklistsByKind: byKind,
  };
}

const WAVE_COLUMNS = `w.id, w.wave_no AS "waveNo", w.kind, w.status, w.location_id AS "locationId", l.code AS "locationCode",
  w.rule_id AS "ruleId", r.name AS "ruleName", w.criteria, w.order_count AS "orderCount", w.line_count AS "lineCount",
  w.unit_count::float AS "unitCount", w.picklist_count AS "picklistCount", w.released_at AS "releasedAt",
  ${userName('w.released_by')} AS "releasedByName", w.completed_at AS "completedAt", w.cancelled_reason AS "cancelledReason",
  w.created_at AS "createdAt", ${userName('w.created_by')} AS "createdByName", w.version`;
