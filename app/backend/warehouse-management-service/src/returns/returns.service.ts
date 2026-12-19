import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  WmsReturnDisposition,
  WmsReturnGrade,
  WmsReturnGradedPayload,
  WmsReturnReceivedPayload,
  WmsReturnSourceKind,
} from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { nextDocNo, zoneBin } from '../common/document-no';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { assertFiles, updatedRows } from '../inbound/inbound-support';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { MovesService } from '../inventory/operations/moves.service';
import { loadLocation, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import {
  dispositionFor,
  isUnexpectedSku,
  photoRequired,
  receiptSourceKind,
  returnBatchNo,
  shortfall,
} from './return-rules';
import {
  AddReturnItemDto,
  CompleteReturnDto,
  CreateReturnReceiptDto,
  GradeReceiptDto,
  ListExpectedReturnsQuery,
  ListReceiptsQuery,
  ListReturnItemsQuery,
  OmsReturnEventDto,
  StubReturnsDto,
} from './returns.dto';

type BinRef = { binId: string; binCode: string } | null;

interface ExpectedRow {
  id: string;
  location_id: string;
  kind: 'return' | 'rto';
  oms_return_id: string | null;
  oms_shipment_id: string | null;
  order_id: string;
  awb: string | null;
  status: string;
  lines: { orderLineId: string | null; skuId: string; qty: number; batchId?: string | null }[];
}

interface ReceiptRow {
  id: string;
  receipt_no: string;
  location_id: string;
  source_kind: WmsReturnSourceKind;
  expected_return_id: string | null;
  oms_return_id: string | null;
  oms_shipment_id: string | null;
  order_id: string | null;
  awb: string | null;
  status: string;
  exception: boolean;
  returns_bin_id: string | null;
  received_at: Date | null;
  version: number;
}

interface ItemRow {
  id: string;
  order_line_id: string | null;
  sku_id: string;
  batch_id: string | null;
  qty: number;
  missing: boolean;
  unexpected: boolean;
  grade: WmsReturnGrade | null;
  reason_code: string | null;
  photo_file_ids: string[];
  disposition: WmsReturnDisposition | null;
  to_bin_id: string | null;
  unit_cost_paise: string | null;
}

const EXPECTED_COLUMNS = `e.id, e.location_id AS "locationId", l.code AS "locationCode", e.kind,
  e.oms_return_id AS "omsReturnId", e.oms_shipment_id AS "omsShipmentId", e.order_id AS "orderId",
  e.order_no AS "orderNo", e.awb, e.courier_account_id AS "courierAccountId", e.expected_on::text AS "expectedOn",
  e.reason_code AS "reasonCode", e.status, r.id AS "receiptId", r.receipt_no AS "receiptNo", e.lines,
  (SELECT coalesce(sum((x->>'qty')::numeric), 0) FROM jsonb_array_elements(e.lines) x)::float AS "unitCount",
  greatest(0, current_date - e.created_at::date)::int AS "ageDays", e.created_at AS "createdAt"`;
const EXPECTED_FROM = `FROM wms.expected_returns e JOIN wms.locations l ON l.id = e.location_id
  LEFT JOIN wms.return_receipts r ON r.expected_return_id = e.id AND r.status <> 'cancelled'`;

const RECEIPT_COLUMNS = `r.id, r.receipt_no AS "receiptNo", r.location_id AS "locationId", l.code AS "locationCode",
  r.source_kind AS "sourceKind", r.expected_return_id AS "expectedReturnId", r.oms_return_id AS "omsReturnId",
  r.oms_shipment_id AS "omsShipmentId", r.order_id AS "orderId", r.awb, r.status, r.exception,
  r.exception_reason AS "exceptionReason",
  (SELECT count(*)::int FROM wms.return_receipt_items i WHERE i.receipt_id = r.id) AS "itemCount",
  (SELECT coalesce(sum(i.qty), 0)::float FROM wms.return_receipt_items i WHERE i.receipt_id = r.id) AS "unitCount",
  (SELECT count(*)::int FROM wms.return_receipt_items i WHERE i.receipt_id = r.id AND i.grade IS NOT NULL) AS "gradedCount",
  r.received_by AS "receivedBy", ${userName('r.received_by')} AS "receivedByName", r.received_at AS "receivedAt",
  r.graded_at AS "gradedAt", r.notes, r.created_at AS "createdAt", r.version`;

const ITEM_COLUMNS = `i.id, i.order_line_id AS "orderLineId", i.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
  i.batch_id AS "batchId", bt.batch_no AS "batchNo", i.qty::float AS qty, i.missing, i.unexpected, i.grade,
  i.disposition, i.reason_code AS "reasonCode", i.photo_file_ids AS "photoFileIds", i.to_bin_id AS "toBinId",
  tb.code AS "toBinCode", i.unit_cost_paise::text AS "unitCostPaise", i.note, i.graded_by AS "gradedBy",
  ${userName('i.graded_by')} AS "gradedByName", i.graded_at AS "gradedAt"`;
const ITEM_FROM = `FROM wms.return_receipt_items i JOIN wms.skus s ON s.id = i.sku_id
  LEFT JOIN wms.batches bt ON bt.id = i.batch_id LEFT JOIN wms.bins tb ON tb.id = i.to_bin_id`;

/**
 * Returns and RTO (task.md §7.8, P9-BE-01). Expected returns come from OMS events
 * (`oms.return.approved`, `oms.shipment.rto_*`). A receipt is opened by AWB / order, items are
 * scanned, `receive` books them into `returned` in the returns bin (ledger `return_receipt`,
 * at their original cost), grading A–E records photos and dispositions, and `post` moves
 * the units (ledger `grade`): A → available (restock), B → refurbish bin (qc_hold), C →
 * damaged, D → claim (no stock), E / unexpected → quarantine. Events: `wms.return.received`
 * or `wms.rto.received`, then `wms.return.graded` for OMS refunds and Books credit notes.
 */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly moves: MovesService,
  ) {}

  // ---------------------------------------------------------------- OMS events (expected returns)
  /** Idempotent consumer of `oms.return.approved` / `oms.shipment.rto_initiated|delivered`. */
  async onOmsEvent(ctx: Ctx, dto: OmsReturnEventDto) {
    return this.dataSource.transaction(async (m) => {
      const kind = dto.eventType === 'oms.return.approved' ? 'return' : 'rto';
      const d = dto.data;
      const [existing] = await m.query(
        `SELECT id, status FROM wms.expected_returns WHERE organisation_id = $1 AND (source_event_id = $2
            OR (kind = 'return' AND $3 = 'return' AND oms_return_id = $4)
            OR (kind = 'rto' AND $3 = 'rto' AND oms_shipment_id = $5))`,
        [ctx.organisationId, dto.eventId, kind, d.returnId ?? null, d.shipmentId ?? null],
      );
      if (existing) {
        if (dto.eventType === 'oms.shipment.rto_delivered')
          await m.query(
            `UPDATE wms.expected_returns SET expected_on = current_date, updated_at = now() WHERE id = $1`,
            [existing.id],
          );
        return { id: existing.id as string, duplicate: true };
      }
      if (kind === 'return' && !d.returnId)
        throw new BadRequestException('oms.return.approved needs data.returnId');
      if (kind === 'rto' && !d.shipmentId)
        throw new BadRequestException('RTO events need data.shipmentId');
      const [order] = await m.query(
        `SELECT id, location_id, order_no, lines FROM wms.outbound_orders WHERE organisation_id = $1 AND order_id = $2`,
        [ctx.organisationId, d.orderId],
      );
      let locationId = d.locationId ?? order?.location_id ?? null;
      if (!locationId) {
        const [ship] = await m.query(
          `SELECT id FROM wms.locations WHERE organisation_id = $1 AND is_default_ship_from`,
          [ctx.organisationId],
        );
        locationId = ship?.id ?? null;
      }
      if (!locationId) throw new BadRequestException('No warehouse to expect this return at');
      const lines: Record<string, unknown>[] = [];
      for (const l of d.lines) {
        let skuId = l.skuId ?? null;
        if (!skuId && l.skuCode) {
          const [s] = await m.query(
            `SELECT id FROM wms.skus WHERE organisation_id = $1 AND code = $2`,
            [ctx.organisationId, l.skuCode],
          );
          skuId = s?.id ?? null;
        }
        if (!skuId && order) {
          const snap = (order.lines as { orderLineId: string; skuId: string }[]).find(
            (x) => x.orderLineId === l.orderLineId,
          );
          skuId = snap?.skuId ?? null;
        }
        if (!skuId)
          throw new BadRequestException(`Line ${l.orderLineId}: SKU not known to the WMS`);
        const [sku] = await m.query(
          `SELECT code, name FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
          [skuId, ctx.organisationId],
        );
        if (!sku) throw new BadRequestException(`Line ${l.orderLineId}: SKU not found`);
        const [packed] = await m.query(
          `SELECT pi.batch_id, bt.batch_no FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
             LEFT JOIN wms.batches bt ON bt.id = pi.batch_id
            WHERE p.organisation_id = $1 AND p.order_id = $2 AND pi.sku_id = $3 AND p.status = 'dispatched'
            ORDER BY pi.created_at LIMIT 1`,
          [ctx.organisationId, d.orderId, skuId],
        );
        lines.push({
          orderLineId: l.orderLineId,
          skuId,
          skuCode: sku.code,
          skuName: sku.name,
          qty: l.qty,
          batchId: packed?.batch_id ?? null,
          batchNo: packed?.batch_no ?? null,
        });
      }
      const [row] = await m.query(
        `INSERT INTO wms.expected_returns (organisation_id, location_id, kind, oms_return_id, oms_shipment_id, order_id,
            order_no, awb, courier_account_id, expected_on, reason_code, lines, source_event_id, source_event_type,
            created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15) RETURNING id`,
        [
          ctx.organisationId,
          locationId,
          kind,
          d.returnId ?? null,
          d.shipmentId ?? null,
          d.orderId,
          d.orderNo ?? order?.order_no ?? null,
          d.awb ?? null,
          d.courierAccountId ?? null,
          d.expectedOn ?? (dto.eventType === 'oms.shipment.rto_delivered' ? today() : null),
          d.reasonCode ?? null,
          JSON.stringify(lines),
          dto.eventId,
          dto.eventType,
          ctx.actor.userId,
        ],
      );
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.return.expected',
        aggregateKind: 'expected_return',
        aggregateId: row.id,
        payload: { expectedReturnId: row.id, kind, orderId: d.orderId, awb: d.awb ?? null },
      });
      return { id: row.id as string, duplicate: false };
    });
  }

  /**
   * Dev / seed helper (P7 stub-order style): expected returns and RTOs for dispatched orders
   * at a warehouse, built from their packages, sent through the real consumer.
   */
  async stubReturns(ctx: Ctx, dto: StubReturnsDto) {
    assertLocationInScope(ctx, dto.locationId);
    const want = { return: dto.returns ?? 3, rto: dto.rtos ?? 2 };
    const orders: {
      order_id: string;
      order_no: string | null;
      shipment_id: string | null;
      awb: string | null;
      courier: string | null;
    }[] = await this.dataSource.query(
      `SELECT o.order_id, o.order_no, max(p.shipment_id) AS shipment_id, max(p.awb) AS awb,
                max(p.courier_account_id) AS courier
           FROM wms.outbound_orders o JOIN wms.packages p ON p.outbound_order_id = o.id AND p.status = 'dispatched'
          WHERE o.organisation_id = $1 AND o.location_id = $2 AND o.status = 'dispatched'
            AND NOT EXISTS (SELECT 1 FROM wms.expected_returns e WHERE e.organisation_id = o.organisation_id AND e.order_id = o.order_id)
          GROUP BY o.order_id, o.order_no, o.created_at ORDER BY o.created_at LIMIT $3`,
      [ctx.organisationId, dto.locationId, want.return + want.rto],
    );
    const created: string[] = [];
    for (const [i, o] of orders.entries()) {
      const kind: 'return' | 'rto' = i < want.return ? 'return' : 'rto';
      const items: { order_line_id: string; sku_id: string; qty: number }[] =
        await this.dataSource.query(
          `SELECT pi.order_line_id, pi.sku_id, sum(pi.qty)::float AS qty FROM wms.package_items pi
             JOIN wms.packages p ON p.id = pi.package_id
            WHERE p.organisation_id = $1 AND p.order_id = $2 AND p.status = 'dispatched'
            GROUP BY pi.order_line_id, pi.sku_id ORDER BY pi.order_line_id`,
          [ctx.organisationId, o.order_id],
        );
      if (!items.length) continue;
      const ref = `${o.order_id}`.replace(/[^A-Za-z0-9-]/g, '');
      const res = await this.onOmsEvent(ctx, {
        eventId: `stub-${kind}-${ref}`,
        eventType: kind === 'return' ? 'oms.return.approved' : 'oms.shipment.rto_initiated',
        data: {
          returnId: kind === 'return' ? `RET-${ref}` : undefined,
          shipmentId: o.shipment_id ?? `SHP-${ref}`,
          orderId: o.order_id,
          orderNo: o.order_no ?? undefined,
          awb:
            kind === 'return'
              ? `R${(o.awb ?? ref).replace(/[^A-Za-z0-9]/g, '')}`
              : (o.awb ?? undefined),
          courierAccountId: o.courier ?? undefined,
          locationId: dto.locationId,
          expectedOn: today(),
          reasonCode: kind === 'return' ? 'customer_return' : 'rto',
          lines: items.map((x) => ({ orderLineId: x.order_line_id, skuId: x.sku_id, qty: x.qty })),
        },
      } as OmsReturnEventDto);
      created.push(res.id);
    }
    const rows = created.length
      ? await this.dataSource.query(
          `SELECT ${EXPECTED_COLUMNS} ${EXPECTED_FROM} WHERE e.id = ANY($1) ORDER BY e.created_at`,
          [created],
        )
      : [];
    return { created: rows };
  }

  // ---------------------------------------------------------------- reads
  async listExpected(ctx: Ctx, query: ListExpectedReturnsQuery) {
    const parsed = parseListQuery(query, ['created_at', 'expected_on', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['e.organisation_id = $1', '($2::uuid[] IS NULL OR e.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('e.status = ?', query.status);
    if (query.kind) add('e.kind = ?', query.kind);
    if (parsed.q)
      add(
        '(e.awb ILIKE ? OR e.order_id ILIKE ? OR e.order_no ILIKE ? OR e.oms_return_id ILIKE ?)',
        `%${parsed.q}%`,
      );
    const from = `${EXPECTED_FROM} WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { created_at: 'e.created_at', expected_on: 'e.expected_on', status: 'e.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT ${EXPECTED_COLUMNS} ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, e.id
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  /** Finds the expected return (and any receipt) for a scanned AWB, order or return id. */
  async lookup(ctx: Ctx, code: string, locationId?: string) {
    if (locationId) assertLocationInScope(ctx, locationId);
    const scope = locationId ? [locationId] : scopedLocations(ctx);
    const [expected] = await this.dataSource.query(
      `SELECT ${EXPECTED_COLUMNS} ${EXPECTED_FROM}
        WHERE e.organisation_id = $1 AND ($2::uuid[] IS NULL OR e.location_id = ANY($2)) AND e.status <> 'cancelled'
          AND (e.awb = $3 OR e.order_id = $3 OR e.order_no = $3 OR e.oms_return_id = $3 OR e.oms_shipment_id = $3)
        ORDER BY (e.status = 'expected') DESC, e.created_at DESC LIMIT 1`,
      [ctx.organisationId, scope, code.trim()],
    );
    const [receipt] = await this.dataSource.query(
      `SELECT ${RECEIPT_COLUMNS} FROM wms.return_receipts r JOIN wms.locations l ON l.id = r.location_id
        WHERE r.organisation_id = $1 AND ($2::uuid[] IS NULL OR r.location_id = ANY($2)) AND r.status <> 'cancelled'
          AND (r.expected_return_id = $3 OR r.awb = $4 OR r.order_id = $4)
        ORDER BY r.created_at DESC LIMIT 1`,
      [ctx.organisationId, scope, expected?.id ?? null, code.trim()],
    );
    return { expected: expected ?? null, receipt: receipt ?? null };
  }

  /** Lookup plus the bins a handheld suggests per grade (no costs). */
  async floorLookup(ctx: Ctx, locationId: string, code: string) {
    const found = await this.lookup(ctx, code, locationId);
    const m = this.dataSource.manager;
    const restockBySku: Record<string, BinRef> = {};
    for (const l of (found.expected?.lines ?? []) as { skuId: string }[])
      restockBySku[l.skuId] = await this.restockBin(m, locationId, l.skuId);
    return {
      ...found,
      receipt: found.receipt
        ? {
            id: found.receipt.id,
            receiptNo: found.receipt.receiptNo,
            status: found.receipt.status,
          }
        : null,
      suggestions: { ...(await this.zoneSuggestions(m, locationId)), restockBySku },
    };
  }

  async zoneSuggestions(m: EntityManager, locationId: string) {
    return {
      returns: await zoneBin(m, locationId, 'returns'),
      refurbish: await zoneBin(m, locationId, 'qc'),
      damaged: await zoneBin(m, locationId, 'damaged'),
      quarantine: await zoneBin(m, locationId, 'quarantine'),
    };
  }

  async listReceipts(ctx: Ctx, query: ListReceiptsQuery) {
    const parsed = parseListQuery(query, ['created_at', 'receipt_no', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['r.organisation_id = $1', '($2::uuid[] IS NULL OR r.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('r.status = ?', query.status);
    if (query.source_kind) add('r.source_kind = ?', query.source_kind);
    if (query.exception === 'true') where.push('r.exception');
    if (parsed.q)
      add('(r.receipt_no ILIKE ? OR r.awb ILIKE ? OR r.order_id ILIKE ?)', `%${parsed.q}%`);
    const from = `FROM wms.return_receipts r JOIN wms.locations l ON l.id = r.location_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { created_at: 'r.created_at', receipt_no: 'r.receipt_no', status: 'r.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT ${RECEIPT_COLUMNS} ${from} ORDER BY ${order} ${parsed.sort.direction}, r.id
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async getReceipt(ctx: Ctx, id: string, m: EntityManager = this.dataSource.manager) {
    const [r] = await m.query(
      `SELECT ${RECEIPT_COLUMNS} FROM wms.return_receipts r JOIN wms.locations l ON l.id = r.location_id
        WHERE r.id = $1 AND r.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!r) throw new NotFoundException(`Return receipt ${id} not found`);
    assertLocationInScope(ctx, r.locationId);
    const items = await m.query(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE i.receipt_id = $1 ORDER BY i.created_at, i.id`,
      [id],
    );
    const expected = r.expectedReturnId
      ? (
          await m.query(`SELECT lines FROM wms.expected_returns WHERE id = $1`, [
            r.expectedReturnId,
          ])
        )[0]?.lines
      : [];
    const suggestions = await this.zoneSuggestions(m, r.locationId);
    for (const item of items as Record<string, unknown>[]) {
      const bin = await this.suggestedBin(
        m,
        r.locationId,
        item.skuId as string,
        (item.disposition as WmsReturnDisposition | null) ??
          (r.sourceKind === 'unexpected' ? 'quarantine' : 'restock'),
        suggestions,
      );
      item.suggestedBinId = bin?.binId ?? null;
      item.suggestedBinCode = bin?.binCode ?? null;
    }
    return { ...r, expectedLines: expected ?? [], items, suggestions };
  }

  async listItems(ctx: Ctx, query: ListReturnItemsQuery) {
    const parsed = parseListQuery(query, ['received_at', 'graded_at'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = [
      'r.organisation_id = $1',
      '($2::uuid[] IS NULL OR r.location_id = ANY($2))',
      `r.status IN ('received', 'graded')`,
    ];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('r.status = ?', query.status);
    if (query.grade) add('i.grade = ?', query.grade);
    if (query.disposition) add('i.disposition = ?', query.disposition);
    if (parsed.q)
      add(
        '(r.receipt_no ILIKE ? OR r.awb ILIKE ? OR r.order_id ILIKE ? OR s.code ILIKE ?)',
        `%${parsed.q}%`,
      );
    const from = `${ITEM_FROM} JOIN wms.return_receipts r ON r.id = i.receipt_id JOIN wms.locations l ON l.id = r.location_id
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { received_at: 'r.received_at', graded_at: 'i.graded_at' }[parsed.sort.field];
    const rows = await this.dataSource.query(
      `SELECT ${ITEM_COLUMNS}, r.id AS "receiptId", r.receipt_no AS "receiptNo", r.status AS "receiptStatus",
              r.source_kind AS "sourceKind", r.awb, r.order_id AS "orderId", l.code AS "locationCode",
              r.received_at AS "receivedAt"
         ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, i.id LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  // ---------------------------------------------------------------- writes
  async createReceipt(ctx: Ctx, dto: CreateReturnReceiptDto) {
    return this.dataSource.transaction(async (m) => {
      const id = await this.createIn(m, ctx, dto);
      return this.getReceipt(ctx, id, m);
    });
  }

  async addItem(ctx: Ctx, id: string, dto: AddReturnItemDto) {
    return this.dataSource.transaction(async (m) => {
      await this.addItemIn(m, ctx, id, dto);
      return this.getReceipt(ctx, id, m);
    });
  }

  async removeItem(ctx: Ctx, id: string, itemId: string) {
    return this.dataSource.transaction(async (m) => {
      const r = await this.lock(m, ctx, id);
      if (r.status !== 'open')
        throw new WmsError('INVALID_STATUS', `${r.receipt_no} is ${r.status}`);
      const deleted = updatedRows<{ id: string }>(
        await m.query(
          `DELETE FROM wms.return_receipt_items WHERE id = $1 AND receipt_id = $2 RETURNING id`,
          [itemId, id],
        ),
      );
      if (!deleted.length) throw new NotFoundException(`Item ${itemId} is not on ${r.receipt_no}`);
      await this.touch(m, ctx, id);
      return this.getReceipt(ctx, id, m);
    });
  }

  async receive(ctx: Ctx, id: string, clientEventId?: string) {
    return this.dataSource.transaction(async (m) => {
      await this.receiveIn(m, ctx, id, clientEventId);
      return this.getReceipt(ctx, id, m);
    });
  }

  async grade(ctx: Ctx, id: string, dto: GradeReceiptDto) {
    return this.dataSource.transaction(async (m) => {
      await this.gradeIn(m, ctx, id, dto);
      return this.getReceipt(ctx, id, m);
    });
  }

  async post(ctx: Ctx, id: string, clientEventId?: string) {
    return this.dataSource.transaction(async (m) => {
      await this.postIn(m, ctx, id, clientEventId);
      return this.getReceipt(ctx, id, m);
    });
  }

  async cancel(ctx: Ctx, id: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const r = await this.lock(m, ctx, id);
      if (r.status !== 'open')
        throw new WmsError(
          'INVALID_STATUS',
          `${r.receipt_no} is ${r.status}: received stock is corrected by an adjustment`,
        );
      await m.query(
        `UPDATE wms.return_receipts SET status = 'cancelled', cancel_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, reason, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: r.location_id,
        action: 'return_receipt.cancelled',
        subjectKind: 'return_receipt',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason,
      });
      return this.getReceipt(ctx, id, m);
    });
  }

  /**
   * The handheld's single-pass return (`return.complete`): open the receipt, add the items,
   * receive, grade and post in one transaction, so an offline replay is all-or-nothing.
   */
  async complete(ctx: Ctx, locationId: string, dto: CompleteReturnDto, clientEventId: string) {
    return this.dataSource.transaction(async (m) => {
      const [prior] = await m.query(
        `SELECT id FROM wms.return_receipts WHERE organisation_id = $1 AND client_event_id = $2`,
        [ctx.organisationId, clientEventId],
      );
      if (prior) return this.getReceipt(ctx, prior.id, m);
      const id = await this.createIn(m, ctx, {
        locationId,
        expectedReturnId: dto.expectedReturnId,
        code: dto.code,
        sourceKind: dto.sourceKind,
        notes: dto.notes,
        clientEventId,
      });
      const itemIds: string[] = [];
      for (const item of dto.items) itemIds.push(await this.addItemIn(m, ctx, id, item));
      await this.receiveIn(m, ctx, id, `${clientEventId}:receive`);
      const all: { id: string; missing: boolean; sku_id: string }[] = await m.query(
        `SELECT id, missing, sku_id FROM wms.return_receipt_items WHERE receipt_id = $1`,
        [id],
      );
      const graded = dto.items.map((item, i) => ({
        itemId: itemIds[i],
        grade: item.missing ? ('D' as const) : item.grade,
        reasonCode: item.reasonCode,
        photoFileIds: item.photoFileIds,
        toBinId: item.toBinId,
        note: item.note,
      }));
      // Units the handheld didn't account for were booked missing at receive: grade them D
      // with the photos of the first missing item the device sent (if any).
      const photos = dto.items.find((x) => x.missing || x.grade === 'D')?.photoFileIds;
      for (const extra of all.filter((x) => !itemIds.includes(x.id)))
        graded.push({
          itemId: extra.id,
          grade: 'D',
          reasonCode: undefined,
          photoFileIds: photos,
          toBinId: undefined,
          note: 'Not in the parcel',
        });
      if (graded.length) await this.gradeIn(m, ctx, id, { items: graded });
      await this.postIn(m, ctx, id, `${clientEventId}:post`);
      return this.getReceipt(ctx, id, m);
    });
  }

  // ---------------------------------------------------------------- internals
  private async createIn(m: EntityManager, ctx: Ctx, dto: CreateReturnReceiptDto) {
    assertLocationInScope(ctx, dto.locationId);
    const location = await loadLocation(m, ctx.organisationId, dto.locationId);
    if (location.kind !== 'warehouse')
      throw new BadRequestException('Returns are received at a warehouse');
    if (dto.clientEventId) {
      const [prior] = await m.query(
        `SELECT id FROM wms.return_receipts WHERE organisation_id = $1 AND client_event_id = $2`,
        [ctx.organisationId, dto.clientEventId],
      );
      if (prior) return prior.id as string;
    }
    let expected: ExpectedRow | null = null;
    if (dto.expectedReturnId) {
      [expected] = await m.query(
        `SELECT * FROM wms.expected_returns WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [dto.expectedReturnId, ctx.organisationId],
      );
      if (!expected)
        throw new NotFoundException(`Expected return ${dto.expectedReturnId} not found`);
    } else if (dto.code) {
      [expected] = await m.query(
        `SELECT * FROM wms.expected_returns WHERE organisation_id = $1 AND location_id = $2 AND status = 'expected'
            AND (awb = $3 OR order_id = $3 OR order_no = $3 OR oms_return_id = $3 OR oms_shipment_id = $3)
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [ctx.organisationId, dto.locationId, dto.code.trim()],
      );
      expected = expected ?? null;
    }
    if (expected) {
      if (expected.location_id !== dto.locationId)
        throw new BadRequestException('This return is expected at another warehouse');
      if (expected.status !== 'expected')
        throw new WmsError('INVALID_STATUS', `This return is already ${expected.status}`);
      const [open] = await m.query(
        `SELECT receipt_no FROM wms.return_receipts WHERE expected_return_id = $1 AND status <> 'cancelled'`,
        [expected.id],
      );
      if (open)
        throw new WmsError('INVALID_STATUS', `This return is already on ${open.receipt_no}`);
    }
    const sourceKind = receiptSourceKind(expected, dto.sourceKind);
    const returnsBin = await zoneBin(m, dto.locationId, 'returns');
    if (!returnsBin)
      throw new BadRequestException(`${location.code} has no returns zone bin to receive into`);
    const receiptNo = await nextDocNo(m, 'return_receipt_no_seq', 'RR', location.code);
    const [row] = await m.query(
      `INSERT INTO wms.return_receipts (organisation_id, receipt_no, location_id, source_kind, expected_return_id,
          oms_return_id, oms_shipment_id, order_id, awb, exception, exception_reason, returns_bin_id, notes,
          client_event_id, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15) RETURNING id`,
      [
        ctx.organisationId,
        receiptNo,
        dto.locationId,
        sourceKind,
        expected?.id ?? null,
        expected?.oms_return_id ?? null,
        expected?.oms_shipment_id ?? null,
        expected?.order_id ?? dto.orderId ?? null,
        expected?.awb ?? dto.awb ?? (expected ? null : (dto.code ?? null)),
        sourceKind === 'unexpected',
        sourceKind === 'unexpected' ? 'No expected return matched this parcel' : null,
        returnsBin.binId,
        dto.notes ?? null,
        dto.clientEventId ?? null,
        ctx.actor.userId,
      ],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: dto.locationId,
      action: 'return_receipt.created',
      subjectKind: 'return_receipt',
      subjectId: row.id,
      actorUserId: ctx.actor.userId,
      after: { receiptNo, sourceKind, expectedReturnId: expected?.id ?? null },
    });
    return row.id as string;
  }

  private async addItemIn(
    m: EntityManager,
    ctx: Ctx,
    id: string,
    dto: AddReturnItemDto,
  ): Promise<string> {
    const r = await this.lock(m, ctx, id);
    if (r.status !== 'open') throw new WmsError('INVALID_STATUS', `${r.receipt_no} is ${r.status}`);
    let skuId = dto.skuId ?? null;
    let qty = dto.qty;
    if (!skuId && dto.barcode) {
      const [hit] = await m.query(
        `SELECT sku_id, qty_per FROM wms.sku_barcodes WHERE organisation_id = $1 AND barcode = $2`,
        [ctx.organisationId, dto.barcode],
      );
      if (!hit) throw new NotFoundException(`Barcode ${dto.barcode} is not on any SKU`);
      skuId = hit.sku_id;
      qty = dto.qty * Number(hit.qty_per ?? 1);
    }
    if (!skuId) throw new BadRequestException('Scan a barcode or choose a SKU');
    const [sku] = await m.query(
      `SELECT id, code, is_batch_tracked, is_expiry_tracked, standard_cost_paise FROM wms.skus
        WHERE id = $1 AND organisation_id = $2`,
      [skuId, ctx.organisationId],
    );
    if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);
    const expectedLines = await this.expectedLines(m, r);
    const unexpected = isUnexpectedSku(expectedLines, sku.id);
    const batchId = dto.missing ? null : await this.resolveBatch(m, ctx, r, sku, dto);
    const cost = await this.originalCost(m, ctx, r, sku, batchId);
    const [row] = await m.query(
      `INSERT INTO wms.return_receipt_items (organisation_id, receipt_id, order_line_id, sku_id, batch_id, qty, missing,
          unexpected, grade, disposition, reason_code, unit_cost_paise, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        ctx.organisationId,
        id,
        dto.orderLineId ?? expectedLines.find((l) => l.skuId === sku.id)?.orderLineId ?? null,
        sku.id,
        batchId,
        qty,
        dto.missing ?? false,
        unexpected,
        dto.missing ? 'D' : null,
        dto.missing ? 'claim' : null,
        dto.reasonCode ?? null,
        cost,
        dto.note ?? null,
      ],
    );
    if (unexpected && !r.exception)
      await m.query(
        `UPDATE wms.return_receipts SET exception = true, exception_reason = coalesce(exception_reason, $2) WHERE id = $1`,
        [id, `${sku.code} is not on this return (wrong item)`],
      );
    await this.touch(m, ctx, id);
    return row.id as string;
  }

  private async receiveIn(m: EntityManager, ctx: Ctx, id: string, clientEventId?: string) {
    const r = await this.lock(m, ctx, id);
    if (r.status !== 'open') throw new WmsError('INVALID_STATUS', `${r.receipt_no} is ${r.status}`);
    const expectedLines = await this.expectedLines(m, r);
    let items = await this.items(m, id);
    // Expected units nobody scanned are missing (grade D → claim).
    for (const gap of shortfall(
      expectedLines,
      items.map((i) => ({
        orderLineId: i.order_line_id,
        skuId: i.sku_id,
        qty: Number(i.qty),
        missing: i.missing,
      })),
    ))
      await m.query(
        `INSERT INTO wms.return_receipt_items (organisation_id, receipt_id, order_line_id, sku_id, qty, missing, grade,
            disposition, note)
         VALUES ($1, $2, $3, $4, $5, true, 'D', 'claim', 'Expected but not in the parcel')`,
        [ctx.organisationId, id, gap.orderLineId, gap.skuId, gap.qty],
      );
    items = await this.items(m, id);
    if (items.length === 0) throw new BadRequestException(`${r.receipt_no} has no items`);
    const physical = items.filter((i) => !i.missing);
    let postingId: string | null = null;
    if (physical.length) {
      const posting = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: r.location_id,
          reasonCode: 'return_receipt',
          documentKind: 'return_receipt',
          documentId: r.receipt_no,
          actorUserId: ctx.actor.userId,
          clientEventId: clientEventId ?? `return-receipt:${id}`,
          lines: physical.map((i): LedgerLine => ({
            skuId: i.sku_id,
            batchId: i.batch_id,
            toBinId: r.returns_bin_id,
            toState: 'returned',
            qty: Number(i.qty),
            unitCostPaise: i.unit_cost_paise,
            documentLineId: i.id,
          })),
        },
        m,
      );
      postingId = posting.postingId;
    }
    const [{ received_at }] = updatedRows<{ received_at: Date }>(
      await m.query(
        `UPDATE wms.return_receipts SET status = 'received', received_by = $2, received_at = now(), receipt_posting_id = $3,
                updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1 RETURNING received_at`,
        [id, ctx.actor.userId, postingId],
      ),
    );
    if (r.expected_return_id)
      await m.query(
        `UPDATE wms.expected_returns SET status = 'received', updated_at = now(), version = version + 1 WHERE id = $1`,
        [r.expected_return_id],
      );
    const payload: WmsReturnReceivedPayload = {
      receiptId: id,
      receiptNo: r.receipt_no,
      locationId: r.location_id,
      sourceKind: r.source_kind,
      omsReturnId: r.oms_return_id,
      omsShipmentId: r.oms_shipment_id,
      orderId: r.order_id,
      awb: r.awb,
      receivedAt: new Date(received_at).toISOString(),
      items: items.map((i) => ({
        itemId: i.id,
        orderLineId: i.order_line_id,
        skuId: i.sku_id,
        batchId: i.batch_id,
        qty: Number(i.qty),
        missing: i.missing,
      })),
    };
    await this.outbox.enqueue(m, {
      organisationId: ctx.organisationId,
      eventType: r.source_kind === 'rto' ? 'wms.rto.received' : 'wms.return.received',
      aggregateKind: 'return_receipt',
      aggregateId: id,
      payload: payload as unknown as Record<string, unknown>,
    });
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: r.location_id,
      action: 'return_receipt.received',
      subjectKind: 'return_receipt',
      subjectId: id,
      actorUserId: ctx.actor.userId,
      after: { items: items.length, missing: items.filter((i) => i.missing).length, postingId },
    });
  }

  private async gradeIn(m: EntityManager, ctx: Ctx, id: string, dto: GradeReceiptDto) {
    const r = await this.lock(m, ctx, id);
    if (r.status !== 'received')
      throw new WmsError(
        'INVALID_STATUS',
        r.status === 'open'
          ? `${r.receipt_no} must be received before grading`
          : `${r.receipt_no} is ${r.status}`,
      );
    const items = new Map((await this.items(m, id)).map((i) => [i.id, i]));
    for (const g of dto.items) {
      const item = items.get(g.itemId);
      if (!item) throw new NotFoundException(`Item ${g.itemId} is not on ${r.receipt_no}`);
      if (item.missing && g.grade !== 'D')
        throw new BadRequestException('A missing unit can only be graded D (claim)');
      const photos = g.photoFileIds ?? item.photo_file_ids ?? [];
      if (photoRequired(g.grade) && photos.length === 0)
        throw new WmsError('PHOTO_REQUIRED', `Grade ${g.grade} needs at least one photo`);
      await assertFiles(m, ctx.organisationId, photos);
      if (g.toBinId) {
        const [bin] = await m.query(`SELECT id FROM wms.bins WHERE id = $1 AND location_id = $2`, [
          g.toBinId,
          r.location_id,
        ]);
        if (!bin) throw new NotFoundException(`Bin ${g.toBinId} is not at this warehouse`);
      }
      const plan = dispositionFor(g.grade, {
        unexpectedReceipt: r.source_kind === 'unexpected',
        missing: item.missing,
      });
      await m.query(
        `UPDATE wms.return_receipt_items SET grade = $2, disposition = $3, reason_code = coalesce($4, reason_code),
                photo_file_ids = $5, to_bin_id = $6, note = coalesce($7, note), graded_by = $8, graded_at = now(),
                updated_at = now(), version = version + 1
          WHERE id = $1`,
        [
          item.id,
          g.grade,
          plan.disposition,
          g.reasonCode ?? null,
          photos,
          plan.toState ? (g.toBinId ?? null) : null,
          g.note ?? null,
          ctx.actor.userId,
        ],
      );
    }
    await this.touch(m, ctx, id);
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: r.location_id,
      action: 'return_receipt.graded_items',
      subjectKind: 'return_receipt',
      subjectId: id,
      actorUserId: ctx.actor.userId,
      after: { items: dto.items.map((g) => ({ itemId: g.itemId, grade: g.grade })) },
    });
  }

  private async postIn(m: EntityManager, ctx: Ctx, id: string, clientEventId?: string) {
    const r = await this.lock(m, ctx, id);
    if (r.status !== 'received')
      throw new WmsError('INVALID_STATUS', `${r.receipt_no} is ${r.status}`);
    const items = await this.items(m, id);
    const ungraded = items.filter((i) => !i.grade);
    if (ungraded.length)
      throw new WmsError(
        'GRADE_REQUIRED',
        `${ungraded.length} item(s) on ${r.receipt_no} still need a grade`,
      );
    for (const i of items)
      if (photoRequired(i.grade!) && (i.photo_file_ids ?? []).length === 0)
        throw new WmsError('PHOTO_REQUIRED', `Grade ${i.grade} needs at least one photo`);
    const suggestions = await this.zoneSuggestions(m, r.location_id);
    const lines: LedgerLine[] = [];
    const restockMoves: { skuId: string; batchId: string | null; qty: number; target: string }[] =
      [];
    for (const i of items) {
      const plan = dispositionFor(i.grade!, {
        unexpectedReceipt: r.source_kind === 'unexpected',
        missing: i.missing,
      });
      if (!plan.toState) continue;
      const bin =
        i.to_bin_id ??
        (await this.suggestedBin(m, r.location_id, i.sku_id, plan.disposition, suggestions))
          ?.binId ??
        r.returns_bin_id!;
      await m.query(`UPDATE wms.return_receipt_items SET to_bin_id = $2 WHERE id = $1`, [
        i.id,
        bin,
      ]);
      if (plan.toState === 'returned' && bin === r.returns_bin_id) continue;
      lines.push({
        skuId: i.sku_id,
        batchId: i.batch_id,
        fromBinId: r.returns_bin_id,
        fromState: 'returned',
        toBinId: bin,
        toState: plan.toState,
        qty: Number(i.qty),
        documentLineId: i.id,
        note: `grade ${i.grade}`,
      });
      // Restocked into the (non-sellable) returns zone: put it away to a pick face later.
      if (plan.disposition === 'restock' && bin === r.returns_bin_id) {
        const target = await this.restockBin(m, r.location_id, i.sku_id);
        if (target && target.binId !== bin)
          restockMoves.push({
            skuId: i.sku_id,
            batchId: i.batch_id,
            qty: Number(i.qty),
            target: target.binId,
          });
      }
    }
    let postingId: string | null = null;
    if (lines.length) {
      const posting = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: r.location_id,
          reasonCode: 'grade',
          documentKind: 'return_receipt',
          documentId: r.receipt_no,
          actorUserId: ctx.actor.userId,
          clientEventId: clientEventId ?? `return-grade:${id}`,
          lines,
          forceCapacity: { reason: 'Return disposition' },
        },
        m,
      );
      postingId = posting.postingId;
    }
    for (const mv of restockMoves)
      await this.moves.insert(m, ctx, {
        locationId: r.location_id,
        skuId: mv.skuId,
        batchId: mv.batchId,
        fromBinId: r.returns_bin_id!,
        toBinId: mv.target,
        qty: mv.qty,
        source: 'returns',
        note: `Put away grade A return from ${r.receipt_no}`,
      });
    await m.query(
      `UPDATE wms.return_receipts SET status = 'graded', graded_by = $2, graded_at = now(), grade_posting_id = $3,
              updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [id, ctx.actor.userId, postingId],
    );
    const graded = await this.items(m, id);
    const payload: WmsReturnGradedPayload = {
      receiptId: id,
      receiptNo: r.receipt_no,
      locationId: r.location_id,
      sourceKind: r.source_kind,
      omsReturnId: r.oms_return_id,
      omsShipmentId: r.oms_shipment_id,
      orderId: r.order_id,
      awb: r.awb,
      exception: r.exception,
      items: graded.map((i) => ({
        itemId: i.id,
        orderLineId: i.order_line_id,
        skuId: i.sku_id,
        batchId: i.batch_id,
        qty: Number(i.qty),
        grade: i.grade,
        disposition: i.disposition!,
        reasonCode: i.reason_code,
        photoFileIds: i.photo_file_ids ?? [],
        unitCostPaise: i.unit_cost_paise,
      })),
    };
    await this.outbox.enqueue(m, {
      organisationId: ctx.organisationId,
      eventType: 'wms.return.graded',
      aggregateKind: 'return_receipt',
      aggregateId: id,
      payload: payload as unknown as Record<string, unknown>,
    });
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: r.location_id,
      action: 'return_receipt.posted',
      subjectKind: 'return_receipt',
      subjectId: id,
      actorUserId: ctx.actor.userId,
      after: { postingId, restockMoves: restockMoves.length },
    });
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<ReceiptRow> {
    const [r]: ReceiptRow[] = await m.query(
      `SELECT * FROM wms.return_receipts WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!r) throw new NotFoundException(`Return receipt ${id} not found`);
    assertLocationInScope(ctx, r.location_id);
    return r;
  }

  private async touch(m: EntityManager, ctx: Ctx, id: string) {
    await m.query(
      `UPDATE wms.return_receipts SET updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [id, ctx.actor.userId],
    );
  }

  private async items(m: EntityManager, id: string): Promise<ItemRow[]> {
    return m.query(
      `SELECT id, order_line_id, sku_id, batch_id, qty::float AS qty, missing, unexpected, grade, reason_code,
              photo_file_ids, disposition, to_bin_id, unit_cost_paise::text AS unit_cost_paise
         FROM wms.return_receipt_items WHERE receipt_id = $1 ORDER BY created_at, id`,
      [id],
    );
  }

  private async expectedLines(m: EntityManager, r: ReceiptRow) {
    if (!r.expected_return_id) return [];
    const [e] = await m.query(`SELECT lines FROM wms.expected_returns WHERE id = $1`, [
      r.expected_return_id,
    ]);
    return ((e?.lines ?? []) as { orderLineId: string | null; skuId: string; qty: number }[]).map(
      (l) => ({ orderLineId: l.orderLineId ?? null, skuId: l.skuId, qty: Number(l.qty) }),
    );
  }

  /**
   * Restocked units keep their original batch when known (the order's packed batch);
   * otherwise a new batch dated today with source `return` (task.md §7.8).
   */
  private async resolveBatch(
    m: EntityManager,
    ctx: Ctx,
    r: ReceiptRow,
    sku: { id: string; code: string; is_batch_tracked: boolean; is_expiry_tracked: boolean },
    dto: AddReturnItemDto,
  ): Promise<string | null> {
    if (dto.batchId) {
      const [b] = await m.query(`SELECT id FROM wms.batches WHERE id = $1 AND sku_id = $2`, [
        dto.batchId,
        sku.id,
      ]);
      if (!b) throw new BadRequestException(`Batch does not belong to ${sku.code}`);
      return b.id;
    }
    if (dto.batchNo) {
      const [b] = await m.query(
        `SELECT id FROM wms.batches WHERE organisation_id = $1 AND sku_id = $2 AND batch_no = $3`,
        [ctx.organisationId, sku.id, dto.batchNo],
      );
      if (b) return b.id;
      return this.newReturnBatch(m, ctx, r, sku, dto.batchNo, dto.expiresOn);
    }
    if (r.order_id) {
      const [packed] = await m.query(
        `SELECT pi.batch_id FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
          WHERE p.organisation_id = $1 AND p.order_id = $2 AND pi.sku_id = $3 AND pi.batch_id IS NOT NULL
          ORDER BY pi.created_at LIMIT 1`,
        [ctx.organisationId, r.order_id, sku.id],
      );
      if (packed) return packed.batch_id;
    }
    if (!sku.is_batch_tracked) return null;
    return this.newReturnBatch(m, ctx, r, sku, returnBatchNo(new Date()), dto.expiresOn);
  }

  private async newReturnBatch(
    m: EntityManager,
    ctx: Ctx,
    r: ReceiptRow,
    sku: { id: string; code: string; is_expiry_tracked: boolean },
    batchNo: string,
    expiresOn?: string,
  ): Promise<string> {
    if (sku.is_expiry_tracked && !expiresOn) {
      const [b] = await m.query(
        `SELECT id FROM wms.batches WHERE organisation_id = $1 AND sku_id = $2 AND batch_no = $3`,
        [ctx.organisationId, sku.id, batchNo],
      );
      if (b) return b.id;
      throw new WmsError(
        'EXPIRY_REQUIRED',
        `${sku.code} tracks expiry: enter the batch or expiry printed on the unit`,
      );
    }
    const [b] = await m.query(
      `INSERT INTO wms.batches (organisation_id, sku_id, batch_no, expires_on, received_on, source_kind, created_by, updated_by)
       VALUES ($1, $2, $3, $4, current_date, 'return', $5, $5)
       ON CONFLICT ON CONSTRAINT uq_wms_batches DO UPDATE SET updated_at = wms.batches.updated_at RETURNING id`,
      [ctx.organisationId, sku.id, batchNo, expiresOn ?? null, ctx.actor.userId],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: r.location_id,
      action: 'batch.created',
      subjectKind: 'batch',
      subjectId: b.id,
      actorUserId: ctx.actor.userId,
      after: { batchNo, source: 'return', receiptNo: r.receipt_no },
    });
    return b.id;
  }

  /** Original cost: what the dispatch of this order consumed, else batch, else standard. */
  private async originalCost(
    m: EntityManager,
    ctx: Ctx,
    r: ReceiptRow,
    sku: { id: string; standard_cost_paise: string | null },
    batchId: string | null,
  ): Promise<string | null> {
    if (r.order_id) {
      const [row] = await m.query(
        `SELECT l.unit_cost_paise::text AS cost FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
           JOIN wms.stock_ledger l ON l.document_line_id = pi.id::text AND l.reason_code = 'dispatch'
          WHERE p.organisation_id = $1 AND p.order_id = $2 AND pi.sku_id = $3 AND l.unit_cost_paise IS NOT NULL
          LIMIT 1`,
        [ctx.organisationId, r.order_id, sku.id],
      );
      if (row?.cost) return row.cost;
    }
    if (batchId) {
      const [b] = await m.query(
        `SELECT unit_cost_paise::text AS cost FROM wms.batches WHERE id = $1`,
        [batchId],
      );
      if (b?.cost) return b.cost;
    }
    return sku.standard_cost_paise != null ? String(sku.standard_cost_paise) : null;
  }

  /** A sellable pick bin that already holds the SKU (most stock first). */
  async restockBin(m: EntityManager, locationId: string, skuId: string): Promise<BinRef> {
    const [row] = await m.query(
      `SELECT b.id AS "binId", b.code AS "binCode" FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
         JOIN wms.zones z ON z.id = b.zone_id
        WHERE i.location_id = $1 AND i.sku_id = $2 AND i.state = 'available' AND b.is_pickable AND b.status = 'active'
          AND z.is_sellable_zone AND z.status = 'active'
        ORDER BY i.qty DESC, b.pick_sequence LIMIT 1`,
      [locationId, skuId],
    );
    return row ?? null;
  }

  private async suggestedBin(
    m: EntityManager,
    locationId: string,
    skuId: string,
    disposition: WmsReturnDisposition,
    zones: { returns: BinRef; refurbish: BinRef; damaged: BinRef; quarantine: BinRef },
  ): Promise<BinRef> {
    switch (disposition) {
      case 'restock':
        return (await this.restockBin(m, locationId, skuId)) ?? zones.returns;
      case 'refurbish':
        return zones.refurbish ?? zones.returns;
      case 'damaged':
        return zones.damaged ?? zones.returns;
      case 'quarantine':
        return zones.quarantine ?? zones.returns;
      default:
        return null;
    }
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
