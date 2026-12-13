import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { LedgerService } from '../inventory/ledger/ledger.service';
import { refreshAndAnnounce, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import { qcStatusFor, round3 } from './grn-rules';
import { ListQcQuery, QcResultDto } from './inbound.dto';
import { assertFiles, loadProfile, num, stagingBin } from './inbound-support';

/**
 * Inbound QC (task.md §7.6, P5-BE-04). The QC queue lists GRN lines booked into `qc_hold`.
 * A result splits the line: accepted units go `qc_hold → received` (then put-away), rejected
 * units go `qc_hold → damaged` into the damaged (or vendor-return quarantine) bin. A fail
 * can hold the whole batch at the warehouse. When the last QC line is done the GRN moves to
 * `qc_done` and `wms.grn.qc_completed` is published.
 */
@Injectable()
export class QcService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ctx: Ctx, query: ListQcQuery) {
    const parsed = parseListQuery(query, ['received_at', 'grn_no', 'sku_code'] as const, 'ASC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = [
      'gl.organisation_id = $1',
      '($2::uuid[] IS NULL OR g.location_id = ANY($2))',
      'gl.qc_required',
      'gl.received_qty > 0',
      `g.status NOT IN ('open', 'counting', 'cancelled')`,
    ];
    const status = query.status ?? 'pending';
    if (status === 'pending') where.push(`gl.qc_status = 'pending'`);
    if (status === 'done') where.push(`gl.qc_status IN ('passed', 'failed', 'partial')`);
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(
        `(g.grn_no ILIKE $${params.length} OR s.code ILIKE $${params.length} OR gl.batch_no ILIKE $${params.length})`,
      );
    }
    const order = { received_at: 'g.completed_at', grn_no: 'g.grn_no', sku_code: 's.code' }[
      parsed.sort.field
    ];
    const from = `FROM wms.grn_lines gl JOIN wms.grns g ON g.id = gl.grn_id JOIN wms.skus s ON s.id = gl.sku_id
      JOIN wms.locations l ON l.id = g.location_id LEFT JOIN wms.qc_checks q ON q.grn_line_id = gl.id
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT gl.id AS "grnLineId", g.id AS "grnId", g.grn_no AS "grnNo", g.location_id AS "locationId", l.code AS "locationCode",
              g.vendor_name AS "vendorName", g.completed_at AS "receivedAt", gl.sku_id AS "skuId", s.code AS "skuCode",
              s.name AS "skuName", s.item_class AS "itemClass", gl.batch_no AS "batchNo", gl.batch_id AS "batchId",
              gl.expires_on::text AS "expiresOn", gl.received_qty::float AS "receivedQty", gl.qc_status AS "qcStatus",
              gl.damage_photo_ids AS "damagePhotoIds",
              (SELECT row_to_json(c) FROM (SELECT qc.id, qc.name, qc.steps FROM wms.qc_checklists qc
                 WHERE qc.organisation_id = gl.organisation_id AND qc.item_class = s.item_class AND qc.is_active
                 ORDER BY qc.created_at LIMIT 1) c) AS checklist,
              q.id AS "checkId", q.outcome, q.accepted_qty::float AS "acceptedQty", q.rejected_qty::float AS "rejectedQty",
              q.reason_code AS "reasonCode", q.rejected_to AS "rejectedTo", q.results, q.photo_file_ids AS "photoFileIds",
              q.batch_hold_id AS "batchHoldId", q.checked_at AS "checkedAt", ${userName('q.checked_by')} AS "checkedByName", q.note
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, gl.line_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async result(ctx: Ctx, grnLineId: string, dto: QcResultDto) {
    return this.dataSource.transaction(async (m) => {
      const [line] = await m.query(
        `SELECT gl.id, gl.grn_id, gl.line_no, gl.sku_id, gl.batch_id, gl.received_qty, gl.qc_required, gl.qc_status,
                s.code AS sku_code, s.item_class, g.grn_no, g.location_id, g.status AS grn_status, g.receiving_bin_id
           FROM wms.grn_lines gl JOIN wms.grns g ON g.id = gl.grn_id JOIN wms.skus s ON s.id = gl.sku_id
          WHERE gl.id = $1 AND gl.organisation_id = $2 FOR UPDATE OF gl, g`,
        [grnLineId, ctx.organisationId],
      );
      if (!line) throw new NotFoundException(`GRN line ${grnLineId} not found`);
      assertLocationInScope(ctx, line.location_id);
      if (line.grn_status !== 'qc_pending')
        throw new WmsError(
          'INVALID_STATUS',
          `${line.grn_no} is ${line.grn_status}, not waiting for QC`,
        );
      if (!line.qc_required || line.qc_status !== 'pending')
        throw new WmsError(
          'INVALID_STATUS',
          `Line ${line.line_no} of ${line.grn_no} is not waiting for QC`,
        );
      const received = num(line.received_qty);
      if (Math.abs(round3(dto.acceptedQty + dto.rejectedQty) - received) > 1e-9)
        throw new BadRequestException(
          `Accepted + rejected must equal the ${received} received on line ${line.line_no}`,
        );
      const profile = await loadProfile(m, line.location_id);
      let reasonRequiresPhoto = false;
      if (dto.rejectedQty > 0) {
        if (!dto.reasonCode) throw new BadRequestException('Rejected units need a reason');
        const [reason] = await m.query(
          `SELECT requires_photo FROM wms.reason_codes WHERE organisation_id = $1 AND kind = 'damage' AND code = $2 AND is_active`,
          [ctx.organisationId, dto.reasonCode],
        );
        if (!reason)
          throw new BadRequestException(`Unknown or inactive damage reason "${dto.reasonCode}"`);
        reasonRequiresPhoto = reason.requires_photo;
        if ((reasonRequiresPhoto || profile.photoRequired) && !dto.photoFileIds?.length)
          throw new BadRequestException('Rejected units need at least one photo');
      }
      await assertFiles(m, ctx.organisationId, dto.photoFileIds ?? []);
      if (dto.holdBatch && !line.batch_id)
        throw new BadRequestException(`${line.sku_code} has no batch to hold`);

      const [checklist] = await m.query(
        `SELECT id, steps FROM wms.qc_checklists WHERE organisation_id = $1 AND item_class = $2 AND is_active
          ORDER BY created_at LIMIT 1`,
        [ctx.organisationId, line.item_class],
      );
      const postingIds: string[] = [];
      if (dto.acceptedQty > 0) {
        const r = await this.ledger.post(
          {
            organisationId: ctx.organisationId,
            locationId: line.location_id,
            reasonCode: 'qc_accept',
            documentKind: 'grn',
            documentId: line.grn_no,
            actorUserId: ctx.actor.userId,
            clientEventId: `qc-accept:${grnLineId}`,
            lines: [
              {
                skuId: line.sku_id,
                batchId: line.batch_id,
                fromBinId: line.receiving_bin_id,
                toBinId: line.receiving_bin_id,
                fromState: 'qc_hold',
                toState: 'received',
                qty: dto.acceptedQty,
                documentLineId: grnLineId,
              },
            ],
          },
          m,
        );
        postingIds.push(r.postingId);
      }
      let rejectBin: { id: string; code: string } | null = null;
      if (dto.rejectedQty > 0) {
        const to = dto.rejectedTo ?? 'damaged';
        rejectBin = (await stagingBin(
          m,
          line.location_id,
          to === 'vendor_return' ? ['quarantine', 'damaged'] : ['damaged', 'quarantine'],
        )) ?? { id: line.receiving_bin_id, code: 'receiving' };
        const r = await this.ledger.post(
          {
            organisationId: ctx.organisationId,
            locationId: line.location_id,
            reasonCode: 'qc_reject',
            documentKind: 'grn',
            documentId: line.grn_no,
            actorUserId: ctx.actor.userId,
            clientEventId: `qc-reject:${grnLineId}`,
            lines: [
              {
                skuId: line.sku_id,
                batchId: line.batch_id,
                fromBinId: line.receiving_bin_id,
                toBinId: rejectBin.id,
                fromState: 'qc_hold',
                toState: 'damaged',
                qty: dto.rejectedQty,
                documentLineId: grnLineId,
                note: `${dto.reasonCode}${to === 'vendor_return' ? ' (vendor return)' : ''}`,
              },
            ],
          },
          m,
        );
        postingIds.push(r.postingId);
      }

      // A failed check can hold the whole batch at this warehouse (stays held after put-away).
      let holdId: string | null = null;
      if (dto.holdBatch && line.batch_id) {
        const [existing] = await m.query(
          `SELECT id FROM wms.holds WHERE organisation_id = $1 AND scope_kind = 'batch' AND scope_id = $2
              AND location_id = $3 AND released_at IS NULL`,
          [ctx.organisationId, line.batch_id, line.location_id],
        );
        if (existing) holdId = existing.id;
        else {
          [{ id: holdId }] = await m.query(
            `INSERT INTO wms.holds (organisation_id, location_id, scope_kind, scope_id, reason_code, note, placed_by, created_by, updated_by)
             VALUES ($1, $2, 'batch', $3, 'quality_complaint', $4, $5, $5, $5) RETURNING id`,
            [
              ctx.organisationId,
              line.location_id,
              line.batch_id,
              `QC fail on ${line.grn_no}`,
              ctx.actor.userId,
            ],
          );
          await refreshAndAnnounce(
            m,
            this.outbox,
            ctx.organisationId,
            line.location_id,
            [line.sku_id],
            {
              reasonCode: 'hold',
              documentKind: 'hold',
              documentId: holdId!,
            },
          );
          await this.outbox.enqueue(m, {
            organisationId: ctx.organisationId,
            eventType: 'wms.hold.placed',
            aggregateKind: 'hold',
            aggregateId: holdId!,
            payload: {
              locationId: line.location_id,
              scopeKind: 'batch',
              scopeId: line.batch_id,
              reasonCode: 'quality_complaint',
              skuIds: [line.sku_id],
              source: { grnId: line.grn_id, grnLineId },
            },
          });
        }
      }

      const outcome = dto.rejectedQty <= 0 ? 'pass' : dto.acceptedQty <= 0 ? 'fail' : 'partial';
      const [check] = await m.query(
        `INSERT INTO wms.qc_checks (organisation_id, location_id, grn_line_id, checklist_id, results, sample_size, outcome,
            accepted_qty, rejected_qty, reason_code, rejected_to, batch_hold_id, photo_file_ids, note, posting_id, checked_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
        [
          ctx.organisationId,
          line.location_id,
          grnLineId,
          checklist?.id ?? null,
          JSON.stringify(dto.results ?? []),
          dto.sampleSize ?? null,
          outcome,
          dto.acceptedQty,
          dto.rejectedQty,
          dto.reasonCode ?? null,
          dto.rejectedQty > 0 ? (dto.rejectedTo ?? 'damaged') : null,
          holdId,
          dto.photoFileIds ?? [],
          dto.note ?? null,
          postingIds[0] ?? null,
          ctx.actor.userId,
        ],
      );
      await m.query(
        `UPDATE wms.grn_lines SET accepted_qty = $2, rejected_qty = $3, qc_status = $4, updated_at = now() WHERE id = $1`,
        [
          grnLineId,
          dto.acceptedQty,
          dto.rejectedQty,
          qcStatusFor(dto.acceptedQty, dto.rejectedQty),
        ],
      );
      if (dto.photoFileIds?.length)
        await m.query(
          `UPDATE wms.files SET owner_kind = 'qc_check', owner_id = $2 WHERE id = ANY($1) AND owner_id IS NULL`,
          [dto.photoFileIds, check.id],
        );

      const [{ pending }] = await m.query(
        `SELECT count(*)::int AS pending FROM wms.grn_lines WHERE grn_id = $1 AND qc_required AND qc_status = 'pending' AND received_qty > 0`,
        [line.grn_id],
      );
      let grnStatus = 'qc_pending';
      if (pending === 0) {
        grnStatus = 'qc_done';
        await m.query(
          `UPDATE wms.grns SET status = 'qc_done', updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
          [line.grn_id, ctx.actor.userId],
        );
        const totals = await m.query(
          `SELECT sku_id AS "skuId", batch_id AS "batchId", accepted_qty::float AS "acceptedQty", rejected_qty::float AS "rejectedQty"
             FROM wms.grn_lines WHERE grn_id = $1 AND qc_required AND received_qty > 0`,
          [line.grn_id],
        );
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.grn.qc_completed',
          aggregateKind: 'grn',
          aggregateId: line.grn_id,
          payload: { grnNo: line.grn_no, locationId: line.location_id, lines: totals },
        });
      }
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: line.location_id,
        action: 'qc.result',
        subjectKind: 'grn_line',
        subjectId: grnLineId,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode ?? null,
        after: {
          grnNo: line.grn_no,
          outcome,
          acceptedQty: dto.acceptedQty,
          rejectedQty: dto.rejectedQty,
          rejectBin: rejectBin?.code ?? null,
          photos: dto.photoFileIds?.length ?? 0,
          batchHold: holdId,
        },
      });
      return {
        id: check.id as string,
        grnLineId,
        outcome,
        grnStatus,
        batchHoldId: holdId,
        rejectBinCode: rejectBin?.code ?? null,
      };
    });
  }
}
