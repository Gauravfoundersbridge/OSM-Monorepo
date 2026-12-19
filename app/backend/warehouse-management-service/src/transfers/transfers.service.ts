import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { nextDocNo, nextSeq } from '../common/document-no';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  scopedLocations,
  systemCtx,
} from '../common/request-context';
import { FilesService } from '../files/files.service';
import { ExpectationsService } from '../inbound/expectations.service';
import { GrnsService } from '../inbound/grns.service';
import { allocate } from '../inventory/allocation/fefo';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { loadLocation, userName } from '../inventory/operations/ops-support';
import { asCandidates, loadPickCandidates } from '../outbound/outbound-support';
import { transferChallanPdf } from './challan';
import { OutboxService } from '../outbox/outbox.service';
import {
  approvalNeeded,
  challanNo,
  expectedArrival,
  ewayBillNeeded,
  isOverdue,
  spreadReceipt,
} from './transfer-rules';
import {
  inTransitLocation,
  loadPicks,
  receiveFromTransit,
  TransferRow,
  transferPayload,
} from './transit';
import {
  CreateTransferDto,
  DispatchTransferDto,
  DisputeTransferDto,
  ListTransfersQuery,
  ReceiveTransferDto,
  ResolveTransferDto,
  TransferLineDto,
  UpdateTransferDto,
} from './transfers.dto';

const OVERDUE_SQL = `(t.status IN ('dispatched', 'in_transit') AND t.dispatched_at
  + make_interval(days => t.expected_days + 3) < now())`;

const COLUMNS = `t.id, t.stn_no AS "stnNo", t.from_location_id AS "fromLocationId", fl.code AS "fromLocationCode",
  t.to_location_id AS "toLocationId", tl.code AS "toLocationCode", tl.kind AS "toLocationKind", t.status,
  t.expected_days AS "expectedDays", t.expected_arrival_on::text AS "expectedArrivalOn", t.value_paise::text AS "valuePaise",
  t.approval_required AS "approvalRequired", t.approved_by AS "approvedBy", ${userName('t.approved_by')} AS "approvedByName",
  t.approved_at AS "approvedAt", t.challan_no AS "challanNo", t.challan_file_id AS "challanFileId",
  t.eway_bill_no AS "ewayBillNo", t.vehicle_no AS "vehicleNo", t.transporter_name AS "transporterName",
  t.dispatched_at AS "dispatchedAt", t.received_at AS "receivedAt", t.grn_id AS "grnId", g.grn_no AS "grnNo",
  (SELECT count(*)::int FROM wms.transfer_lines x WHERE x.transfer_id = t.id) AS "lineCount",
  (SELECT coalesce(sum(x.qty), 0)::float FROM wms.transfer_lines x WHERE x.transfer_id = t.id) AS "unitCount",
  (SELECT coalesce(sum(x.dispatched_qty), 0)::float FROM wms.transfer_lines x WHERE x.transfer_id = t.id) AS "dispatchedUnits",
  (SELECT coalesce(sum(x.received_qty), 0)::float FROM wms.transfer_lines x WHERE x.transfer_id = t.id) AS "receivedUnits",
  (SELECT coalesce(sum(x.dispatched_qty - x.received_qty), 0)::float FROM wms.transfer_lines x
     WHERE x.transfer_id = t.id AND t.status IN ('received', 'disputed', 'closed')) AS "discrepancyUnits",
  ${OVERDUE_SQL} AS overdue, t.in_transit_alert_at AS "inTransitAlertAt", t.dispute_reason AS "disputeReason",
  t.dispute_note AS "disputeNote", t.resolution, t.resolved_at AS "resolvedAt", t.notes, t.created_at AS "createdAt",
  ${userName('t.created_by')} AS "createdByName", t.version`;
const FROM = `FROM wms.transfers t JOIN wms.locations fl ON fl.id = t.from_location_id
  JOIN wms.locations tl ON tl.id = t.to_location_id LEFT JOIN wms.grns g ON g.id = t.grn_id`;

/**
 * Stock transfers between locations (task.md §7.8, P9-BE-03). STN draft → approval (value
 * above the source's threshold needs `wms.transfers.approve`) → transfer wave (FEFO pins
 * stock at the source) → dispatch (stock leaves the source, `transfer_out`, and sits as
 * `dispatched` at IN-TRANSIT, owned by the source; Books stub gives the delivery challan and
 * e-way bill) → receipt via a GRN at a warehouse (`transfer_in`, then put-away) or straight
 * in at an owned-not-controlled location → closed, or received short → dispute → resolved
 * by writing off at the source (lost in transit) or finding it at the destination.
 * In transit beyond expected days + 3 raises `wms.transfer.in_transit_alert`.
 */
@Injectable()
export class TransfersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TransfersService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly expectations: ExpectationsService,
    private readonly grns: GrnsService,
    private readonly files: FilesService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(
      () => void this.raiseAlerts(null).catch((e) => this.logger.error(e)),
      60 * 60_000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------------------------------------------------------------- reads
  async list(ctx: Ctx, query: ListTransfersQuery) {
    const parsed = parseListQuery(
      query,
      ['created_at', 'stn_no', 'status', 'dispatched_at'] as const,
      'DESC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const scope = query.location_id ? [query.location_id] : scopedLocations(ctx);
    const params: unknown[] = [ctx.organisationId, scope];
    const side =
      query.direction === 'outgoing'
        ? 't.from_location_id = ANY($2)'
        : query.direction === 'incoming'
          ? 't.to_location_id = ANY($2)'
          : '(t.from_location_id = ANY($2) OR t.to_location_id = ANY($2))';
    const where = ['t.organisation_id = $1', `($2::uuid[] IS NULL OR ${side})`];
    if (query.status) {
      params.push(query.status);
      where.push(`t.status = $${params.length}`);
    }
    if (query.overdue === 'true') where.push(OVERDUE_SQL);
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(
        `(t.stn_no ILIKE $${params.length} OR t.challan_no ILIKE $${params.length} OR t.vehicle_no ILIKE $${params.length})`,
      );
    }
    const from = `${FROM} WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = {
      created_at: 't.created_at',
      stn_no: 't.stn_no',
      status: 't.status',
      dispatched_at: 't.dispatched_at',
    }[parsed.sort.field];
    const rows = await this.dataSource.query(
      `SELECT ${COLUMNS} ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, t.id
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string, m: EntityManager = this.dataSource.manager) {
    const [t] = await m.query(
      `SELECT ${COLUMNS} ${FROM} WHERE t.id = $1 AND t.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!t) throw new NotFoundException(`Transfer ${id} not found`);
    this.assertVisible(ctx, t.fromLocationId, t.toLocationId);
    const lines = await m.query(
      `SELECT l.id, l.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", l.batch_id AS "batchId",
              bt.batch_no AS "batchNo", l.qty::float AS qty, l.dispatched_qty::float AS "dispatchedQty",
              l.received_qty::float AS "receivedQty", l.unit_cost_paise::text AS "unitCostPaise",
              coalesce((SELECT json_agg(json_build_object('id', p.id, 'binId', p.bin_id, 'binCode', b.code,
                        'batchId', p.batch_id, 'batchNo', pb.batch_no, 'expiresOn', pb.expires_on,
                        'qty', p.qty::float, 'receivedQty', p.received_qty::float) ORDER BY b.code)
                 FROM wms.transfer_picks p LEFT JOIN wms.bins b ON b.id = p.bin_id
                 LEFT JOIN wms.batches pb ON pb.id = p.batch_id WHERE p.line_id = l.id), '[]') AS picks
         FROM wms.transfer_lines l JOIN wms.skus s ON s.id = l.sku_id LEFT JOIN wms.batches bt ON bt.id = l.batch_id
        WHERE l.transfer_id = $1 ORDER BY l.line_no`,
      [id],
    );
    const history = await m.query(
      `SELECT action, ${userName('actor_user_id')} AS "actorName", occurred_at AS "occurredAt", reason
         FROM wms.audit_entries WHERE organisation_id = $1 AND subject_kind = 'transfer' AND subject_id = $2
        ORDER BY occurred_at`,
      [ctx.organisationId, id],
    );
    return { ...t, lines, history };
  }

  // ---------------------------------------------------------------- writes
  async create(ctx: Ctx, dto: CreateTransferDto) {
    assertLocationInScope(ctx, dto.fromLocationId);
    return this.dataSource.transaction(async (m) => {
      const from = await loadLocation(m, ctx.organisationId, dto.fromLocationId);
      const to = await loadLocation(m, ctx.organisationId, dto.toLocationId);
      if (from.kind !== 'warehouse')
        throw new BadRequestException('Transfers leave from a warehouse');
      if (to.kind === 'in_transit' || from.id === to.id)
        throw new BadRequestException(
          'Choose another warehouse or a marketplace FC as destination',
        );
      if (to.status === 'archived') throw new BadRequestException(`${to.code} is archived`);
      const stnNo = await nextDocNo(m, 'stn_no_seq', 'STN', from.code);
      const [row] = await m.query(
        `INSERT INTO wms.transfers (organisation_id, stn_no, from_location_id, to_location_id, expected_days, notes,
            created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
        [
          ctx.organisationId,
          stnNo,
          from.id,
          to.id,
          dto.expectedDays ?? 3,
          dto.notes ?? null,
          ctx.actor.userId,
        ],
      );
      await this.writeLines(m, ctx, row.id, from.id, dto.lines);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: from.id,
        action: 'transfer.created',
        subjectKind: 'transfer',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: { stnNo, to: to.code, lines: dto.lines.length },
      });
      return this.get(ctx, row.id, m);
    });
  }

  async update(ctx: Ctx, id: string, dto: UpdateTransferDto) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      assertVersion(t.version, dto.version, t.stn_no);
      if (t.status !== 'draft')
        throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}: only drafts change`);
      if (dto.lines) {
        await m.query(`DELETE FROM wms.transfer_lines WHERE transfer_id = $1`, [id]);
        await this.writeLines(m, ctx, id, t.from_location_id, dto.lines);
      }
      await m.query(
        `UPDATE wms.transfers SET expected_days = coalesce($2, expected_days), notes = coalesce($3, notes),
                updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, dto.expectedDays ?? null, dto.notes ?? null, ctx.actor.userId],
      );
      return this.get(ctx, id, m);
    });
  }

  async approve(ctx: Ctx, id: string, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      assertLocationInScope(ctx, t.from_location_id);
      if (t.status !== 'draft') throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}`);
      const value = await this.revalue(m, t);
      const [p] = await m.query(
        `SELECT transfer_approval_paise::float AS threshold FROM wms.warehouse_profiles WHERE location_id = $1`,
        [t.from_location_id],
      );
      const needed = approvalNeeded(value, p?.threshold ?? 5_000_000);
      if (needed && !ctx.actor.permissions.includes('wms.transfers.approve'))
        throw new WmsError(
          'TRANSFER_APPROVAL_REQUIRED',
          `${t.stn_no} is worth ₹${(value / 100).toFixed(2)}, above the transfer threshold: a Manager must approve it`,
        );
      const [approval] = await m.query(
        `INSERT INTO wms.approvals (organisation_id, location_id, subject_kind, subject_id, required_permission,
            amount_paise, status, requested_by, decided_by, decided_at, note, created_by, updated_by)
         VALUES ($1, $2, 'transfer', $3, $4, $5, 'approved', $6, $6, now(), $7, $6, $6) RETURNING id`,
        [
          ctx.organisationId,
          t.from_location_id,
          id,
          needed ? 'wms.transfers.approve' : 'wms.transfers.create',
          value,
          ctx.actor.userId,
          note ?? null,
        ],
      );
      await m.query(
        `UPDATE wms.transfers SET status = 'approved', value_paise = $2, approval_required = $3, approval_id = $4,
                approved_by = $5, approved_at = now(), updated_by = $5, updated_at = now(), version = version + 1
          WHERE id = $1`,
        [id, value, needed, approval.id, ctx.actor.userId],
      );
      await this.announce(m, ctx, id, 'wms.transfer.approved');
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.from_location_id,
        action: 'transfer.approved',
        subjectKind: 'transfer',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: note ?? null,
        after: { valuePaise: String(value), approvalRequired: needed },
      });
      return this.get(ctx, id, m);
    });
  }

  /** Transfer wave: FEFO (FIFO for non-expiry SKUs) allocation pinned at the source. */
  async pick(ctx: Ctx, id: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      await this.pickIn(m, ctx, t);
      return this.get(ctx, id, m);
    });
  }

  async dispatch(ctx: Ctx, id: string, dto: DispatchTransferDto) {
    const done = await this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      assertLocationInScope(ctx, t.from_location_id);
      if (dto.clientEventId && t.status === 'in_transit') return null;
      if (t.status === 'approved') await this.pickIn(m, ctx, t);
      if (t.status !== 'picking')
        throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}`);
      const picks = await loadPicks(m, id);
      const source = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: t.from_location_id,
          reasonCode: 'transfer_out',
          documentKind: 'stn',
          documentId: t.stn_no,
          actorUserId: ctx.actor.userId,
          clientEventId: dto.clientEventId ? `${dto.clientEventId}:source` : `stn-out:${id}`,
          lines: picks.map((p): LedgerLine => ({
            skuId: p.sku_id,
            batchId: p.batch_id,
            fromBinId: p.bin_id,
            fromState: 'reserved',
            qty: p.qty,
            documentLineId: p.id,
          })),
        },
        m,
      );
      // FIFO cost each pick carried out of the source (stamped by the ledger).
      const costs: { line: string; cost: string | null }[] = await m.query(
        `SELECT document_line_id AS line, unit_cost_paise::text AS cost FROM wms.stock_ledger
          WHERE posting_id = $1`,
        [source.postingId],
      );
      const costOf = new Map(costs.map((c) => [c.line, c.cost]));
      const transit = await inTransitLocation(m, ctx.organisationId);
      await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: transit,
          reasonCode: 'transfer_out',
          documentKind: 'stn',
          documentId: t.stn_no,
          actorUserId: ctx.actor.userId,
          clientEventId: dto.clientEventId ? `${dto.clientEventId}:transit` : `stn-transit:${id}`,
          lines: picks.map((p): LedgerLine => ({
            skuId: p.sku_id,
            batchId: p.batch_id,
            toState: 'dispatched',
            qty: p.qty,
            unitCostPaise: costOf.get(p.id) ?? null,
            documentLineId: p.id,
          })),
        },
        m,
      );
      let value = 0;
      for (const p of picks) {
        const cost = costOf.get(p.id) ?? null;
        value += p.qty * Number(cost ?? 0);
        await m.query(
          `UPDATE wms.transfer_picks SET dispatched_qty = qty, unit_cost_paise = $2, updated_at = now() WHERE id = $1`,
          [p.id, cost],
        );
        if (p.reservation_id)
          await m.query(
            `UPDATE wms.reservations SET status = 'consumed', picked_qty = qty, updated_by = $2, updated_at = now(),
                    version = version + 1 WHERE id = $1`,
            [p.reservation_id, ctx.actor.userId],
          );
      }
      await m.query(
        `UPDATE wms.transfer_lines l SET dispatched_qty = x.qty,
                unit_cost_paise = CASE WHEN x.qty > 0 THEN round(x.value / x.qty) END, updated_at = now()
           FROM (SELECT line_id, sum(dispatched_qty) AS qty, sum(dispatched_qty * coalesce(unit_cost_paise, 0)) AS value
                   FROM wms.transfer_picks WHERE transfer_id = $1 GROUP BY line_id) x
          WHERE l.id = x.line_id`,
        [id],
      );
      // Books stub (P5 / P7 style): delivery challan always, e-way bill above ₹50,000.
      const [from] = await m.query(`SELECT code, name FROM wms.locations WHERE id = $1`, [
        t.from_location_id,
      ]);
      const challan = challanNo(Number(await nextSeq(m, 'challan_stub_seq')), from.code);
      const eway = ewayBillNeeded(value) ? await nextSeq(m, 'eway_stub_seq') : null;
      const dispatchedAt = new Date();
      let expectationId: string | null = null;
      const [to] = await m.query(`SELECT code, kind FROM wms.locations WHERE id = $1`, [
        t.to_location_id,
      ]);
      if (to.kind === 'warehouse') {
        const lines: { sku_id: string; qty: number; cost: string | null; batched: boolean }[] =
          await m.query(
            `SELECT l.sku_id, sum(l.dispatched_qty)::float AS qty,
                    round(sum(l.dispatched_qty * coalesce(l.unit_cost_paise, 0)) / nullif(sum(l.dispatched_qty), 0))::text AS cost,
                    bool_or(s.is_batch_tracked) AS batched
               FROM wms.transfer_lines l JOIN wms.skus s ON s.id = l.sku_id
              WHERE l.transfer_id = $1 AND l.dispatched_qty > 0 GROUP BY l.sku_id`,
            [id],
          );
        const created = await this.expectations.insert(
          m,
          { ...ctx, actor: { ...ctx.actor, locationIds: null } },
          {
            locationId: t.to_location_id,
            kind: 'transfer',
            referenceNo: t.stn_no,
            vendorName: `Transfer from ${from.code}`,
            expectedOn: expectedArrival(dispatchedAt, t.expected_days),
            notes: `Challan ${challan}${eway ? ` · e-way bill ${eway}` : ''}`,
            lines: lines.map((l) => ({
              skuId: l.sku_id,
              expectedQty: l.qty,
              unitCostPaise: l.cost ?? undefined,
              batchRequired: l.batched,
            })),
          },
          { kind: 'transfer', id },
        );
        expectationId = created.id;
      }
      await m.query(
        `UPDATE wms.transfers SET status = 'in_transit', value_paise = $2, challan_no = $3, eway_bill_no = $4,
                vehicle_no = $5, transporter_name = $6, dispatched_by = $7, dispatched_at = $8,
                expected_arrival_on = $9, expectation_id = $10, client_event_id = $11, updated_by = $7,
                updated_at = now(), version = version + 1
          WHERE id = $1`,
        [
          id,
          Math.round(value),
          challan,
          eway,
          dto.vehicleNo,
          dto.transporterName ?? null,
          ctx.actor.userId,
          dispatchedAt,
          expectedArrival(dispatchedAt, t.expected_days),
          expectationId,
          dto.clientEventId ?? null,
        ],
      );
      await this.announce(m, ctx, id, 'wms.transfer.dispatched');
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.from_location_id,
        action: 'transfer.dispatched',
        subjectKind: 'transfer',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: {
          challanNo: challan,
          ewayBillNo: eway,
          vehicleNo: dto.vehicleNo,
          valuePaise: String(Math.round(value)),
        },
      });
      return { fromCode: from.code, fromName: from.name, toCode: to.code, challan, eway };
    });
    if (done) await this.attachChallan(ctx, id, done);
    return this.get(ctx, id);
  }

  /**
   * Receipt. Warehouse destination: a GRN of kind `transfer` is opened on the expected receipt,
   * counted per batch and posted (its booking takes the units out of IN-TRANSIT; put-away
   * tasks follow). Owned-not-controlled destination: booked straight in (no bins).
   */
  async receive(ctx: Ctx, id: string, dto: ReceiveTransferDto) {
    const [head] = await this.dataSource.query(
      `SELECT t.*, l.kind AS to_kind FROM wms.transfers t JOIN wms.locations l ON l.id = t.to_location_id
        WHERE t.id = $1 AND t.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!head) throw new NotFoundException(`Transfer ${id} not found`);
    assertLocationInScope(ctx, head.to_location_id);
    if (dto.clientEventId && head.client_event_id === dto.clientEventId) return this.get(ctx, id);
    if (head.status !== 'in_transit')
      throw new WmsError('INVALID_STATUS', `${head.stn_no} is ${head.status}, not in transit`);
    const lines: { id: string; sku_id: string; batch_id: string | null }[] =
      await this.dataSource.query(
        `SELECT id, sku_id, batch_id FROM wms.transfer_lines WHERE transfer_id = $1`,
        [id],
      );
    const byLine = new Map(lines.map((l) => [l.id, l]));
    for (const l of dto.lines)
      if (!byLine.has(l.lineId))
        throw new NotFoundException(`Line ${l.lineId} is not on ${head.stn_no}`);

    if (head.to_kind !== 'warehouse') {
      await this.dataSource.transaction(async (m) => {
        const t = await this.lock(m, ctx, id);
        await receiveFromTransit(
          m,
          { ledger: this.ledger, outbox: this.outbox, audit: this.audit },
          ctx,
          {
            transfer: t,
            received: dto.lines.map((l) => ({
              skuId: byLine.get(l.lineId)!.sku_id,
              batchId: byLine.get(l.lineId)!.batch_id,
              qty: l.receivedQty,
            })),
            bookDestination: true,
            clientEventId: dto.clientEventId ?? null,
          },
        );
        if (dto.clientEventId)
          await m.query(`UPDATE wms.transfers SET client_event_id = $2 WHERE id = $1`, [
            id,
            dto.clientEventId,
          ]);
      });
      return this.get(ctx, id);
    }

    // Warehouse: per received line, spread over the dispatched batches (FEFO order of the picks).
    const picks: {
      line_id: string;
      batch_id: string | null;
      batch_no: string | null;
      expires_on: string | null;
      open: number;
      id: string;
    }[] = await this.dataSource.query(
      `SELECT p.id, p.line_id, p.batch_id, b.batch_no, b.expires_on::text AS expires_on,
                (p.dispatched_qty - p.received_qty - p.resolved_qty)::float AS open
           FROM wms.transfer_picks p LEFT JOIN wms.batches b ON b.id = p.batch_id
          WHERE p.transfer_id = $1 ORDER BY b.expires_on NULLS LAST, p.created_at`,
      [id],
    );
    const units: { skuId: string; qty: number; batchNo?: string; expiresOn?: string }[] = [];
    for (const l of dto.lines) {
      if (!(l.receivedQty > 0)) continue;
      const line = byLine.get(l.lineId)!;
      const mine = picks.filter((p) => p.line_id === l.lineId);
      const spread = spreadReceipt(
        mine.map((p) => ({ id: p.id, batchId: p.batch_id, open: p.open })),
        line.batch_id,
        l.receivedQty,
      );
      for (const take of spread.take) {
        const p = mine.find((x) => x.id === take.id)!;
        units.push({
          skuId: line.sku_id,
          qty: take.qty,
          batchNo: p.batch_no ?? undefined,
          expiresOn: p.expires_on ?? undefined,
        });
      }
      if (spread.excess > 0) {
        const last = mine[mine.length - 1];
        units.push({
          skuId: line.sku_id,
          qty: spread.excess,
          batchNo: last?.batch_no ?? undefined,
          expiresOn: last?.expires_on ?? undefined,
        });
      }
    }
    if (units.length === 0) {
      // Nothing arrived: record a zero receipt so the STN can be disputed.
      await this.dataSource.transaction(async (m) => {
        const t = await this.lock(m, ctx, id);
        await receiveFromTransit(
          m,
          { ledger: this.ledger, outbox: this.outbox, audit: this.audit },
          ctx,
          { transfer: t, received: [], bookDestination: false },
        );
      });
      return this.get(ctx, id);
    }
    const grn = await this.grns.create(ctx, {
      locationId: head.to_location_id,
      expectationId: head.expectation_id,
      receivingBinId: dto.receivingBinId,
      vehicleNo: head.vehicle_no ?? undefined,
      docketNo: head.challan_no ?? undefined,
      notes: `Transfer ${head.stn_no}`,
    });
    for (const u of units)
      await this.grns.addLine(ctx, grn.id, {
        skuId: u.skuId,
        qty: u.qty,
        batchNo: u.batchNo,
        expiresOn: u.expiresOn,
      });
    await this.grns.post(ctx, grn.id);
    if (dto.clientEventId)
      await this.dataSource.query(`UPDATE wms.transfers SET client_event_id = $2 WHERE id = $1`, [
        id,
        dto.clientEventId,
      ]);
    return this.get(ctx, id);
  }

  async dispute(ctx: Ctx, id: string, dto: DisputeTransferDto) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      this.assertVisible(ctx, t.from_location_id, t.to_location_id);
      if (!['received', 'in_transit'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}`);
      await m.query(
        `UPDATE wms.transfers SET status = 'disputed', dispute_reason = $2, dispute_note = $3, disputed_by = $4,
                disputed_at = now(), updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, dto.reason, dto.note ?? null, ctx.actor.userId],
      );
      await this.announce(m, ctx, id, 'wms.transfer.disputed');
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.to_location_id,
        action: 'transfer.disputed',
        subjectKind: 'transfer',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.reason,
        after: { note: dto.note ?? null },
      });
      return this.get(ctx, id, m);
    });
  }

  /**
   * Settles what is still in transit (with approval): written off at the source's charge
   * (lost in transit, ledger `adjust_count` at IN-TRANSIT) or found at the destination
   * (`transfer_in` into a bin there).
   */
  async resolve(ctx: Ctx, id: string, dto: ResolveTransferDto) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      this.assertVisible(ctx, t.from_location_id, t.to_location_id);
      if (!['disputed', 'received'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}`);
      const picks = (await loadPicks(m, id)).map((p) => ({
        ...p,
        open: Math.round((p.dispatched_qty - p.received_qty - p.resolved_qty) * 1000) / 1000,
      }));
      const openPicks = picks.filter((p) => p.open > 0);
      const transit = await inTransitLocation(m, ctx.organisationId);
      const [to] = await m.query(`SELECT kind FROM wms.locations WHERE id = $1`, [
        t.to_location_id,
      ]);
      if (openPicks.length) {
        const out = openPicks.map((p): LedgerLine => ({
          skuId: p.sku_id,
          batchId: p.batch_id,
          fromState: 'dispatched',
          qty: p.open,
          unitCostPaise: p.unit_cost_paise,
          documentLineId: p.id,
          note:
            dto.resolution === 'lost_in_transit'
              ? 'lost in transit (source)'
              : 'found at destination',
        }));
        await this.ledger.post(
          {
            organisationId: ctx.organisationId,
            locationId: transit,
            reasonCode: dto.resolution === 'lost_in_transit' ? 'adjust_count' : 'transfer_in',
            documentKind: 'stn',
            documentId: t.stn_no,
            actorUserId: ctx.actor.userId,
            lines: out,
          },
          m,
        );
        if (dto.resolution === 'found_at_destination') {
          if (to.kind === 'warehouse' && !dto.binId)
            throw new BadRequestException('Choose the destination bin where the units were found');
          await this.ledger.post(
            {
              organisationId: ctx.organisationId,
              locationId: t.to_location_id,
              reasonCode: 'transfer_in',
              documentKind: 'stn',
              documentId: t.stn_no,
              actorUserId: ctx.actor.userId,
              lines: openPicks.map((p): LedgerLine => ({
                skuId: p.sku_id,
                batchId: p.batch_id,
                toBinId: to.kind === 'warehouse' ? dto.binId : null,
                toState: 'available',
                qty: p.open,
                unitCostPaise: p.unit_cost_paise,
                documentLineId: p.id,
              })),
            },
            m,
          );
        }
        for (const p of openPicks)
          await m.query(
            dto.resolution === 'lost_in_transit'
              ? `UPDATE wms.transfer_picks SET resolved_qty = resolved_qty + $2, updated_at = now() WHERE id = $1`
              : `UPDATE wms.transfer_picks SET received_qty = received_qty + $2, updated_at = now() WHERE id = $1`,
            [p.id, p.open],
          );
        if (dto.resolution === 'found_at_destination')
          for (const p of openPicks)
            await m.query(
              `UPDATE wms.transfer_lines SET received_qty = received_qty + $2, updated_at = now() WHERE id = $1`,
              [p.line_id, p.open],
            );
      }
      const value = openPicks.reduce((s, p) => s + p.open * Number(p.unit_cost_paise ?? 0), 0);
      await m.query(
        `INSERT INTO wms.approvals (organisation_id, location_id, subject_kind, subject_id, required_permission,
            amount_paise, status, requested_by, decided_by, decided_at, note, created_by, updated_by)
         VALUES ($1, $2, 'transfer_dispute', $3, 'wms.transfers.approve', $4, 'approved', $5, $5, now(), $6, $5, $5)`,
        [
          ctx.organisationId,
          t.from_location_id,
          id,
          Math.round(value),
          ctx.actor.userId,
          dto.note ?? null,
        ],
      );
      await m.query(
        `UPDATE wms.transfers SET status = 'closed', resolution = $2, resolution_note = $3, resolved_by = $4,
                resolved_at = now(), updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, dto.resolution, dto.note ?? null, ctx.actor.userId],
      );
      await this.announce(m, ctx, id, 'wms.transfer.resolved');
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.resolution === 'lost_in_transit' ? t.from_location_id : t.to_location_id,
        action: 'transfer.resolved',
        subjectKind: 'transfer',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.note ?? null,
        after: {
          resolution: dto.resolution,
          units: openPicks.reduce((s, p) => s + p.open, 0),
          valuePaise: String(Math.round(value)),
        },
      });
      return this.get(ctx, id, m);
    });
  }

  async cancel(ctx: Ctx, id: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      assertLocationInScope(ctx, t.from_location_id);
      if (!['draft', 'approved', 'picking'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}: it has left the source`);
      if (t.status === 'picking') await this.unpin(m, ctx, t);
      await m.query(
        `UPDATE wms.transfers SET status = 'cancelled', cancel_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, reason, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.from_location_id,
        action: 'transfer.cancelled',
        subjectKind: 'transfer',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason,
      });
      return this.get(ctx, id, m);
    });
  }

  /** In transit beyond expected days + 3 (§7.8): flag once and tell Books / the desk. */
  async raiseAlerts(organisationId: string | null) {
    const due: {
      id: string;
      organisation_id: string;
      from_location_id: string;
      stn_no: string;
      dispatched_at: Date;
      expected_days: number;
    }[] = await this.dataSource.query(
      `SELECT id, organisation_id, from_location_id, stn_no, dispatched_at, expected_days FROM wms.transfers t
          WHERE ($1::uuid IS NULL OR organisation_id = $1) AND in_transit_alert_at IS NULL AND ${OVERDUE_SQL}`,
      [organisationId],
    );
    let alerted = 0;
    for (const t of due) {
      if (!isOverdue(new Date(t.dispatched_at), t.expected_days)) continue;
      await this.dataSource.transaction(async (m) => {
        await m.query(`UPDATE wms.transfers SET in_transit_alert_at = now() WHERE id = $1`, [t.id]);
        await this.announce(m, systemCtx(t.organisation_id), t.id, 'wms.transfer.in_transit_alert');
      });
      alerted += 1;
    }
    return { alerted };
  }

  // ---------------------------------------------------------------- internals
  private async pickIn(m: EntityManager, ctx: Ctx, t: TransferRow) {
    if (t.status !== 'approved') throw new WmsError('INVALID_STATUS', `${t.stn_no} is ${t.status}`);
    const lines: {
      id: string;
      sku_id: string;
      batch_id: string | null;
      qty: number;
      code: string;
      fefo: boolean;
    }[] = await m.query(
      `SELECT l.id, l.sku_id, l.batch_id, l.qty::float AS qty, s.code, s.is_expiry_tracked AS fefo
           FROM wms.transfer_lines l JOIN wms.skus s ON s.id = l.sku_id WHERE l.transfer_id = $1 ORDER BY l.line_no`,
      [t.id],
    );
    const candidates = asCandidates(
      await loadPickCandidates(m, t.from_location_id, [...new Set(lines.map((l) => l.sku_id))]),
    );
    const taken = new Map<string, number>();
    const pins: {
      line: string;
      skuId: string;
      binId: string;
      batchId: string | null;
      qty: number;
    }[] = [];
    for (const l of lines) {
      const pool = (candidates.get(l.sku_id) ?? [])
        .filter((c) => !l.batch_id || c.batchId === l.batch_id)
        .map((c) => ({ ...c, qty: c.qty - (taken.get(`${c.binId}|${c.batchId}`) ?? 0) }));
      const result = allocate(pool, l.qty, { fefo: l.fefo });
      if (result.shortQty > 1e-9)
        throw new WmsError(
          'INSUFFICIENT_AVAILABLE',
          `${l.code}: ${result.shortQty} unit(s) short of pickable stock at the source`,
        );
      for (const a of result.lines) {
        const k = `${a.binId}|${a.batchId}`;
        taken.set(k, (taken.get(k) ?? 0) + a.qty);
        pins.push({ line: l.id, skuId: l.sku_id, ...a });
      }
    }
    for (const p of pins) {
      const [r] = await m.query(
        `INSERT INTO wms.reservations (organisation_id, location_id, sku_id, batch_id, bin_id, qty, owner_kind, owner_id,
            status, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'transfer_line', $7, 'active', $8, $8) RETURNING id`,
        [
          ctx.organisationId,
          t.from_location_id,
          p.skuId,
          p.batchId,
          p.binId,
          p.qty,
          p.line,
          ctx.actor.userId,
        ],
      );
      await m.query(
        `INSERT INTO wms.transfer_picks (organisation_id, transfer_id, line_id, sku_id, batch_id, bin_id, reservation_id, qty)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [ctx.organisationId, t.id, p.line, p.skuId, p.batchId, p.binId, r.id, p.qty],
      );
    }
    await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: t.from_location_id,
        reasonCode: 'reserve',
        documentKind: 'stn',
        documentId: t.stn_no,
        actorUserId: ctx.actor.userId,
        lines: pins.map((p) => ({
          skuId: p.skuId,
          batchId: p.batchId,
          fromBinId: p.binId,
          toBinId: p.binId,
          fromState: 'available' as const,
          toState: 'reserved' as const,
          qty: p.qty,
          documentLineId: p.line,
        })),
      },
      m,
    );
    await m.query(
      `UPDATE wms.transfers SET status = 'picking', updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [t.id, ctx.actor.userId],
    );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: t.from_location_id,
      action: 'transfer.picked',
      subjectKind: 'transfer',
      subjectId: t.id,
      actorUserId: ctx.actor.userId,
      after: { picks: pins.length, units: pins.reduce((s, p) => s + p.qty, 0) },
    });
    t.status = 'picking';
  }

  private async unpin(m: EntityManager, ctx: Ctx, t: TransferRow) {
    const picks = await loadPicks(m, t.id);
    if (picks.length)
      await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: t.from_location_id,
          reasonCode: 'unreserve',
          documentKind: 'stn',
          documentId: t.stn_no,
          actorUserId: ctx.actor.userId,
          lines: picks.map((p) => ({
            skuId: p.sku_id,
            batchId: p.batch_id,
            fromBinId: p.bin_id,
            toBinId: p.bin_id,
            fromState: 'reserved' as const,
            toState: 'available' as const,
            qty: p.qty,
            documentLineId: p.id,
          })),
        },
        m,
      );
    await m.query(
      `UPDATE wms.reservations SET status = 'released', released_at = now(), release_reason = 'transfer cancelled',
              updated_at = now(), version = version + 1
        WHERE id IN (SELECT reservation_id FROM wms.transfer_picks WHERE transfer_id = $1) AND status = 'active'`,
      [t.id],
    );
    await m.query(`DELETE FROM wms.transfer_picks WHERE transfer_id = $1`, [t.id]);
  }

  private async writeLines(
    m: EntityManager,
    ctx: Ctx,
    transferId: string,
    fromLocationId: string,
    lines: TransferLineDto[],
  ) {
    for (const [i, l] of lines.entries()) {
      const [sku] = await m.query(
        `SELECT id, code, status FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
        [l.skuId, ctx.organisationId],
      );
      if (!sku) throw new NotFoundException(`SKU ${l.skuId} not found`);
      if (sku.status !== 'active') throw new BadRequestException(`SKU ${sku.code} is inactive`);
      if (l.batchId) {
        const [b] = await m.query(`SELECT id FROM wms.batches WHERE id = $1 AND sku_id = $2`, [
          l.batchId,
          l.skuId,
        ]);
        if (!b) throw new BadRequestException(`Batch does not belong to ${sku.code}`);
      }
      await m.query(
        `INSERT INTO wms.transfer_lines (organisation_id, transfer_id, line_no, sku_id, batch_id, qty)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [ctx.organisationId, transferId, i + 1, l.skuId, l.batchId ?? null, l.qty],
      );
    }
    const [t] = await m.query(`SELECT * FROM wms.transfers WHERE id = $1`, [transferId]);
    const value = await this.revalue(m, { ...t, from_location_id: fromLocationId });
    const [p] = await m.query(
      `SELECT transfer_approval_paise::float AS threshold FROM wms.warehouse_profiles WHERE location_id = $1`,
      [fromLocationId],
    );
    await m.query(
      `UPDATE wms.transfers SET value_paise = $2, approval_required = $3 WHERE id = $1`,
      [transferId, value, approvalNeeded(value, p?.threshold ?? 5_000_000)],
    );
  }

  /** Estimated value at the source's FIFO layers (the dispatch stamps the real cost). */
  private async revalue(m: EntityManager, t: { id: string; from_location_id: string }) {
    const [row] = await m.query(
      `SELECT coalesce(sum(l.qty * coalesce(
          (SELECT c.unit_cost_paise FROM wms.cost_layers c WHERE c.location_id = $2 AND c.sku_id = l.sku_id
             AND c.qty_remaining > 0 ORDER BY c.received_at, c.created_at LIMIT 1),
          s.standard_cost_paise, 0)), 0)::float AS value
         FROM wms.transfer_lines l JOIN wms.skus s ON s.id = l.sku_id WHERE l.transfer_id = $1`,
      [t.id, t.from_location_id],
    );
    return Math.round(row.value);
  }

  private async announce(
    m: EntityManager,
    ctx: Ctx,
    id: string,
    eventType:
      | 'wms.transfer.approved'
      | 'wms.transfer.dispatched'
      | 'wms.transfer.disputed'
      | 'wms.transfer.resolved'
      | 'wms.transfer.in_transit_alert',
  ) {
    await this.outbox.enqueue(m, {
      organisationId: ctx.organisationId,
      eventType,
      aggregateKind: 'transfer',
      aggregateId: id,
      payload: (await transferPayload(m, id)) as unknown as Record<string, unknown>,
    });
  }

  private async attachChallan(
    ctx: Ctx,
    id: string,
    d: { fromCode: string; fromName: string; toCode: string; challan: string; eway: string | null },
  ) {
    const detail = await this.get(ctx, id);
    const pdf = transferChallanPdf({
      challanNo: d.challan,
      ewayBillNo: d.eway,
      stnNo: detail.stnNo,
      from: `${d.fromCode} ${d.fromName}`,
      to: detail.toLocationCode,
      vehicleNo: detail.vehicleNo,
      dispatchedAt: new Date(detail.dispatchedAt).toISOString().slice(0, 16).replace('T', ' '),
      lines: (
        detail.lines as {
          skuCode: string;
          skuName: string;
          batchNo: string | null;
          dispatchedQty: number;
        }[]
      ).map((l) => ({
        skuCode: l.skuCode,
        skuName: l.skuName,
        batchNo: l.batchNo,
        qty: l.dispatchedQty,
      })),
    });
    const file = await this.files.upload(
      { ...ctx, actor: { ...ctx.actor, locationIds: null } },
      {
        buffer: pdf,
        mimetype: 'application/pdf',
        originalname: `${d.challan}.pdf`,
        size: pdf.length,
      },
      { kind: 'document', locationId: detail.fromLocationId, ownerKind: 'transfer', ownerId: id },
    );
    await this.dataSource.query(`UPDATE wms.transfers SET challan_file_id = $2 WHERE id = $1`, [
      id,
      file.id,
    ]);
  }

  private assertVisible(ctx: Ctx, from: string, to: string) {
    const ids = ctx.actor.locationIds;
    if (ids !== null && !ids.includes(from) && !ids.includes(to))
      throw new ForbiddenException('This transfer is outside your locations');
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<TransferRow> {
    const [t]: TransferRow[] = await m.query(
      `SELECT * FROM wms.transfers WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!t) throw new NotFoundException(`Transfer ${id} not found`);
    this.assertVisible(ctx, t.from_location_id, t.to_location_id);
    return t;
  }
}
