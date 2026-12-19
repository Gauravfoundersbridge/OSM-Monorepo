import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsKittingCompletedPayload, WmsKittingKind } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { nextDocNo } from '../common/document-no';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { Candidate } from '../inventory/allocation/fefo';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { loadLocation, userName } from '../inventory/operations/ops-support';
import { asCandidates, loadPickCandidates } from '../outbound/outbound-support';
import { OutboxService } from '../outbox/outbox.service';
import {
  buildableKits,
  earliestExpiry,
  planBuild,
  rollUpCost,
  splitBreakCost,
} from './kitting-rules';
import { CreateKittingDto, ListKittingQuery } from './kitting.dto';

interface OrderRow {
  id: string;
  order_no: string;
  location_id: string;
  kind: WmsKittingKind;
  bundle_sku_id: string;
  qty: string;
  output_bin_id: string | null;
  source_bin_id: string | null;
  labour_cost_paise: string;
  status: string;
}

interface ComponentRow {
  skuId: string;
  skuCode: string;
  skuName: string;
  perKit: number;
  isExpiryTracked: boolean;
  isBatchTracked: boolean;
  standardCostPaise: string | null;
}

const COLUMNS = `k.id, k.order_no AS "orderNo", k.location_id AS "locationId", l.code AS "locationCode", k.kind,
  k.bundle_sku_id AS "bundleSkuId", s.code AS "bundleSkuCode", s.name AS "bundleSkuName", k.qty::float AS qty,
  k.output_bin_id AS "outputBinId", ob.code AS "outputBinCode", k.source_bin_id AS "sourceBinId", sb.code AS "sourceBinCode",
  k.output_batch_id AS "outputBatchId", bt.batch_no AS "outputBatchNo", bt.expires_on::text AS "outputExpiresOn",
  k.labour_cost_paise::text AS "labourCostPaise", k.unit_cost_paise::text AS "unitCostPaise",
  k.total_cost_paise::text AS "totalCostPaise", k.status, k.executed_by AS "executedBy",
  ${userName('k.executed_by')} AS "executedByName", k.executed_at AS "executedAt", k.note, k.created_at AS "createdAt", k.version`;
const FROM = `FROM wms.kitting_orders k JOIN wms.locations l ON l.id = k.location_id JOIN wms.skus s ON s.id = k.bundle_sku_id
  LEFT JOIN wms.bins ob ON ob.id = k.output_bin_id LEFT JOIN wms.bins sb ON sb.id = k.source_bin_id
  LEFT JOIN wms.batches bt ON bt.id = k.output_batch_id`;

/**
 * Kitting (task.md §7.8, P9-BE-04). Build: components leave FEFO (`kit_build`) and the kits
 * enter as a new batch whose expiry is the earliest component expiry, at Σ component FIFO
 * cost + labour per kit. Break reverses it (`kit_break`): bundles out of their bin,
 * components back with the bundle's cost split by standard cost. Bundle recipes are the P2
 * `bundle_components`.
 */
@Injectable()
export class KittingService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ctx: Ctx, query: ListKittingQuery) {
    const parsed = parseListQuery(query, ['created_at', 'order_no', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['k.organisation_id = $1', '($2::uuid[] IS NULL OR k.location_id = ANY($2))'];
    for (const [col, v] of [
      ['k.kind', query.kind],
      ['k.status', query.status],
    ] as const)
      if (v) {
        params.push(v);
        where.push(`${col} = $${params.length}`);
      }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`(k.order_no ILIKE $${params.length} OR s.code ILIKE $${params.length})`);
    }
    const from = `${FROM} WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { created_at: 'k.created_at', order_no: 'k.order_no', status: 'k.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT ${COLUMNS} ${from} ORDER BY ${order} ${parsed.sort.direction}, k.id
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  /** Bundle SKUs with their recipe and how many kits pickable stock can build here. */
  async bundles(ctx: Ctx, locationId: string) {
    assertLocationInScope(ctx, locationId);
    const m = this.dataSource.manager;
    const bundles: { id: string; code: string; name: string }[] = await m.query(
      `SELECT DISTINCT s.id, s.code, s.name FROM wms.skus s JOIN wms.bundle_components bc ON bc.bundle_sku_id = s.id
        WHERE s.organisation_id = $1 ORDER BY s.code`,
      [ctx.organisationId],
    );
    const out = [];
    for (const b of bundles) {
      const components = await this.components(m, b.id);
      const candidates = await loadPickCandidates(
        m,
        locationId,
        components.map((c) => c.skuId),
      );
      const available = new Map(
        components.map((c) => [
          c.skuId,
          (candidates.get(c.skuId) ?? []).reduce((s, x) => s + x.qty, 0),
        ]),
      );
      const [{ onHand }] = await m.query(
        `SELECT coalesce(sum(qty), 0)::float AS "onHand" FROM wms.inventory_items
          WHERE location_id = $1 AND sku_id = $2 AND state = 'available'`,
        [locationId, b.id],
      );
      out.push({
        bundleSkuId: b.id,
        code: b.code,
        name: b.name,
        components: components.map((c) => ({
          skuId: c.skuId,
          code: c.skuCode,
          name: c.skuName,
          qty: c.perKit,
        })),
        buildable: buildableKits(components, available),
        onHand,
      });
    }
    return out;
  }

  async get(ctx: Ctx, id: string, m: EntityManager = this.dataSource.manager) {
    const [k] = await m.query(
      `SELECT ${COLUMNS} ${FROM} WHERE k.id = $1 AND k.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!k) throw new NotFoundException(`Kitting order ${id} not found`);
    assertLocationInScope(ctx, k.locationId);
    const components = await this.components(m, k.bundleSkuId);
    const candidates = await loadPickCandidates(
      m,
      k.locationId,
      components.map((c) => c.skuId),
    );
    const summary = components.map((c) => {
      const availableQty = (candidates.get(c.skuId) ?? []).reduce((s, x) => s + x.qty, 0);
      const requiredQty = c.perKit * k.qty;
      return {
        skuId: c.skuId,
        skuCode: c.skuCode,
        skuName: c.skuName,
        perKit: c.perKit,
        requiredQty,
        availableQty,
        short: k.kind === 'build' && k.status === 'draft' && availableQty + 1e-9 < requiredQty,
      };
    });
    let lines: unknown[];
    if (k.status === 'completed')
      lines = await m.query(
        `SELECT kl.id, kl.component_sku_id AS "componentSkuId", s.code AS "skuCode", kl.batch_id AS "batchId",
                bt.batch_no AS "batchNo", bt.expires_on::text AS "expiresOn", kl.from_bin_id AS "fromBinId",
                fb.code AS "fromBinCode", kl.to_bin_id AS "toBinId", tb.code AS "toBinCode", kl.qty::float AS qty,
                kl.unit_cost_paise::text AS "unitCostPaise"
           FROM wms.kitting_lines kl JOIN wms.skus s ON s.id = kl.component_sku_id
           LEFT JOIN wms.batches bt ON bt.id = kl.batch_id LEFT JOIN wms.bins fb ON fb.id = kl.from_bin_id
           LEFT JOIN wms.bins tb ON tb.id = kl.to_bin_id
          WHERE kl.order_id = $1 ORDER BY s.code, bt.expires_on`,
        [id],
      );
    else if (k.kind === 'build' && k.status === 'draft') {
      const plan = planBuild(
        components.map((c) => ({
          skuId: c.skuId,
          perKit: c.perKit,
          isExpiryTracked: c.isExpiryTracked,
        })),
        k.qty,
        asCandidates(candidates),
      );
      const meta = await this.candidateMeta(m, candidates);
      lines = plan.lines.map((l) => ({
        id: null,
        componentSkuId: l.skuId,
        skuCode: components.find((c) => c.skuId === l.skuId)!.skuCode,
        batchId: l.batchId,
        batchNo: meta.batches.get(l.batchId ?? '')?.batchNo ?? null,
        expiresOn: meta.batches.get(l.batchId ?? '')?.expiresOn ?? null,
        fromBinId: l.binId,
        fromBinCode: meta.bins.get(l.binId) ?? null,
        toBinId: null,
        toBinCode: null,
        qty: l.qty,
        unitCostPaise: null,
      }));
    } else lines = [];
    return { ...k, components: summary, lines };
  }

  async create(ctx: Ctx, dto: CreateKittingDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const location = await loadLocation(m, ctx.organisationId, dto.locationId);
      if (location.kind !== 'warehouse')
        throw new BadRequestException('Kitting happens at a warehouse');
      const [bundle] = await m.query(
        `SELECT id, code FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
        [dto.bundleSkuId, ctx.organisationId],
      );
      if (!bundle) throw new NotFoundException(`SKU ${dto.bundleSkuId} not found`);
      const components = await this.components(m, bundle.id);
      if (components.length === 0)
        throw new BadRequestException(`${bundle.code} has no bundle components`);
      for (const b of [dto.outputBinId, dto.sourceBinId].filter((x): x is string => !!x)) {
        const [bin] = await m.query(`SELECT id FROM wms.bins WHERE id = $1 AND location_id = $2`, [
          b,
          dto.locationId,
        ]);
        if (!bin) throw new NotFoundException(`Bin ${b} is not at ${location.code}`);
      }
      if (dto.kind === 'break' && !dto.sourceBinId)
        throw new BadRequestException('A break needs the bin holding the bundles');
      const orderNo = await nextDocNo(m, 'kitting_no_seq', 'KIT', location.code);
      const [row] = await m.query(
        `INSERT INTO wms.kitting_orders (organisation_id, order_no, location_id, kind, bundle_sku_id, qty, output_bin_id,
            source_bin_id, labour_cost_paise, note, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11) RETURNING id`,
        [
          ctx.organisationId,
          orderNo,
          dto.locationId,
          dto.kind,
          bundle.id,
          dto.qty,
          dto.outputBinId,
          dto.kind === 'break' ? dto.sourceBinId : null,
          dto.labourCostPaise ?? '0',
          dto.note ?? null,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'kitting.created',
        subjectKind: 'kitting_order',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: { orderNo, kind: dto.kind, bundle: bundle.code, qty: dto.qty },
      });
      return this.get(ctx, row.id, m);
    });
  }

  async execute(ctx: Ctx, id: string, clientEventId?: string) {
    return this.dataSource.transaction(async (m) => {
      const k = await this.lock(m, ctx, id);
      if (k.status === 'completed' && clientEventId) return this.get(ctx, id, m);
      if (k.status !== 'draft')
        throw new WmsError('INVALID_STATUS', `${k.order_no} is ${k.status}`);
      const result = k.kind === 'build' ? await this.build(m, ctx, k) : await this.break(m, ctx, k);
      await m.query(
        `UPDATE wms.kitting_orders SET status = 'completed', output_batch_id = $2, unit_cost_paise = $3,
                total_cost_paise = $4, executed_by = $5, executed_at = now(), posting_id = $6, client_event_id = $7,
                updated_by = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          id,
          result.outputBatchId,
          result.unitCostPaise,
          result.totalCostPaise,
          ctx.actor.userId,
          result.postingId,
          clientEventId ?? null,
        ],
      );
      const payload: WmsKittingCompletedPayload = {
        kittingOrderId: id,
        orderNo: k.order_no,
        kind: k.kind,
        locationId: k.location_id,
        bundleSkuId: k.bundle_sku_id,
        qty: Number(k.qty),
        outputBatchId: result.outputBatchId,
        outputBinId: k.output_bin_id,
        labourCostPaise: String(k.labour_cost_paise),
        unitCostPaise: String(result.unitCostPaise),
        totalCostPaise: String(result.totalCostPaise),
        components: result.components,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.kitting.completed',
        aggregateKind: 'kitting_order',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: k.location_id,
        action: `kitting.${k.kind}`,
        subjectKind: 'kitting_order',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: {
          qty: Number(k.qty),
          unitCostPaise: String(result.unitCostPaise),
          outputBatchId: result.outputBatchId,
        },
      });
      return this.get(ctx, id, m);
    });
  }

  async cancel(ctx: Ctx, id: string, reason?: string) {
    return this.dataSource.transaction(async (m) => {
      const k = await this.lock(m, ctx, id);
      if (k.status !== 'draft')
        throw new WmsError('INVALID_STATUS', `${k.order_no} is ${k.status}`);
      await m.query(
        `UPDATE wms.kitting_orders SET status = 'cancelled', cancel_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, reason ?? null, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: k.location_id,
        action: 'kitting.cancelled',
        subjectKind: 'kitting_order',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: reason ?? null,
      });
      return this.get(ctx, id, m);
    });
  }

  // ---------------------------------------------------------------- internals
  private async build(m: EntityManager, ctx: Ctx, k: OrderRow) {
    const kits = Number(k.qty);
    const components = await this.components(m, k.bundle_sku_id);
    const candidates = await loadPickCandidates(
      m,
      k.location_id,
      components.map((c) => c.skuId),
    );
    const plan = planBuild(
      components.map((c) => ({
        skuId: c.skuId,
        perKit: c.perKit,
        isExpiryTracked: c.isExpiryTracked,
      })),
      kits,
      asCandidates(candidates),
    );
    if (plan.short.length)
      throw new WmsError(
        'COMPONENTS_SHORT',
        plan.short
          .map((s) => `${components.find((c) => c.skuId === s.skuId)!.skuCode} short by ${s.qty}`)
          .join('; '),
      );
    const consume = await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: k.location_id,
        reasonCode: 'kit_build',
        documentKind: 'kitting_order',
        documentId: k.order_no,
        actorUserId: ctx.actor.userId,
        clientEventId: `kit:${k.id}:out`,
        lines: plan.lines.map((l, i): LedgerLine => ({
          skuId: l.skuId,
          batchId: l.batchId,
          fromBinId: l.binId,
          fromState: 'available',
          qty: l.qty,
          documentLineId: String(i),
        })),
      },
      m,
    );
    const stamped: { line: string; cost: string | null }[] = await m.query(
      `SELECT document_line_id AS line, unit_cost_paise::text AS cost FROM wms.stock_ledger WHERE posting_id = $1`,
      [consume.postingId],
    );
    const costOf = new Map(stamped.map((s) => [s.line, Number(s.cost ?? 0)]));
    const consumed = plan.lines.map((l, i) => ({
      ...l,
      unitCostPaise: costOf.get(String(i)) ?? 0,
    }));
    const cost = rollUpCost(consumed, kits, Number(k.labour_cost_paise));
    const batchIds = [...new Set(plan.lines.map((l) => l.batchId).filter((x): x is string => !!x))];
    const expiries: { expires_on: string | null }[] = batchIds.length
      ? await m.query(`SELECT expires_on::text AS expires_on FROM wms.batches WHERE id = ANY($1)`, [
          batchIds,
        ])
      : [];
    const expiresOn = earliestExpiry(expiries.map((e) => e.expires_on));
    const [batch] = await m.query(
      `INSERT INTO wms.batches (organisation_id, sku_id, batch_no, manufactured_on, expires_on, received_on, unit_cost_paise,
          source_kind, created_by, updated_by)
       VALUES ($1, $2, $3, current_date, $4, current_date, $5, 'kit', $6, $6) RETURNING id`,
      [
        ctx.organisationId,
        k.bundle_sku_id,
        k.order_no,
        expiresOn,
        cost.unitCostPaise,
        ctx.actor.userId,
      ],
    );
    const output = await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: k.location_id,
        reasonCode: 'kit_build',
        documentKind: 'kitting_order',
        documentId: k.order_no,
        actorUserId: ctx.actor.userId,
        clientEventId: `kit:${k.id}:in`,
        lines: [
          {
            skuId: k.bundle_sku_id,
            batchId: batch.id,
            toBinId: k.output_bin_id,
            toState: 'available',
            qty: kits,
            unitCostPaise: String(cost.unitCostPaise),
          },
        ],
        forceCapacity: { reason: 'Kitting output' },
      },
      m,
    );
    for (const l of consumed)
      await m.query(
        `INSERT INTO wms.kitting_lines (organisation_id, order_id, component_sku_id, batch_id, from_bin_id, qty, unit_cost_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [ctx.organisationId, k.id, l.skuId, l.batchId, l.binId, l.qty, l.unitCostPaise],
      );
    return {
      outputBatchId: batch.id as string,
      unitCostPaise: cost.unitCostPaise,
      totalCostPaise: cost.totalCostPaise,
      postingId: output.postingId,
      components: consumed.map((l) => ({
        skuId: l.skuId,
        batchId: l.batchId,
        binId: l.binId,
        qty: l.qty,
        unitCostPaise: String(l.unitCostPaise),
      })),
    };
  }

  private async break(m: EntityManager, ctx: Ctx, k: OrderRow) {
    const kits = Number(k.qty);
    const components = await this.components(m, k.bundle_sku_id);
    // Bundles out of their bin, earliest-expiring batch first.
    const held: { batch_id: string | null; qty: number }[] = await m.query(
      `SELECT i.batch_id, i.qty::float AS qty FROM wms.inventory_items i LEFT JOIN wms.batches b ON b.id = i.batch_id
        WHERE i.bin_id = $1 AND i.sku_id = $2 AND i.state = 'available' AND i.qty > 0
        ORDER BY b.expires_on NULLS LAST, b.received_on, i.batch_id`,
      [k.source_bin_id, k.bundle_sku_id],
    );
    const take: { batchId: string | null; qty: number }[] = [];
    let left = kits;
    for (const h of held) {
      if (left <= 0) break;
      const q = Math.min(h.qty, left);
      take.push({ batchId: h.batch_id, qty: q });
      left -= q;
    }
    if (left > 1e-9)
      throw new WmsError('INSUFFICIENT_AVAILABLE', `Only ${kits - left} kit(s) in the source bin`);
    const consume = await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: k.location_id,
        reasonCode: 'kit_break',
        documentKind: 'kitting_order',
        documentId: k.order_no,
        actorUserId: ctx.actor.userId,
        clientEventId: `kit:${k.id}:out`,
        lines: take.map((t, i): LedgerLine => ({
          skuId: k.bundle_sku_id,
          batchId: t.batchId,
          fromBinId: k.source_bin_id,
          fromState: 'available',
          qty: t.qty,
          documentLineId: String(i),
        })),
      },
      m,
    );
    const [{ value }] = await m.query(
      `SELECT coalesce(sum(qty * coalesce(unit_cost_paise, 0)), 0)::float AS value FROM wms.stock_ledger WHERE posting_id = $1`,
      [consume.postingId],
    );
    const bundleUnit = Math.round(value / kits);
    const split = splitBreakCost(
      bundleUnit,
      components.map((c) => ({
        skuId: c.skuId,
        perKit: c.perKit,
        standardCostPaise: Number(c.standardCostPaise ?? 0),
      })),
    );
    // Component batches: those the build of the consumed kit batch used.
    const kitBatch = take[0]?.batchId ?? null;
    const used: { component_sku_id: string; batch_id: string | null }[] = kitBatch
      ? await m.query(
          `SELECT kl.component_sku_id, kl.batch_id FROM wms.kitting_lines kl JOIN wms.kitting_orders o ON o.id = kl.order_id
            WHERE o.output_batch_id = $1 AND o.kind = 'build' ORDER BY kl.created_at`,
          [kitBatch],
        )
      : [];
    const lines: LedgerLine[] = components.map((c) => {
      const batchId = used.find((u) => u.component_sku_id === c.skuId)?.batch_id ?? null;
      if (c.isBatchTracked && !batchId)
        throw new WmsError(
          'BATCH_REQUIRED',
          `${c.skuCode} is batch-tracked and this kit was not built in the WMS: adjust it in instead`,
        );
      return {
        skuId: c.skuId,
        batchId,
        toBinId: k.output_bin_id,
        toState: 'available',
        qty: c.perKit * kits,
        unitCostPaise: String(split.get(c.skuId) ?? 0),
      };
    });
    const output = await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: k.location_id,
        reasonCode: 'kit_break',
        documentKind: 'kitting_order',
        documentId: k.order_no,
        actorUserId: ctx.actor.userId,
        clientEventId: `kit:${k.id}:in`,
        lines,
        forceCapacity: { reason: 'Kitting output' },
      },
      m,
    );
    for (const l of lines)
      await m.query(
        `INSERT INTO wms.kitting_lines (organisation_id, order_id, component_sku_id, batch_id, to_bin_id, qty, unit_cost_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [ctx.organisationId, k.id, l.skuId, l.batchId, l.toBinId, l.qty, l.unitCostPaise],
      );
    return {
      outputBatchId: null,
      unitCostPaise: bundleUnit,
      totalCostPaise: Math.round(value),
      postingId: output.postingId,
      components: lines.map((l) => ({
        skuId: l.skuId,
        batchId: l.batchId ?? null,
        binId: l.toBinId ?? null,
        qty: l.qty,
        unitCostPaise: String(l.unitCostPaise ?? '0'),
      })),
    };
  }

  private async components(m: EntityManager, bundleSkuId: string): Promise<ComponentRow[]> {
    return m.query(
      `SELECT bc.component_sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", bc.qty AS "perKit",
              s.is_expiry_tracked AS "isExpiryTracked", s.is_batch_tracked AS "isBatchTracked",
              s.standard_cost_paise::text AS "standardCostPaise"
         FROM wms.bundle_components bc JOIN wms.skus s ON s.id = bc.component_sku_id
        WHERE bc.bundle_sku_id = $1 ORDER BY s.code`,
      [bundleSkuId],
    );
  }

  private async candidateMeta(
    m: EntityManager,
    candidates: Map<string, Candidate[]> | Map<string, unknown[]>,
  ) {
    const all = [...candidates.values()].flat() as (Candidate & { binCode?: string })[];
    const bins = new Map(all.map((c) => [c.binId, c.binCode ?? null]));
    const batchIds = [...new Set(all.map((c) => c.batchId).filter((x): x is string => !!x))];
    const rows: { id: string; batchNo: string; expiresOn: string | null }[] = batchIds.length
      ? await m.query(
          `SELECT id, batch_no AS "batchNo", expires_on::text AS "expiresOn" FROM wms.batches WHERE id = ANY($1)`,
          [batchIds],
        )
      : [];
    return { bins, batches: new Map(rows.map((r) => [r.id, r])) };
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<OrderRow> {
    const [k]: OrderRow[] = await m.query(
      `SELECT * FROM wms.kitting_orders WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!k) throw new NotFoundException(`Kitting order ${id} not found`);
    assertLocationInScope(ctx, k.location_id);
    return k;
  }
}
