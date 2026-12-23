import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsDebitNoteRequestedPayload, WmsGrnPostedPayload } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { LedgerService } from '../inventory/ledger/ledger.service';
import { userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import { code128Svg } from '../setup/bins/code128';
import { ExpectationsService } from './expectations.service';
import {
  excessQty,
  lineProblems,
  needsExcessApproval,
  qcRequired,
  round3,
  scannedUnits,
  statusAfterCount,
} from './grn-rules';
import { AddGrnLineDto, CreateGrnDto, ListGrnsQuery, UpdateGrnLineDto } from './inbound.dto';
import {
  assertFiles,
  checklistClasses,
  loadProfile,
  loadWarehouse,
  nextInboundNo,
  num,
  resolveReceivingBin,
  updatedRows,
} from './inbound-support';
import { PutawayService } from './putaway.service';
import { receiveFromTransit, transferForExpectation } from '../transfers/transit';

interface GrnRow {
  id: string;
  grn_no: string;
  location_id: string;
  location_code: string;
  expectation_id: string | null;
  kind: WmsGrnPostedPayload['kind'];
  is_blind: boolean;
  vendor_party_id: string | null;
  vendor_name: string | null;
  receiving_bin_id: string;
  received_by: string | null;
  status: string;
  excess_status: string;
  reference_no: string | null;
}

interface LineRow {
  id: string;
  line_no: number;
  sku_id: string;
  sku_code: string;
  item_class: string;
  is_batch_tracked: boolean;
  is_expiry_tracked: boolean;
  standard_cost_paise: string | null;
  sku_weight_g: number | null;
  expectation_line_id: string | null;
  expectation_cost: string | null;
  expected_qty: string;
  received_qty: string;
  accepted_qty: string;
  rejected_qty: string;
  batch_no: string | null;
  batch_id: string | null;
  manufactured_on: string | null;
  expires_on: string | null;
  unit_cost_paise: string | null;
  qc_required: boolean;
  qc_status: string;
}

const COUNTING = ['open', 'counting'];

/**
 * Goods receipts (task.md §7.6, P5-BE-02/03/07). Lifecycle:
 * open → counting (scans) → [complete count: ledger `receipt` into received / qc_hold]
 * → qc_pending → qc_done → [post: Books event, put-away tasks] → putaway_pending → posted.
 * Excess beyond tolerance needs a Manager's approval before the count can complete, so the
 * ledger never holds unapproved excess. Missing batch / expiry blocks the count.
 */
@Injectable()
export class GrnsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly expectations: ExpectationsService,
    private readonly putaway: PutawayService,
  ) {}

  async list(ctx: Ctx, query: ListGrnsQuery) {
    const parsed = parseListQuery(
      query,
      ['started_at', 'grn_no', 'status', 'posted_at'] as const,
      'DESC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['g.organisation_id = $1', '($2::uuid[] IS NULL OR g.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('g.status = ?', query.status);
    if (query.state_group === 'open') where.push(`g.status NOT IN ('posted', 'cancelled')`);
    if (query.state_group === 'closed') where.push(`g.status IN ('posted', 'cancelled')`);
    if (query.expectation_id) add('g.expectation_id = ?', query.expectation_id);
    if (parsed.q)
      add(
        '(g.grn_no ILIKE ? OR e.reference_no ILIKE ? OR g.vendor_name ILIKE ? OR g.docket_no ILIKE ?)',
        `%${parsed.q}%`,
      );
    const order = {
      started_at: 'g.started_at',
      grn_no: 'g.grn_no',
      status: 'g.status',
      posted_at: 'g.posted_at',
    }[parsed.sort.field];
    const from = `FROM wms.grns g JOIN wms.locations l ON l.id = g.location_id
      LEFT JOIN wms.inbound_expectations e ON e.id = g.expectation_id
       CROSS JOIN LATERAL (SELECT count(*)::int AS lines, coalesce(sum(gl.expected_qty), 0)::float AS expected_qty,
                                  coalesce(sum(gl.received_qty), 0)::float AS received_qty,
                                  coalesce(sum(gl.accepted_qty), 0)::float AS accepted_qty,
                                  coalesce(sum(gl.rejected_qty), 0)::float AS rejected_qty
                             FROM wms.grn_lines gl WHERE gl.grn_id = g.id) x
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT g.id, g.grn_no AS "grnNo", g.kind, g.status, g.is_blind AS "isBlind", g.blind_reason AS "blindReason",
              g.location_id AS "locationId", l.code AS "locationCode", g.expectation_id AS "expectationId",
              e.expectation_no AS "expectationNo", e.reference_no AS "referenceNo", g.vendor_name AS "vendorName",
              g.docket_no AS "docketNo", g.qc_required AS "qcRequired", g.excess_status AS "excessStatus",
              x.lines, x.expected_qty AS "expectedQty", x.received_qty AS "receivedQty", x.accepted_qty AS "acceptedQty",
              x.rejected_qty AS "rejectedQty", g.started_at AS "startedAt", ${userName('g.received_by')} AS "receivedByName",
              g.posted_at AS "postedAt", g.putaway_completed_at AS "putawayCompletedAt", g.version
       ${from}
       ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, g.grn_no DESC LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string) {
    const [g] = await this.dataSource.query(
      `SELECT g.id, g.grn_no AS "grnNo", g.kind, g.status, g.is_blind AS "isBlind", g.blind_reason AS "blindReason",
              g.location_id AS "locationId", l.code AS "locationCode", g.expectation_id AS "expectationId",
              e.expectation_no AS "expectationNo", e.reference_no AS "referenceNo", e.status AS "expectationStatus",
              g.vendor_party_id AS "vendorPartyId", g.vendor_name AS "vendorName", g.vehicle_no AS "vehicleNo",
              g.docket_no AS "docketNo", g.receiving_bin_id AS "receivingBinId", rb.code AS "receivingBinCode",
              g.qc_required AS "qcRequired", g.excess_status AS "excessStatus", g.excess_note AS "excessNote",
              g.excess_decided_at AS "excessDecidedAt", ${userName('g.excess_decided_by')} AS "excessDecidedByName",
              g.started_at AS "startedAt", g.completed_at AS "completedAt", g.received_by AS "receivedBy",
              ${userName('g.received_by')} AS "receivedByName", g.receipt_posting_id AS "receiptPostingId",
              g.posted_at AS "postedAt", ${userName('g.posted_by')} AS "postedByName",
              g.putaway_completed_at AS "putawayCompletedAt", g.cancelled_reason AS "cancelledReason", g.notes,
              wp.receipt_excess_tolerance_pct::float AS "tolerancePct", g.version
         FROM wms.grns g JOIN wms.locations l ON l.id = g.location_id JOIN wms.bins rb ON rb.id = g.receiving_bin_id
         LEFT JOIN wms.inbound_expectations e ON e.id = g.expectation_id
         LEFT JOIN wms.warehouse_profiles wp ON wp.location_id = g.location_id
        WHERE g.id = $1 AND g.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!g) throw new NotFoundException(`GRN ${id} not found`);
    assertLocationInScope(ctx, g.locationId);
    const lines = await this.dataSource.query(
      `SELECT gl.id, gl.line_no AS "lineNo", gl.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              s.item_class AS "itemClass", s.is_batch_tracked AS "isBatchTracked", s.is_expiry_tracked AS "isExpiryTracked",
              s.weight_g AS "skuWeightG", s.weight_needs_review AS "weightNeedsReview",
              gl.expectation_line_id AS "expectationLineId", gl.expected_qty::float AS "expectedQty",
              gl.received_qty::float AS "receivedQty", gl.accepted_qty::float AS "acceptedQty", gl.rejected_qty::float AS "rejectedQty",
              gl.batch_no AS "batchNo", gl.batch_id AS "batchId", gl.manufactured_on::text AS "manufacturedOn",
              gl.expires_on::text AS "expiresOn", gl.unit_weight_g AS "unitWeightG",
              coalesce(gl.unit_cost_paise, el.unit_cost_paise, s.standard_cost_paise)::text AS "unitCostPaise",
              gl.damage_photo_ids AS "damagePhotoIds", gl.qc_required AS "qcRequired", gl.qc_status AS "qcStatus",
              gl.putaway_status AS "putawayStatus", gl.serials, gl.notes
         FROM wms.grn_lines gl JOIN wms.skus s ON s.id = gl.sku_id
         LEFT JOIN wms.inbound_expectation_lines el ON el.id = gl.expectation_line_id
        WHERE gl.grn_id = $1 ORDER BY gl.line_no`,
      [id],
    );
    // Excess is judged per SKU (split batch lines share the expected quantity).
    const bySku = new Map<string, { expectedQty: number; receivedQty: number }>();
    for (const l of lines) {
      const agg = bySku.get(l.skuId) ?? { expectedQty: 0, receivedQty: 0 };
      agg.expectedQty += l.expectedQty;
      agg.receivedQty += l.receivedQty;
      bySku.set(l.skuId, agg);
    }
    const tolerance = g.tolerancePct ?? 5;
    const withChecks = lines.map(
      (l: {
        skuId: string;
        skuCode: string;
        receivedQty: number;
        isBatchTracked: boolean;
        isExpiryTracked: boolean;
        batchNo: string | null;
        expiresOn: string | null;
      }) => ({
        ...l,
        excessQty: excessQty(bySku.get(l.skuId)!, tolerance, g.isBlind),
        problems: lineProblems(l).map((p) => p.message),
      }),
    );
    const tasks = await this.dataSource.query(
      `SELECT t.id, t.task_no AS "taskNo", t.label_no AS "labelNo", t.grn_line_id AS "grnLineId", t.status, t.qty::float AS qty,
              t.qty_done::float AS "qtyDone", sb.code AS "suggestedBinCode", ${userName('t.assigned_to')} AS "assignedToName"
         FROM wms.putaway_tasks t LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id WHERE t.grn_id = $1 ORDER BY t.task_no`,
      [id],
    );
    const qc = await this.dataSource.query(
      `SELECT q.id, q.grn_line_id AS "grnLineId", q.outcome, q.accepted_qty::float AS "acceptedQty",
              q.rejected_qty::float AS "rejectedQty", q.reason_code AS "reasonCode", q.rejected_to AS "rejectedTo",
              q.photo_file_ids AS "photoFileIds", q.batch_hold_id AS "batchHoldId", q.checked_at AS "checkedAt",
              ${userName('q.checked_by')} AS "checkedByName", q.note
         FROM wms.qc_checks q JOIN wms.grn_lines gl ON gl.id = q.grn_line_id WHERE gl.grn_id = $1`,
      [id],
    );
    return {
      ...g,
      needsExcessApproval: needsExcessApproval([...bySku.values()], tolerance, g.isBlind),
      lines: withChecks,
      putawayTasks: tasks,
      qcChecks: qc,
    };
  }

  /** Starts a receipt against an expectation, or blind (no expectation / closed one). */
  async create(ctx: Ctx, dto: CreateGrnDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const location = await loadWarehouse(m, ctx.organisationId, dto.locationId);
      const profile = await loadProfile(m, dto.locationId);
      const bin = await resolveReceivingBin(m, dto.locationId, dto.receivingBinId, profile);
      let expectation: {
        id: string;
        kind: string;
        status: string;
        vendor_party_id: string | null;
        vendor_name: string | null;
        expectation_no: string;
      } | null = null;
      if (dto.expectationId) {
        [expectation] = await m.query(
          `SELECT id, kind, status, vendor_party_id, vendor_name, expectation_no, location_id
             FROM wms.inbound_expectations WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
          [dto.expectationId, ctx.organisationId],
        );
        if (!expectation)
          throw new NotFoundException(`Expected receipt ${dto.expectationId} not found`);
        if ((expectation as unknown as { location_id: string }).location_id !== dto.locationId)
          throw new BadRequestException(
            `${expectation.expectation_no} is due at another warehouse`,
          );
        if (expectation.status === 'cancelled')
          throw new WmsError('INVALID_STATUS', `${expectation.expectation_no} is cancelled`);
      }
      // task.md §7.6: a GRN against a closed PO is blind by definition and gets flagged.
      const closed = expectation !== null && ['closed', 'received'].includes(expectation.status);
      const isBlind = expectation === null || closed;
      const blindReason =
        expectation === null ? 'no_expectation' : closed ? 'closed_expectation' : null;
      const grnNo = await nextInboundNo(m, 'grn_no_seq', 'GRN', location.code);
      const [grn] = await m.query(
        `INSERT INTO wms.grns (organisation_id, grn_no, location_id, expectation_id, kind, is_blind, blind_reason,
            vendor_party_id, vendor_name, vehicle_no, docket_no, receiving_bin_id, received_by, notes, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $13, $13) RETURNING id`,
        [
          ctx.organisationId,
          grnNo,
          dto.locationId,
          expectation?.id ?? null,
          expectation && !closed ? expectation.kind : 'blind',
          isBlind,
          blindReason,
          expectation?.vendor_party_id ?? null,
          dto.vendorName ?? expectation?.vendor_name ?? null,
          dto.vehicleNo ?? null,
          dto.docketNo ?? null,
          bin.id,
          ctx.actor.userId,
          dto.notes ?? null,
        ],
      );
      let lines = 0;
      if (expectation && !closed) {
        // The goods are here: a late receipt stops being overdue once receiving starts.
        await m.query(
          `UPDATE wms.inbound_expectations SET status = 'expected', updated_at = now()
            WHERE id = $1 AND status = 'overdue'`,
          [expectation.id],
        );
        // Prefill the still-open quantity of each expected line; counting starts at 0.
        const classes = await checklistClasses(m, ctx.organisationId);
        const open: {
          id: string;
          sku_id: string;
          open: number;
          item_class: string;
          cost: string | null;
        }[] = await m.query(
          `SELECT el.id, el.sku_id, greatest(el.expected_qty - el.received_qty, 0)::float AS open, s.item_class,
                    el.unit_cost_paise AS cost
               FROM wms.inbound_expectation_lines el JOIN wms.skus s ON s.id = el.sku_id
              WHERE el.expectation_id = $1 AND el.expected_qty > el.received_qty ORDER BY el.line_no`,
          [expectation.id],
        );
        for (const l of open)
          await m.query(
            `INSERT INTO wms.grn_lines (organisation_id, grn_id, line_no, expectation_line_id, sku_id, expected_qty,
                unit_cost_paise, qc_required, qc_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8 THEN 'pending' ELSE 'not_required' END)`,
            [
              ctx.organisationId,
              grn.id,
              ++lines,
              l.id,
              l.sku_id,
              l.open,
              l.cost,
              // Transfer stock passed QC at the source warehouse.
              expectation.kind !== 'transfer' &&
                qcRequired(profile.qcPolicy, l.item_class, classes),
            ],
          );
      }
      await this.syncQcFlag(m, grn.id);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'grn.created',
        subjectKind: 'grn',
        subjectId: grn.id,
        actorUserId: ctx.actor.userId,
        after: {
          grnNo,
          expectation: expectation?.expectation_no ?? null,
          isBlind,
          blindReason,
          lines,
        },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.grn.created',
        aggregateKind: 'grn',
        aggregateId: grn.id,
        payload: {
          grnNo,
          locationId: dto.locationId,
          expectationId: expectation?.id ?? null,
          isBlind,
          blindReason,
        },
      });
      return {
        id: grn.id as string,
        grnNo,
        isBlind,
        blindReason,
        lines,
        receivingBinCode: bin.code,
      };
    });
  }

  /**
   * One scan or typed entry. A barcode resolves the SKU and multiplies by its `qty_per`
   * (case / inner); `qty` is the number of scans for a barcode or the units for a SKU.
   * Units land on the line for the same SKU and batch, else a prefilled line, else a new one.
   */
  async addLine(ctx: Ctx, id: string, dto: AddGrnLineDto) {
    if (!dto.barcode && !dto.skuId) throw new BadRequestException('Scan a barcode or choose a SKU');
    return this.dataSource.transaction(async (m) => {
      const g = await this.lock(m, ctx, id);
      if (!COUNTING.includes(g.status))
        throw new WmsError('INVALID_STATUS', `${g.grn_no} is ${g.status}: counting has ended`);
      let skuId = dto.skuId ?? null;
      let units = dto.qty ?? 1;
      if (dto.barcode) {
        const [hit] = await m.query(
          `SELECT b.sku_id, b.qty_per, s.status FROM wms.sku_barcodes b JOIN wms.skus s ON s.id = b.sku_id
            WHERE b.organisation_id = $1 AND b.barcode = $2`,
          [ctx.organisationId, dto.barcode],
        );
        if (!hit) throw new NotFoundException(`Barcode ${dto.barcode} is not on any SKU`);
        skuId = hit.sku_id;
        units = scannedUnits(dto.qty ?? 1, hit.qty_per);
      }
      const [sku] = await m.query(
        `SELECT id, code, status, item_class, weight_g FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
        [skuId, ctx.organisationId],
      );
      if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);
      if (sku.status !== 'active') throw new BadRequestException(`SKU ${sku.code} is inactive`);
      const lines: {
        id: string;
        batch_no: string | null;
        received_qty: string;
        expectation_line_id: string | null;
      }[] = await m.query(
        `SELECT id, batch_no, received_qty, expectation_line_id FROM wms.grn_lines
          WHERE grn_id = $1 AND sku_id = $2 ORDER BY line_no FOR UPDATE`,
        [id, sku.id],
      );
      const batchNo = dto.batchNo ?? null;
      let line =
        lines.find((l) => (l.batch_no ?? null) === batchNo) ??
        (batchNo
          ? lines.find((l) => l.batch_no === null && num(l.received_qty) === 0)
          : undefined) ??
        (batchNo ? undefined : lines[0]);
      if (!line) {
        const profile = await loadProfile(m, g.location_id);
        const classes = await checklistClasses(m, ctx.organisationId);
        const [{ next }] = await m.query(
          `SELECT coalesce(max(line_no), 0) + 1 AS next FROM wms.grn_lines WHERE grn_id = $1`,
          [id],
        );
        // A further batch of an expected SKU shares that expectation line (expected stays on the first).
        const expectationLineId =
          lines[0]?.expectation_line_id ?? (await this.expectationLine(m, g, sku.id));
        const expected =
          lines.length === 0 && expectationLineId ? await this.openQty(m, expectationLineId) : 0;
        const required =
          g.kind !== 'transfer' && qcRequired(profile.qcPolicy, sku.item_class, classes);
        [line] = await m.query(
          `INSERT INTO wms.grn_lines (organisation_id, grn_id, line_no, expectation_line_id, sku_id, expected_qty, qc_required, qc_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $7 THEN 'pending' ELSE 'not_required' END)
           RETURNING id, batch_no, received_qty, expectation_line_id`,
          [ctx.organisationId, id, next, expectationLineId, sku.id, expected, required],
        );
      }
      await m.query(
        `UPDATE wms.grn_lines SET received_qty = received_qty + $2, batch_no = coalesce($3, batch_no),
                expires_on = coalesce($4, expires_on), manufactured_on = coalesce($5, manufactured_on),
                unit_weight_g = coalesce($6, unit_weight_g), unit_cost_paise = coalesce($7, unit_cost_paise),
                notes = coalesce($8, notes), updated_at = now()
          WHERE id = $1`,
        [
          line!.id,
          units,
          batchNo,
          dto.expiresOn ?? null,
          dto.manufacturedOn ?? null,
          dto.unitWeightG ?? null,
          dto.unitCostPaise ?? null,
          dto.notes ?? null,
        ],
      );
      await this.sampleWeigh(m, sku, dto.unitWeightG);
      await this.touched(m, ctx, g);
      const [after] = await m.query(
        `SELECT id, line_no AS "lineNo", received_qty::float AS "receivedQty", batch_no AS "batchNo" FROM wms.grn_lines WHERE id = $1`,
        [line!.id],
      );
      return { ...after, skuId: sku.id, skuCode: sku.code, unitsAdded: units };
    });
  }

  async updateLine(ctx: Ctx, id: string, lineId: string, dto: UpdateGrnLineDto) {
    return this.dataSource.transaction(async (m) => {
      const g = await this.lock(m, ctx, id);
      if (!COUNTING.includes(g.status))
        throw new WmsError('INVALID_STATUS', `${g.grn_no} is ${g.status}: counting has ended`);
      const [line] = await m.query(
        `SELECT gl.id, s.id AS sku_id, s.code, s.weight_g FROM wms.grn_lines gl JOIN wms.skus s ON s.id = gl.sku_id
          WHERE gl.id = $1 AND gl.grn_id = $2 FOR UPDATE OF gl`,
        [lineId, id],
      );
      if (!line) throw new NotFoundException(`Line ${lineId} is not on ${g.grn_no}`);
      if (dto.damagePhotoIds) await assertFiles(m, ctx.organisationId, dto.damagePhotoIds);
      await m.query(
        `UPDATE wms.grn_lines SET received_qty = coalesce($2, received_qty), batch_no = coalesce($3, batch_no),
                expires_on = coalesce($4, expires_on), manufactured_on = coalesce($5, manufactured_on),
                unit_weight_g = coalesce($6, unit_weight_g), unit_cost_paise = coalesce($7, unit_cost_paise),
                damage_photo_ids = coalesce($8, damage_photo_ids), serials = coalesce($9, serials),
                notes = coalesce($10, notes), updated_at = now()
          WHERE id = $1`,
        [
          lineId,
          dto.receivedQty ?? null,
          dto.batchNo ?? null,
          dto.expiresOn ?? null,
          dto.manufacturedOn ?? null,
          dto.unitWeightG ?? null,
          dto.unitCostPaise ?? null,
          dto.damagePhotoIds ?? null,
          dto.serials ?? null,
          dto.notes ?? null,
        ],
      );
      await this.sampleWeigh(
        m,
        { id: line.sku_id, code: line.code, weight_g: line.weight_g },
        dto.unitWeightG,
      );
      await this.touched(m, ctx, g);
      return { id: lineId, updated: true };
    });
  }

  /** A Manager approves (or refuses) excess over the PO tolerance (task.md §7.6). */
  async decideExcess(ctx: Ctx, id: string, approve: boolean, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const g = await this.lock(m, ctx, id);
      if (!COUNTING.includes(g.status))
        throw new WmsError('INVALID_STATUS', `${g.grn_no} is ${g.status}`);
      const lines = await this.loadLines(m, id);
      const profile = await loadProfile(m, g.location_id);
      if (!needsExcessApproval(this.bySku(lines), profile.tolerancePct, g.is_blind))
        throw new BadRequestException(`${g.grn_no} has no excess beyond tolerance`);
      if (g.received_by === ctx.actor.userId && !ctx.actor.roles.includes('owner'))
        throw new WmsError('SELF_APPROVAL', 'You cannot approve excess on a receipt you counted');
      await m.query(
        `UPDATE wms.grns SET excess_status = $2, excess_decided_by = $3, excess_decided_at = now(), excess_note = $4,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, approve ? 'approved' : 'rejected', ctx.actor.userId, note ?? null],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: g.location_id,
        action: approve ? 'grn.excess_approved' : 'grn.excess_rejected',
        subjectKind: 'grn',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: note ?? null,
        after: {
          excess: this.bySku(lines)
            .map((l) => ({ ...l, excess: excessQty(l, profile.tolerancePct, g.is_blind) }))
            .filter((l) => l.excess > 0),
        },
      });
      return { id, excessStatus: approve ? 'approved' : 'rejected' };
    });
  }

  /**
   * Ends counting and books the receipt (P5-BE-03): `receipt` postings into `received`
   * (or `qc_hold` where QC applies) in the receiving bin, with FIFO cost layers at unit cost.
   */
  async completeCount(ctx: Ctx, id: string) {
    // Excess is checked first and, when unapproved, recorded as pending outside the booking
    // transaction so the Manager's inbox shows it even though this call fails.
    const pre = await this.dataSource.transaction(async (m) => {
      const g = await this.lock(m, ctx, id);
      if (!COUNTING.includes(g.status))
        throw new WmsError('INVALID_STATUS', `${g.grn_no} is ${g.status}`);
      const lines = await this.loadLines(m, id);
      const profile = await loadProfile(m, g.location_id);
      const needs = needsExcessApproval(this.bySku(lines), profile.tolerancePct, g.is_blind);
      if (needs && g.excess_status !== 'approved') {
        if (g.excess_status !== 'pending')
          await m.query(
            `UPDATE wms.grns SET excess_status = 'pending', updated_at = now() WHERE id = $1`,
            [id],
          );
        return { blocked: true, grnNo: g.grn_no, rejected: g.excess_status === 'rejected' };
      }
      return { blocked: false, grnNo: g.grn_no, rejected: false };
    });
    if (pre.blocked)
      throw new WmsError(
        'EXCESS_APPROVAL_REQUIRED',
        pre.rejected
          ? `${pre.grnNo}: the excess was refused; correct the counts to the PO quantity`
          : `${pre.grnNo} received more than the PO allows: a Manager must approve the excess`,
      );
    return this.dataSource.transaction((m) => this.bookReceipt(m, ctx, id));
  }

  private async bookReceipt(m: EntityManager, ctx: Ctx, id: string) {
    const g = await this.lock(m, ctx, id);
    if (!COUNTING.includes(g.status))
      throw new WmsError('INVALID_STATUS', `${g.grn_no} is ${g.status}`);
    const lines = await this.loadLines(m, id);
    const counted = lines.filter((l) => num(l.received_qty) > 0);
    if (counted.length === 0) throw new BadRequestException(`${g.grn_no} has nothing counted yet`);
    for (const l of counted) {
      const problems = lineProblems({
        skuCode: l.sku_code,
        receivedQty: num(l.received_qty),
        isBatchTracked: l.is_batch_tracked,
        isExpiryTracked: l.is_expiry_tracked,
        batchNo: l.batch_no,
        expiresOn: l.expires_on,
      });
      if (problems.length)
        throw new WmsError(
          problems[0].code as 'BATCH_REQUIRED',
          `line ${l.line_no}: ${problems[0].message}`,
        );
    }
    // Batches: reuse an existing batch number for the SKU, or create it from this receipt.
    for (const l of counted) {
      if (!l.batch_no) continue;
      const cost = this.unitCost(l);
      const [batch] = await m.query(
        `INSERT INTO wms.batches (organisation_id, sku_id, batch_no, manufactured_on, expires_on, supplier_party_id,
            unit_cost_paise, source_kind, source_grn_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'grn', $8, $9, $9)
         ON CONFLICT ON CONSTRAINT uq_wms_batches DO UPDATE SET updated_at = wms.batches.updated_at
         RETURNING id, expires_on::text, status`,
        [
          ctx.organisationId,
          l.sku_id,
          l.batch_no,
          l.manufactured_on,
          l.expires_on,
          g.vendor_party_id,
          cost,
          id,
          ctx.actor.userId,
        ],
      );
      if (l.expires_on && batch.expires_on && batch.expires_on !== l.expires_on)
        throw new BadRequestException(
          `line ${l.line_no}: batch ${l.batch_no} of ${l.sku_code} is on file with expiry ${batch.expires_on}, not ${l.expires_on}`,
        );
      l.batch_id = batch.id;
    }
    const posting = await this.ledger.post(
      {
        organisationId: ctx.organisationId,
        locationId: g.location_id,
        reasonCode: g.kind === 'transfer' ? 'transfer_in' : 'receipt',
        documentKind: 'grn',
        documentId: g.grn_no,
        actorUserId: ctx.actor.userId,
        clientEventId: `grn-receipt:${id}`,
        lines: counted.map((l) => ({
          skuId: l.sku_id,
          batchId: l.batch_id,
          toBinId: g.receiving_bin_id,
          toState: l.qc_required ? ('qc_hold' as const) : ('received' as const),
          qty: num(l.received_qty),
          unitCostPaise: this.unitCost(l),
          documentLineId: l.id,
        })),
      },
      m,
    );
    for (const l of lines) {
      const received = num(l.received_qty);
      await m.query(
        `UPDATE wms.grn_lines SET batch_id = $2, unit_cost_paise = $3,
                accepted_qty = CASE WHEN qc_required THEN 0 ELSE received_qty END,
                qc_status = CASE WHEN $4 = 0 THEN 'not_required' WHEN qc_required THEN 'pending' ELSE 'not_required' END,
                putaway_status = CASE WHEN $4 = 0 THEN 'not_required' ELSE 'pending' END, updated_at = now()
          WHERE id = $1`,
        [l.id, l.batch_id, received > 0 ? this.unitCost(l) : l.unit_cost_paise, received],
      );
    }
    const anyQc = counted.some((l) => l.qc_required);
    const status = statusAfterCount(anyQc);
    await m.query(
      `UPDATE wms.grns SET status = $2, completed_at = now(), receipt_posting_id = $3, qc_required = $4,
              updated_by = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
      [id, status, posting.postingId, anyQc, ctx.actor.userId],
    );
    if (g.expectation_id) await this.expectations.recomputeReceived(m, g.expectation_id);
    // A transfer receipt (P9): the same units leave IN-TRANSIT in this transaction.
    if (g.kind === 'transfer' && g.expectation_id)
      await receiveFromTransit(
        m,
        { ledger: this.ledger, outbox: this.outbox, audit: this.audit },
        ctx,
        {
          transfer: await transferForExpectation(m, ctx.organisationId, g.expectation_id),
          received: counted.map((l) => ({
            skuId: l.sku_id,
            batchId: l.batch_id,
            qty: num(l.received_qty),
          })),
          bookDestination: false,
          grnId: id,
        },
      );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: g.location_id,
      action: 'grn.received',
      subjectKind: 'grn',
      subjectId: id,
      actorUserId: ctx.actor.userId,
      after: {
        lines: counted.length,
        units: counted.reduce((s, l) => s + num(l.received_qty), 0),
        qcLines: counted.filter((l) => l.qc_required).length,
        postingId: posting.postingId,
      },
    });
    return {
      id,
      grnNo: g.grn_no,
      status,
      postingId: posting.postingId,
      qcLines: counted.filter((l) => l.qc_required).length,
    };
  }

  /**
   * Posts the GRN (P5-BE-03): accepted quantities are final, Books hears `wms.grn.posted`
   * (and a debit-note request for rejected or short units), and a put-away task is created
   * per accepted line. From counting with no QC, the receipt is booked first.
   */
  async post(ctx: Ctx, id: string) {
    const [current] = await this.dataSource.query(
      `SELECT status FROM wms.grns WHERE id = $1 AND organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (current && COUNTING.includes(current.status)) await this.completeCount(ctx, id);
    return this.dataSource.transaction(async (m) => {
      const g = await this.lock(m, ctx, id);
      if (g.status === 'qc_pending')
        throw new WmsError('QC_INCOMPLETE', `${g.grn_no} still has lines waiting for QC`);
      if (g.status !== 'qc_done')
        throw new WmsError('INVALID_STATUS', `${g.grn_no} is ${g.status}`);
      const lines = await this.loadLines(m, id);
      const tasks: { lineId: string; taskNo: string; suggestedBin: string | null }[] = [];
      for (const l of lines) {
        const accepted = num(l.accepted_qty);
        if (accepted <= 0) {
          await m.query(`UPDATE wms.grn_lines SET putaway_status = 'not_required' WHERE id = $1`, [
            l.id,
          ]);
          continue;
        }
        const task = await this.putaway.createTask(m, ctx, {
          locationId: g.location_id,
          locationCode: g.location_code,
          grnId: id,
          grnLineId: l.id,
          skuId: l.sku_id,
          batchId: l.batch_id,
          qty: accepted,
          fromBinId: g.receiving_bin_id,
          vendorPartyId: g.vendor_party_id,
        });
        tasks.push({ lineId: l.id, taskNo: task.taskNo, suggestedBin: task.suggestedBin });
      }
      const status = tasks.length > 0 ? 'putaway_pending' : 'posted';
      const [{ posted_at }] = updatedRows<{ posted_at: Date }>(
        await m.query(
          `UPDATE wms.grns SET status = $2, posted_at = now(), posted_by = $3,
                putaway_completed_at = CASE WHEN $2 = 'posted' THEN now() END,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1 RETURNING posted_at`,
          [id, status, ctx.actor.userId],
        ),
      );
      const payload: WmsGrnPostedPayload = {
        grnId: id,
        grnNo: g.grn_no,
        locationId: g.location_id,
        kind: g.kind,
        isBlind: g.is_blind,
        expectationId: g.expectation_id,
        referenceNo: g.reference_no,
        vendorPartyId: g.vendor_party_id,
        vendorName: g.vendor_name,
        postedAt: new Date(posted_at).toISOString(),
        lines: lines
          .filter((l) => num(l.received_qty) > 0 || num(l.expected_qty) > 0)
          .map((l) => ({
            lineId: l.id,
            skuId: l.sku_id,
            expectedQty: num(l.expected_qty),
            receivedQty: num(l.received_qty),
            acceptedQty: num(l.accepted_qty),
            rejectedQty: num(l.rejected_qty),
            batchId: l.batch_id,
            batchNo: l.batch_no,
            expiresOn: l.expires_on,
            unitCostPaise: this.unitCost(l),
          })),
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.grn.posted',
        aggregateKind: 'grn',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      // Debit-note draft for Books: units rejected at QC, and units short against the PO.
      const reasons: { grn_line_id: string; reason_code: string | null }[] = await m.query(
        `SELECT q.grn_line_id, q.reason_code FROM wms.qc_checks q JOIN wms.grn_lines gl ON gl.id = q.grn_line_id WHERE gl.grn_id = $1`,
        [id],
      );
      const debit = this.bySkuLines(lines)
        .map((s) => ({
          skuId: s.skuId,
          rejectedQty: s.rejected,
          shortQty: g.is_blind ? 0 : round3(Math.max(0, s.expected - s.received)),
          unitCostPaise: s.unitCostPaise,
          reasonCode:
            reasons.find((r) => s.lineIds.includes(r.grn_line_id) && r.reason_code)?.reason_code ??
            null,
        }))
        .filter((d) => d.rejectedQty > 0 || d.shortQty > 0);
      // Transfer shortfalls are settled by the STN dispute (P9), never a vendor debit note.
      if (debit.length > 0 && g.kind !== 'transfer') {
        const debitPayload: WmsDebitNoteRequestedPayload = {
          grnId: id,
          grnNo: g.grn_no,
          vendorPartyId: g.vendor_party_id,
          vendorName: g.vendor_name,
          lines: debit,
        };
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.grn.debit_note_requested',
          aggregateKind: 'grn',
          aggregateId: id,
          payload: debitPayload as unknown as Record<string, unknown>,
        });
      }
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: g.location_id,
        action: 'grn.posted',
        subjectKind: 'grn',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { putawayTasks: tasks.length, debitLines: debit.length },
      });
      return { id, grnNo: g.grn_no, status, putawayTasks: tasks, debitNoteLines: debit.length };
    });
  }

  /** Cancels a receipt that has not booked stock yet (afterwards use an adjustment). */
  async cancel(ctx: Ctx, id: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const g = await this.lock(m, ctx, id);
      if (!COUNTING.includes(g.status))
        throw new WmsError(
          'INVALID_STATUS',
          `${g.grn_no} is ${g.status}: stock is booked, correct it with an adjustment`,
        );
      await m.query(
        `UPDATE wms.grns SET status = 'cancelled', cancelled_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, reason, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: g.location_id,
        action: 'grn.cancelled',
        subjectKind: 'grn',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason,
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.grn.cancelled',
        aggregateKind: 'grn',
        aggregateId: id,
        payload: { grnNo: g.grn_no, reason },
      });
      return { id, status: 'cancelled' as const };
    });
  }

  /** Put-away labels for the GRN's tasks: ZPL or a printable HTML sheet (P5-BE-07). */
  async labels(ctx: Ctx, id: string, format: 'zpl' | 'html' = 'html') {
    const grn = await this.get(ctx, id);
    const rows: {
      label_no: string;
      task_no: string;
      sku_code: string;
      sku_name: string;
      batch_no: string | null;
      expires_on: string | null;
      qty: number;
      bin: string | null;
    }[] = await this.dataSource.query(
      `SELECT t.label_no, t.task_no, s.code AS sku_code, s.name AS sku_name, bt.batch_no, bt.expires_on::text AS expires_on,
              t.qty::float AS qty, sb.code AS bin
         FROM wms.putaway_tasks t JOIN wms.skus s ON s.id = t.sku_id LEFT JOIN wms.batches bt ON bt.id = t.batch_id
         LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id
        WHERE t.grn_id = $1 AND t.status <> 'cancelled' ORDER BY t.task_no`,
      [id],
    );
    if (rows.length === 0)
      throw new BadRequestException(`${grn.grnNo} has no put-away tasks yet: post it first`);
    if (format === 'zpl') {
      const zpl = rows
        .map(
          (r) =>
            `^XA^CI28^FO30,20^A0N,34,34^FD${r.sku_code} x ${r.qty}^FS^FO30,60^A0N,24,24^FD${zplSafe(r.sku_name).slice(0, 40)}^FS` +
            `^FO30,95^A0N,24,24^FD${r.batch_no ? `Batch ${zplSafe(r.batch_no)}${r.expires_on ? ` exp ${r.expires_on}` : ''}` : 'No batch'}^FS` +
            `^FO30,130^BY2^BCN,90,N,N,N^FD${r.label_no}^FS^FO30,230^A0N,28,28^FDTo: ${r.bin ?? '-'}  ${grn.grnNo}^FS^XZ`,
        )
        .join('\n');
      return { contentType: 'text/plain; charset=utf-8', body: zpl, count: rows.length };
    }
    const esc = (s: string): string =>
      s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const labels = rows
      .map(
        (r) =>
          `<div class="label"><div class="sku">${esc(r.sku_code)} × ${r.qty}</div><div class="name">${esc(r.sku_name)}</div>` +
          `<div class="meta">${r.batch_no ? `Batch ${esc(r.batch_no)}${r.expires_on ? ` · exp ${r.expires_on}` : ''}` : 'No batch'}</div>` +
          `${code128Svg(r.label_no, 50, 2)}<div class="meta"><b>To ${esc(r.bin ?? '—')}</b> · ${esc(r.task_no)} · ${esc(grn.grnNo)}</div></div>`,
      )
      .join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Put-away labels ${esc(grn.grnNo)} (${rows.length})</title><style>
      body{font-family:system-ui,sans-serif;margin:8mm;display:flex;flex-wrap:wrap;gap:4mm}
      .label{width:96mm;height:56mm;border:1px dashed #999;padding:3mm;box-sizing:border-box;page-break-inside:avoid}
      .sku{font-size:20px;font-weight:700}.name{font-size:12px;margin:1mm 0}.meta{font-size:11px;margin-top:1mm}
      svg{display:block;margin-top:2mm;max-width:100%}
      </style></head><body>${labels}<script>window.onload=()=>window.print&&setTimeout(()=>window.print(),300)</script></body></html>`;
    return { contentType: 'text/html; charset=utf-8', body: html, count: rows.length };
  }

  /** Lines changed while counting: GRN is counting, any excess decision no longer applies. */
  private async touched(m: EntityManager, ctx: Ctx, g: GrnRow): Promise<void> {
    await this.syncQcFlag(m, g.id);
    await m.query(
      `UPDATE wms.grns SET status = 'counting',
              excess_status = 'none',
              excess_decided_by = NULL, excess_decided_at = NULL,
              updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [g.id, ctx.actor.userId],
    );
  }

  private async syncQcFlag(m: EntityManager, id: string): Promise<void> {
    await m.query(
      `UPDATE wms.grns SET qc_required = EXISTS (SELECT 1 FROM wms.grn_lines WHERE grn_id = $1 AND qc_required) WHERE id = $1`,
      [id],
    );
  }

  /** task.md §7.6: a sample weigh fills in a missing SKU weight and flags it for review. */
  private async sampleWeigh(
    m: EntityManager,
    sku: { id: string; code: string; weight_g: number | null },
    unitWeightG?: number,
  ): Promise<void> {
    if (!unitWeightG || sku.weight_g) return;
    await m.query(
      `UPDATE wms.skus SET weight_g = $2, weight_needs_review = true, updated_at = now() WHERE id = $1 AND weight_g IS NULL`,
      [sku.id, unitWeightG],
    );
  }

  private async expectationLine(
    m: EntityManager,
    g: GrnRow,
    skuId: string,
  ): Promise<string | null> {
    if (!g.expectation_id || g.is_blind) return null;
    const [row] = await m.query(
      `SELECT id FROM wms.inbound_expectation_lines WHERE expectation_id = $1 AND sku_id = $2`,
      [g.expectation_id, skuId],
    );
    return row?.id ?? null;
  }

  private async openQty(m: EntityManager, expectationLineId: string): Promise<number> {
    const [row] = await m.query(
      `SELECT greatest(expected_qty - received_qty, 0)::float AS open FROM wms.inbound_expectation_lines WHERE id = $1`,
      [expectationLineId],
    );
    return row?.open ?? 0;
  }

  private unitCost(l: LineRow): string {
    return l.unit_cost_paise ?? l.expectation_cost ?? l.standard_cost_paise ?? '0';
  }

  private bySku(lines: LineRow[]): { expectedQty: number; receivedQty: number }[] {
    return this.bySkuLines(lines).map((s) => ({
      expectedQty: s.expected,
      receivedQty: s.received,
    }));
  }

  private bySkuLines(lines: LineRow[]) {
    const map = new Map<
      string,
      {
        skuId: string;
        expected: number;
        received: number;
        rejected: number;
        unitCostPaise: string;
        lineIds: string[];
      }
    >();
    for (const l of lines) {
      const agg = map.get(l.sku_id) ?? {
        skuId: l.sku_id,
        expected: 0,
        received: 0,
        rejected: 0,
        unitCostPaise: this.unitCost(l),
        lineIds: [],
      };
      agg.expected += num(l.expected_qty);
      agg.received += num(l.received_qty);
      agg.rejected += num(l.rejected_qty);
      agg.lineIds.push(l.id);
      map.set(l.sku_id, agg);
    }
    return [...map.values()];
  }

  private async loadLines(m: EntityManager, grnId: string): Promise<LineRow[]> {
    return m.query(
      `SELECT gl.id, gl.line_no, gl.sku_id, s.code AS sku_code, s.item_class, s.is_batch_tracked, s.is_expiry_tracked,
              s.standard_cost_paise::text AS standard_cost_paise, s.weight_g AS sku_weight_g, gl.expectation_line_id,
              el.unit_cost_paise::text AS expectation_cost, gl.expected_qty, gl.received_qty, gl.accepted_qty, gl.rejected_qty,
              gl.batch_no, gl.batch_id, gl.manufactured_on::text AS manufactured_on, gl.expires_on::text AS expires_on,
              gl.unit_cost_paise::text AS unit_cost_paise, gl.qc_required, gl.qc_status
         FROM wms.grn_lines gl JOIN wms.skus s ON s.id = gl.sku_id
         LEFT JOIN wms.inbound_expectation_lines el ON el.id = gl.expectation_line_id
        WHERE gl.grn_id = $1 ORDER BY gl.line_no FOR UPDATE OF gl`,
      [grnId],
    );
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<GrnRow> {
    const [g]: GrnRow[] = await m.query(
      `SELECT g.id, g.grn_no, g.location_id, l.code AS location_code, g.expectation_id, g.kind, g.is_blind,
              g.vendor_party_id, g.vendor_name, g.receiving_bin_id, g.received_by, g.status, g.excess_status,
              e.reference_no
         FROM wms.grns g JOIN wms.locations l ON l.id = g.location_id
         LEFT JOIN wms.inbound_expectations e ON e.id = g.expectation_id
        WHERE g.id = $1 AND g.organisation_id = $2 FOR UPDATE OF g`,
      [id, ctx.organisationId],
    );
    if (!g) throw new NotFoundException(`GRN ${id} not found`);
    assertLocationInScope(ctx, g.location_id);
    return g;
  }
}

function zplSafe(s: string): string {
  return s.replace(/[\^~]/g, ' ');
}
