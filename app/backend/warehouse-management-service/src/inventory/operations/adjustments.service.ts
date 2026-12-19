import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  WmsAdjustmentKind,
  WmsAdjustmentStatus,
  WmsApprovalLevel,
  WmsStockAdjustedPayload,
} from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  scopedLocations,
} from '../../common/request-context';
import { OutboxService } from '../../outbox/outbox.service';
import { LedgerService } from '../ledger/ledger.service';
import {
  ADJUSTMENT_LEDGER_REASON,
  AdjustmentLineInput,
  approvalLevel,
  approvalRefusal,
  fifoValue,
  lineProblem,
  toLedgerLine,
} from './adjustment-rules';
import {
  AdjustmentLineDto,
  CreateAdjustmentDto,
  ListAdjustmentsQuery,
  UpdateAdjustmentDto,
} from './operations.dto';
import { loadLocation, nextDocumentNo, requireReason, userName } from './ops-support';

interface AdjustmentRow {
  id: string;
  organisation_id: string;
  adjustment_no: string;
  location_id: string;
  kind: WmsAdjustmentKind;
  reason_code: string;
  note: string | null;
  status: WmsAdjustmentStatus;
  required_level: WmsApprovalLevel;
  total_value_paise: string;
  negative_value_paise: string;
  positive_value_paise: string;
  approval_id: string | null;
  submitted_by: string | null;
  source_kind: 'manual' | 'batch_sweep' | 'count';
  version: number;
}

interface ValuedLine extends AdjustmentLineInput {
  note: string | null;
  unitCostPaise: string;
  valuePaise: number;
}

/** Reason code kinds each adjustment kind may use (seeded in §18). */
const REASON_KINDS: Record<WmsAdjustmentKind, string[]> = {
  count: ['adjustment'],
  correction: ['adjustment'],
  found: ['adjustment'],
  damage: ['damage'],
  scrap: ['damage', 'adjustment'],
};

const DEFAULT_THRESHOLDS = { managerPaise: 500_000, ownerPaise: 5_000_000 };

/**
 * Stock adjustments (task.md §7.5, P4-BE-02): draft with lines → value at FIFO cost →
 * submit (approval level from the warehouse thresholds) → Manager / Owner approval →
 * post through the ledger → `wms.stock.adjusted`. Posted adjustments are never edited;
 * corrections are new adjustments (task.md §7.2).
 */
@Injectable()
export class AdjustmentsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // ------------------------------------------------------------------ reads

  async list(ctx: Ctx, query: ListAdjustmentsQuery) {
    const parsed = parseListQuery(
      query,
      ['created_at', 'value', 'status', 'number'] as const,
      'DESC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['a.organisation_id = $1', '($2::uuid[] IS NULL OR a.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    const inbox = query.inbox === 'true';
    if (inbox) where.push(`a.status = 'pending_approval'`);
    else if (query.status) add('a.status = ?', query.status);
    if (query.kind) add('a.kind = ?', query.kind);
    if (parsed.q) add('(a.adjustment_no ILIKE ? OR a.note ILIKE ?)', `%${parsed.q}%`);
    const order = {
      created_at: 'a.created_at',
      value: 'a.total_value_paise',
      status: 'a.status',
      number: 'a.adjustment_no',
    }[parsed.sort.field];
    const select = `SELECT a.id, a.adjustment_no AS "adjustmentNo", a.location_id AS "locationId", l.code AS "locationCode",
              a.kind, a.reason_code AS "reasonCode", rc.label AS "reasonLabel", a.note, a.status,
              a.required_level AS "requiredLevel", a.total_value_paise::text AS "totalValuePaise",
              a.source_kind AS "sourceKind", a.created_at AS "createdAt", ${userName('a.created_by')} AS "createdByName",
              a.submitted_by AS "submittedBy", a.submitted_at AS "submittedAt", ${userName('a.submitted_by')} AS "submittedByName",
              a.decided_at AS "decidedAt", ${userName('a.decided_by')} AS "decidedByName", a.posted_at AS "postedAt",
              (SELECT count(*)::int FROM wms.adjustment_lines x WHERE x.adjustment_id = a.id) AS "lineCount",
              (SELECT coalesce(sum(x.qty_delta), 0)::float FROM wms.adjustment_lines x WHERE x.adjustment_id = a.id) AS "netQty",
              a.version
         FROM wms.adjustments a JOIN wms.locations l ON l.id = a.location_id
         LEFT JOIN wms.reason_codes rc ON rc.organisation_id = a.organisation_id AND rc.code = a.reason_code
              AND rc.kind IN ('adjustment', 'damage')
        WHERE ${where.join(' AND ')}`;
    if (!inbox) {
      const [{ total }] = await this.dataSource.query(
        `SELECT count(*)::int AS total FROM wms.adjustments a WHERE ${where.join(' AND ')}`,
        params,
      );
      const rows = await this.dataSource.query(
        `${select} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, a.adjustment_no DESC
         LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
        params,
      );
      return toListResponse(rows, total, parsed);
    }
    // Approval inbox: pending adjustments this user may approve now (small set; filtered here).
    const pending: (Record<string, unknown> & {
      locationId: string;
      requiredLevel: WmsApprovalLevel;
      totalValuePaise: string;
      submittedBy: string | null;
    })[] = await this.dataSource.query(
      `${select} ORDER BY a.submitted_at NULLS LAST LIMIT 1000`,
      params,
    );
    const mine = [];
    for (const row of pending) {
      const refusal = approvalRefusal({
        level: row.requiredLevel,
        totalPaise: Number(row.totalValuePaise),
        roles: ctx.actor.roles,
        canApprove: ctx.actor.permissions.includes('wms.stock.approve_adjustment'),
        limitPaise: await this.approvalLimit(this.dataSource.manager, ctx, row.locationId),
        actorUserId: ctx.actor.userId,
        submittedBy: row.submittedBy,
      });
      if (!refusal) mine.push(row);
    }
    return toListResponse(mine.slice(parsed.skip, parsed.skip + parsed.take), mine.length, parsed);
  }

  async get(ctx: Ctx, id: string) {
    const [header] = await this.dataSource.query(
      `SELECT a.id, a.adjustment_no AS "adjustmentNo", a.location_id AS "locationId", l.code AS "locationCode",
              l.kind AS "locationKind", a.kind, a.reason_code AS "reasonCode", rc.label AS "reasonLabel", a.note,
              a.status, a.required_level AS "requiredLevel", a.total_value_paise::text AS "totalValuePaise",
              a.negative_value_paise::text AS "negativeValuePaise", a.positive_value_paise::text AS "positiveValuePaise",
              a.source_kind AS "sourceKind", a.source_id AS "sourceId",
              a.created_at AS "createdAt", a.created_by AS "createdBy", ${userName('a.created_by')} AS "createdByName",
              a.submitted_at AS "submittedAt", a.submitted_by AS "submittedBy", ${userName('a.submitted_by')} AS "submittedByName",
              a.decided_at AS "decidedAt", ${userName('a.decided_by')} AS "decidedByName", a.decision_note AS "decisionNote",
              a.posted_at AS "postedAt", ${userName('a.posted_by')} AS "postedByName", a.posting_id AS "postingId",
              a.version
         FROM wms.adjustments a JOIN wms.locations l ON l.id = a.location_id
         LEFT JOIN wms.reason_codes rc ON rc.organisation_id = a.organisation_id AND rc.code = a.reason_code
              AND rc.kind IN ('adjustment', 'damage')
        WHERE a.id = $1 AND a.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!header) throw new NotFoundException(`Adjustment ${id} not found`);
    assertLocationInScope(ctx, header.locationId);
    const lines = await this.dataSource.query(
      `SELECT x.id, x.line_no AS "lineNo", x.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              x.bin_id AS "binId", b.code AS "binCode", x.to_bin_id AS "toBinId", tb.code AS "toBinCode",
              x.batch_id AS "batchId", bt.batch_no AS "batchNo", bt.expires_on AS "expiresOn", x.state,
              x.qty_delta::float AS "qtyDelta", x.unit_cost_paise::text AS "unitCostPaise",
              x.value_paise::text AS "valuePaise", x.note,
              (SELECT coalesce(sum(i.qty), 0)::float FROM wms.inventory_items i
                WHERE i.location_id = $2 AND i.sku_id = x.sku_id AND i.bin_id IS NOT DISTINCT FROM x.bin_id
                  AND i.batch_id IS NOT DISTINCT FROM x.batch_id AND i.state = x.state) AS "currentQty"
         FROM wms.adjustment_lines x JOIN wms.skus s ON s.id = x.sku_id
         LEFT JOIN wms.bins b ON b.id = x.bin_id LEFT JOIN wms.bins tb ON tb.id = x.to_bin_id
         LEFT JOIN wms.batches bt ON bt.id = x.batch_id
        WHERE x.adjustment_id = $1 ORDER BY x.line_no`,
      [id, header.locationId],
    );
    const thresholds = await this.thresholds(this.dataSource.manager, header.locationId);
    const refusal =
      header.status === 'pending_approval'
        ? approvalRefusal({
            level: header.requiredLevel,
            totalPaise: Number(header.totalValuePaise),
            roles: ctx.actor.roles,
            canApprove: ctx.actor.permissions.includes('wms.stock.approve_adjustment'),
            limitPaise: await this.approvalLimit(this.dataSource.manager, ctx, header.locationId),
            actorUserId: ctx.actor.userId,
            submittedBy: header.submittedBy,
          })
        : 'NOT_PERMITTED';
    return {
      ...header,
      lines,
      thresholds: {
        managerPaise: String(thresholds.managerPaise),
        ownerPaise: String(thresholds.ownerPaise),
      },
      canApprove: refusal === null,
      approvalBlockedBy: header.status === 'pending_approval' ? refusal : null,
    };
  }

  // ------------------------------------------------------------------ writes

  async create(
    ctx: Ctx,
    dto: CreateAdjustmentDto,
    manager?: EntityManager,
    source: { kind: 'manual' | 'batch_sweep' | 'count'; id: string | null } = {
      kind: 'manual',
      id: null,
    },
  ) {
    const checkStock = source.kind === 'manual';
    assertLocationInScope(ctx, dto.locationId);
    const run = async (m: EntityManager): Promise<{ id: string; adjustmentNo: string }> => {
      const location = await loadLocation(m, ctx.organisationId, dto.locationId);
      // System drafts (sweep) use fixed codes 'expired' / 'recall'; people pick a live code.
      if (checkStock)
        await requireReason(m, ctx.organisationId, REASON_KINDS[dto.kind], dto.reasonCode);
      const lines = await this.valueLines(m, ctx, dto.locationId, dto.kind, dto.lines, checkStock);
      const adjustmentNo = await nextDocumentNo(m, 'adjustment_no_seq', 'ADJ', location.code);
      const totals = totalsOf(lines);
      const [row] = await m.query(
        `INSERT INTO wms.adjustments (organisation_id, adjustment_no, location_id, kind, reason_code, note,
            negative_value_paise, positive_value_paise, total_value_paise, source_kind, source_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12) RETURNING id`,
        [
          ctx.organisationId,
          adjustmentNo,
          dto.locationId,
          dto.kind,
          dto.reasonCode,
          dto.note ?? null,
          totals.negativePaise,
          totals.positivePaise,
          totals.negativePaise + totals.positivePaise,
          source.kind,
          source.id,
          ctx.actor.userId,
        ],
      );
      await this.insertLines(m, ctx.organisationId, row.id, lines);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'adjustment.drafted',
        subjectKind: 'adjustment',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode,
        after: { adjustmentNo, kind: dto.kind, lines: lines.length, ...stringTotals(totals) },
      });
      return { id: row.id, adjustmentNo };
    };
    return manager ? run(manager) : this.dataSource.transaction(run);
  }

  /**
   * Draft written by the expiry / recall sweep (P4-BE-05). Its lines may point at the
   * quarantine bin the stock is about to be moved to, so on-hand is checked at posting.
   */
  async createDraftForSweep(
    m: EntityManager,
    ctx: Ctx,
    input: Omit<CreateAdjustmentDto, 'lines'> & {
      lines: AdjustmentLineDto[];
      batchId: string;
    },
  ) {
    const { batchId, ...dto } = input;
    return this.create(ctx, dto, m, { kind: 'batch_sweep', id: batchId });
  }

  async update(ctx: Ctx, id: string, dto: UpdateAdjustmentDto) {
    return this.dataSource.transaction(async (m) => {
      const a = await this.lock(m, ctx, id);
      if (a.status !== 'draft')
        throw new WmsError('INVALID_STATUS', `Only drafts can be edited (this one is ${a.status})`);
      assertVersion(a.version, dto.version, `Adjustment ${a.adjustment_no}`);
      if (dto.reasonCode)
        await requireReason(m, ctx.organisationId, REASON_KINDS[a.kind], dto.reasonCode);
      if (dto.lines) {
        const lines = await this.valueLines(m, ctx, a.location_id, a.kind, dto.lines);
        await m.query(`DELETE FROM wms.adjustment_lines WHERE adjustment_id = $1`, [id]);
        await this.insertLines(m, ctx.organisationId, id, lines);
        const t = totalsOf(lines);
        await m.query(
          `UPDATE wms.adjustments SET negative_value_paise = $2, positive_value_paise = $3, total_value_paise = $4 WHERE id = $1`,
          [id, t.negativePaise, t.positivePaise, t.negativePaise + t.positivePaise],
        );
      }
      await m.query(
        `UPDATE wms.adjustments SET reason_code = coalesce($2, reason_code), note = coalesce($3, note),
                updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, dto.reasonCode ?? null, dto.note ?? null, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: a.location_id,
        action: 'adjustment.edited',
        subjectKind: 'adjustment',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { lines: dto.lines?.length, reasonCode: dto.reasonCode },
      });
      return { id, version: a.version + 1 };
    });
  }

  /** Draft → approved (within threshold) or pending_approval (Manager / Owner). */
  async submit(ctx: Ctx, id: string, version?: number) {
    return this.dataSource.transaction(async (m) => {
      const a = await this.lock(m, ctx, id);
      if (a.status !== 'draft')
        throw new WmsError(
          'INVALID_STATUS',
          `Only drafts can be submitted (this one is ${a.status})`,
        );
      assertVersion(a.version, version, `Adjustment ${a.adjustment_no}`);
      // Re-value at submission: FIFO layers may have moved since the draft was saved.
      const current = await this.currentLines(m, id);
      if (current.length === 0) throw new BadRequestException('An adjustment needs lines');
      const lines = await this.valueLines(m, ctx, a.location_id, a.kind, current);
      await m.query(`DELETE FROM wms.adjustment_lines WHERE adjustment_id = $1`, [id]);
      await this.insertLines(m, ctx.organisationId, id, lines);
      const totals = totalsOf(lines);
      const level = approvalLevel(totals, await this.thresholds(m, a.location_id));
      let approvalId: string | null = null;
      if (level !== 'none') {
        const [approval] = await m.query(
          `INSERT INTO wms.approvals (organisation_id, location_id, subject_kind, subject_id, required_permission,
              amount_paise, status, requested_by, note, created_by, updated_by)
           VALUES ($1, $2, 'adjustment', $3, 'wms.stock.approve_adjustment', $4, 'pending', $5, $6, $5, $5) RETURNING id`,
          [
            ctx.organisationId,
            a.location_id,
            id,
            totals.negativePaise + totals.positivePaise,
            ctx.actor.userId,
            `${level} approval`,
          ],
        );
        approvalId = approval.id;
      }
      const status: WmsAdjustmentStatus = level === 'none' ? 'approved' : 'pending_approval';
      await m.query(
        `UPDATE wms.adjustments SET status = $2, required_level = $3, approval_id = $4,
                negative_value_paise = $5, positive_value_paise = $6, total_value_paise = $7,
                submitted_by = $8, submitted_at = now(), updated_by = $8, updated_at = now(), version = version + 1
          WHERE id = $1`,
        [
          id,
          status,
          level,
          approvalId,
          totals.negativePaise,
          totals.positivePaise,
          totals.negativePaise + totals.positivePaise,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: a.location_id,
        action: 'adjustment.submitted',
        subjectKind: 'adjustment',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { status, requiredLevel: level, ...stringTotals(totals) },
      });
      return { id, status, requiredLevel: level };
    });
  }

  async approve(ctx: Ctx, id: string, note?: string) {
    return this.decide(ctx, id, 'approved', note);
  }

  async reject(ctx: Ctx, id: string, note?: string) {
    return this.decide(ctx, id, 'rejected', note);
  }

  private async decide(ctx: Ctx, id: string, decision: 'approved' | 'rejected', note?: string) {
    return this.dataSource.transaction(async (m) => {
      const a = await this.lock(m, ctx, id);
      if (a.status !== 'pending_approval')
        throw new WmsError('INVALID_STATUS', `Adjustment is ${a.status}, not pending approval`);
      const total = Number(a.total_value_paise);
      const limit = await this.approvalLimit(m, ctx, a.location_id);
      const refusal = approvalRefusal({
        level: a.required_level,
        totalPaise: total,
        roles: ctx.actor.roles,
        canApprove: ctx.actor.permissions.includes('wms.stock.approve_adjustment'),
        limitPaise: limit,
        actorUserId: ctx.actor.userId,
        submittedBy: a.submitted_by,
      });
      if (refusal === 'NOT_PERMITTED')
        throw new ForbiddenException('You cannot approve adjustments');
      if (refusal === 'SELF')
        throw new WmsError('SELF_APPROVAL', 'You cannot approve or reject your own adjustment');
      if (refusal === 'OWNER_REQUIRED')
        throw new WmsError(
          'APPROVAL_LIMIT_EXCEEDED',
          `${a.adjustment_no} is above the owner threshold: only the Owner can decide it`,
        );
      if (refusal === 'LIMIT_EXCEEDED')
        throw new WmsError(
          'APPROVAL_LIMIT_EXCEEDED',
          `${a.adjustment_no} is worth ₹${(total / 100).toFixed(2)}, above your approval limit of ₹${((limit ?? 0) / 100).toFixed(2)}`,
        );
      await m.query(
        `UPDATE wms.adjustments SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, decision, ctx.actor.userId, note ?? null],
      );
      if (a.approval_id)
        await m.query(
          `UPDATE wms.approvals SET status = $2, decided_by = $3, decided_at = now(), note = coalesce($4, note),
                  updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
          [a.approval_id, decision, ctx.actor.userId, note ?? null],
        );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: a.location_id,
        action: `adjustment.${decision}`,
        subjectKind: 'adjustment',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: note ?? null,
        after: { level: a.required_level, totalValuePaise: a.total_value_paise },
      });
      return { id, status: decision };
    });
  }

  /**
   * A count variance approved under the count limits (P9-BE-02): the adjustment is drafted,
   * recorded as approved by the variance approver and posted (`adjust_count`) in the caller's
   * transaction. The count approval replaces the adjustment approval chain.
   */
  async postFromCount(
    m: EntityManager,
    ctx: Ctx,
    input: {
      locationId: string;
      countTaskId: string;
      taskNo: string;
      level: WmsApprovalLevel;
      countedBy: string | null;
      note: string | null;
      lines: AdjustmentLineDto[];
    },
  ) {
    const draft = await this.create(
      ctx,
      {
        locationId: input.locationId,
        kind: 'count',
        reasonCode: 'count_correction',
        note: input.note ?? `Count ${input.taskNo}`,
        lines: input.lines,
      },
      m,
      { kind: 'count', id: input.countTaskId },
    );
    const [approval] = await m.query(
      `INSERT INTO wms.approvals (organisation_id, location_id, subject_kind, subject_id, required_permission,
          amount_paise, status, requested_by, decided_by, decided_at, note, created_by, updated_by)
       SELECT organisation_id, location_id, 'adjustment', id::text, 'wms.counts.approve', total_value_paise,
              'approved', $2, $3, now(), $4, $3, $3 FROM wms.adjustments WHERE id = $1 RETURNING id`,
      [draft.id, input.countedBy, ctx.actor.userId, `Count ${input.taskNo}`],
    );
    await m.query(
      `UPDATE wms.adjustments SET status = 'approved', required_level = $2, approval_id = $3, submitted_by = $4,
              submitted_at = now(), decided_by = $5, decided_at = now(), updated_by = $5, updated_at = now(),
              version = version + 1 WHERE id = $1`,
      [draft.id, input.level, approval.id, input.countedBy, ctx.actor.userId],
    );
    const posted = await this.postIn(m, ctx, draft.id);
    return { ...posted, adjustmentNo: draft.adjustmentNo };
  }

  /** Approved → posted: one ledger posting for all lines, then `wms.stock.adjusted`. */
  async post(ctx: Ctx, id: string) {
    return this.dataSource.transaction((m) => this.postIn(m, ctx, id));
  }

  private async postIn(m: EntityManager, ctx: Ctx, id: string) {
    {
      const a = await this.lock(m, ctx, id);
      if (a.status !== 'approved')
        throw new WmsError(
          'INVALID_STATUS',
          a.status === 'pending_approval'
            ? `${a.adjustment_no} is waiting for ${a.required_level} approval`
            : `Only approved adjustments can be posted (this one is ${a.status})`,
        );
      const lines: (ValuedLine & { id: string })[] = await m.query(
        `SELECT id, sku_id AS "skuId", bin_id AS "binId", to_bin_id AS "toBinId", batch_id AS "batchId", state,
                qty_delta::float AS "qtyDelta", unit_cost_paise::text AS "unitCostPaise", value_paise::int AS "valuePaise", note
           FROM wms.adjustment_lines WHERE adjustment_id = $1 ORDER BY line_no`,
        [id],
      );
      const result = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: a.location_id,
          reasonCode: ADJUSTMENT_LEDGER_REASON[a.kind],
          documentKind: 'adjustment',
          documentId: a.adjustment_no,
          actorUserId: ctx.actor.userId,
          clientEventId: `adjustment:${id}`,
          lines: lines.map((l) => toLedgerLine(a.kind, l)),
        },
        m,
      );
      await m.query(
        `UPDATE wms.adjustments SET status = 'posted', posted_by = $2, posted_at = now(), posting_id = $3,
                updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, ctx.actor.userId, result.postingId],
      );
      const payload: WmsStockAdjustedPayload = {
        adjustmentId: id,
        adjustmentNo: a.adjustment_no,
        locationId: a.location_id,
        kind: a.kind,
        reasonCode: a.reason_code,
        postingId: result.postingId,
        lines: lines.map((l) => ({
          skuId: l.skuId,
          binId: l.binId,
          batchId: l.batchId,
          state: l.state,
          qtyDelta: l.qtyDelta,
          unitCostPaise: l.unitCostPaise,
        })),
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.stock.adjusted',
        aggregateKind: 'adjustment',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: a.location_id,
        action: 'adjustment.posted',
        subjectKind: 'adjustment',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { postingId: result.postingId, totalValuePaise: a.total_value_paise },
      });
      return { id, status: 'posted' as const, postingId: result.postingId };
    }
  }

  async cancel(ctx: Ctx, id: string, reason?: string) {
    return this.dataSource.transaction(async (m) => {
      const a = await this.lock(m, ctx, id);
      if (!['draft', 'pending_approval', 'approved'].includes(a.status))
        throw new WmsError('INVALID_STATUS', `A ${a.status} adjustment cannot be cancelled`);
      await m.query(
        `UPDATE wms.adjustments SET status = 'cancelled', decision_note = coalesce($3, decision_note),
                updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, ctx.actor.userId, reason ?? null],
      );
      if (a.approval_id && a.status === 'pending_approval')
        await m.query(
          `UPDATE wms.approvals SET status = 'rejected', note = 'cancelled by requester', decided_at = now() WHERE id = $1`,
          [a.approval_id],
        );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: a.location_id,
        action: 'adjustment.cancelled',
        subjectKind: 'adjustment',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: reason ?? null,
      });
      return { id, status: 'cancelled' as const };
    });
  }

  // ------------------------------------------------------------------ internals

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<AdjustmentRow> {
    const [a]: AdjustmentRow[] = await m.query(
      `SELECT * FROM wms.adjustments WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!a) throw new NotFoundException(`Adjustment ${id} not found`);
    assertLocationInScope(ctx, a.location_id);
    return a;
  }

  private async currentLines(m: EntityManager, id: string): Promise<AdjustmentLineDto[]> {
    const rows = await m.query(
      `SELECT sku_id AS "skuId", bin_id AS "binId", to_bin_id AS "toBinId", batch_id AS "batchId", state,
              qty_delta::float AS "qtyDelta", note
         FROM wms.adjustment_lines WHERE adjustment_id = $1 ORDER BY line_no`,
      [id],
    );
    return rows.map((r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)),
    ) as AdjustmentLineDto[];
  }

  /** Validates lines against the location and values them at FIFO cost (task.md §7.5). */
  private async valueLines(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    kind: WmsAdjustmentKind,
    input: AdjustmentLineDto[],
    checkStock = true,
  ): Promise<ValuedLine[]> {
    const location = await loadLocation(m, ctx.organisationId, locationId);
    const skuIds = [...new Set(input.map((l) => l.skuId))];
    const skus = new Map<
      string,
      { code: string; is_batch_tracked: boolean; standard_cost_paise: string | null }
    >(
      (
        await m.query(
          `SELECT id, code, is_batch_tracked, standard_cost_paise FROM wms.skus WHERE organisation_id = $1 AND id = ANY($2)`,
          [ctx.organisationId, skuIds],
        )
      ).map((r: { id: string }) => [r.id, r]),
    );
    const binIds = [
      ...new Set(input.flatMap((l) => [l.binId, l.toBinId]).filter((x): x is string => !!x)),
    ];
    const bins = new Set<string>(
      (
        await m.query(`SELECT id FROM wms.bins WHERE location_id = $1 AND id = ANY($2)`, [
          locationId,
          binIds,
        ])
      ).map((r: { id: string }) => r.id),
    );
    const batchIds = [...new Set(input.map((l) => l.batchId).filter((x): x is string => !!x))];
    const batches = new Map<string, { sku_id: string; unit_cost_paise: string | null }>(
      (
        await m.query(
          `SELECT id, sku_id, unit_cost_paise FROM wms.batches WHERE organisation_id = $1 AND id = ANY($2)`,
          [ctx.organisationId, batchIds],
        )
      ).map((r: { id: string }) => [r.id, r]),
    );
    const consumed = new Map<string, number>();
    const out: ValuedLine[] = [];
    for (const [i, raw] of input.entries()) {
      const where = `line ${i + 1}`;
      const line: AdjustmentLineInput = {
        skuId: raw.skuId,
        binId: raw.binId ?? null,
        toBinId: raw.toBinId ?? null,
        batchId: raw.batchId ?? null,
        state: raw.state ?? 'available',
        qtyDelta: Number(raw.qtyDelta),
      };
      const problem = lineProblem(kind, line);
      if (problem) throw new BadRequestException(`${where}: ${problem}`);
      const sku = skus.get(line.skuId);
      if (!sku) throw new NotFoundException(`${where}: SKU ${line.skuId} not found`);
      if (location.kind === 'warehouse' && !line.binId)
        throw new BadRequestException(`${where}: a bin is required at a warehouse`);
      for (const b of [line.binId, line.toBinId])
        if (b && !bins.has(b))
          throw new NotFoundException(`${where}: bin ${b} is not at this location`);
      if (sku.is_batch_tracked && !line.batchId)
        throw new WmsError('BATCH_REQUIRED', `${where}: ${sku.code} is batch-tracked`);
      const batch = line.batchId ? batches.get(line.batchId) : undefined;
      if (line.batchId && (!batch || batch.sku_id !== line.skuId))
        throw new BadRequestException(`${where}: batch does not belong to ${sku.code}`);
      const qty = Math.abs(line.qtyDelta);
      if (line.qtyDelta < 0 && checkStock) {
        const [have] = await m.query(
          `SELECT coalesce(sum(qty), 0)::float AS q FROM wms.inventory_items
            WHERE location_id = $1 AND sku_id = $2 AND bin_id IS NOT DISTINCT FROM $3
              AND batch_id IS NOT DISTINCT FROM $4 AND state = $5`,
          [locationId, line.skuId, line.binId, line.batchId, line.state],
        );
        if (have.q + 1e-9 < qty)
          throw new WmsError(
            'INSUFFICIENT_AVAILABLE',
            `${where}: ${sku.code} has ${have.q} ${line.state} there, cannot remove ${qty}`,
          );
      }
      const fallback = Number(batch?.unit_cost_paise ?? sku.standard_cost_paise ?? 0);
      let valued: { valuePaise: number; unitCostPaise: number };
      if (line.qtyDelta < 0) {
        // FIFO estimate, consuming after earlier lines of the same SKU.
        const offset = consumed.get(line.skuId) ?? 0;
        const layers: { qty: number; cost: string }[] = await m.query(
          `SELECT qty_remaining::float AS qty, unit_cost_paise AS cost FROM wms.cost_layers
            WHERE location_id = $1 AND sku_id = $2 AND qty_remaining > 0 ORDER BY received_at, created_at`,
          [locationId, line.skuId],
        );
        let skip = offset;
        const remaining = layers
          .map((l) => {
            const used = Math.min(l.qty, skip);
            skip -= used;
            return { qty: l.qty - used, unitCostPaise: Number(l.cost) };
          })
          .filter((l) => l.qty > 0);
        valued = fifoValue(remaining, qty, fallback);
        consumed.set(line.skuId, offset + qty);
      } else {
        valued = { valuePaise: Math.round(qty * fallback), unitCostPaise: fallback };
      }
      out.push({
        ...line,
        note: raw.note ?? null,
        unitCostPaise: String(valued.unitCostPaise),
        valuePaise: valued.valuePaise,
      });
    }
    return out;
  }

  private async insertLines(
    m: EntityManager,
    organisationId: string,
    adjustmentId: string,
    lines: ValuedLine[],
  ): Promise<void> {
    for (const [i, l] of lines.entries())
      await m.query(
        `INSERT INTO wms.adjustment_lines (organisation_id, adjustment_id, line_no, sku_id, bin_id, to_bin_id, batch_id,
            state, qty_delta, unit_cost_paise, value_paise, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          organisationId,
          adjustmentId,
          i + 1,
          l.skuId,
          l.binId,
          l.toBinId ?? null,
          l.batchId,
          l.state,
          l.qtyDelta,
          l.unitCostPaise,
          l.valuePaise,
          l.note,
        ],
      );
  }

  private async thresholds(m: EntityManager, locationId: string) {
    const [p] = await m.query(
      `SELECT adjustment_approval_paise::bigint::float AS manager, adjustment_owner_approval_paise::bigint::float AS owner
         FROM wms.warehouse_profiles WHERE location_id = $1`,
      [locationId],
    );
    return p ? { managerPaise: p.manager, ownerPaise: p.owner } : DEFAULT_THRESHOLDS;
  }

  /** Personal approval limit at a location; null = no personal limit (task.md §6.1). */
  private async approvalLimit(m: EntityManager, ctx: Ctx, locationId: string) {
    if (!ctx.actor.userId) return null;
    const rows: { limit: string | null }[] = await m.query(
      `SELECT approval_limit_paise AS limit FROM wms.user_location_scopes
        WHERE organisation_id = $1 AND user_id = $2 AND is_active
          AND (location_id IS NULL OR location_id = $3) AND role_code IN ('warehouse_manager', 'owner')`,
      [ctx.organisationId, ctx.actor.userId, locationId],
    );
    if (rows.length === 0 || rows.some((r) => r.limit === null)) return null;
    return Math.max(...rows.map((r) => Number(r.limit)));
  }
}

function totalsOf(lines: ValuedLine[]) {
  let negativePaise = 0;
  let positivePaise = 0;
  for (const l of lines)
    if (l.qtyDelta < 0) negativePaise += l.valuePaise;
    else positivePaise += l.valuePaise;
  return { negativePaise, positivePaise };
}

function stringTotals(t: { negativePaise: number; positivePaise: number }) {
  return {
    negativeValuePaise: String(t.negativePaise),
    positiveValuePaise: String(t.positivePaise),
  };
}
