import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  WMS_COUNT_TASK_STATUSES,
  WmsCountPlanScope,
  WmsCountPlanSchedule,
  WmsCountPostedPayload,
  WmsCountTaskStatus,
} from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { nextDocNo } from '../common/document-no';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  scopedLocations,
} from '../common/request-context';
import { updatedRows } from '../inbound/inbound-support';
import { AdjustmentsService } from '../inventory/operations/adjustments.service';
import { loadLocation, refreshAndAnnounce, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import {
  accuracyPct,
  approvalLevelFor,
  classifyLine,
  CountLimits,
  countApprovalRefusal,
  DEFAULT_COUNT_LIMITS,
  mergeCount,
  nextRunOn,
  round3,
  variancePct,
} from './count-rules';
import {
  AccuracyQuery,
  CreateCountPlanDto,
  CreateCountTasksDto,
  ListCountPlansQuery,
  ListCountTasksQuery,
  ListVariancesQuery,
  SubmitCountDto,
  UpdateCountPlanDto,
} from './counts.dto';

/** States physically in a bin that a counter can see (picked / packed units are in totes). */
export const COUNTED_STATES = [
  'available',
  'reserved',
  'received',
  'qc_hold',
  'returned',
  'damaged',
];

interface TaskRow {
  id: string;
  task_no: string;
  location_id: string;
  bin_id: string;
  plan_id: string | null;
  source: string;
  status: WmsCountTaskStatus;
  blind: boolean;
  tolerance_pct: string;
  assigned_to: string | null;
  counted_by: string | null;
  counted_at: Date | null;
  recount_of: string | null;
  client_event_id: string | null;
  version: number;
}

const PLAN_COLUMNS = `p.id, p.plan_no AS "planNo", p.location_id AS "locationId", l.code AS "locationCode", p.name, p.scope,
  p.schedule, p.blind, p.tolerance_pct::float AS "tolerancePct", p.status, p.last_generated_at AS "lastGeneratedAt",
  p.next_run_on::text AS "nextRunOn",
  (SELECT count(*)::int FROM wms.count_tasks t WHERE t.plan_id = p.id AND t.status IN ('open', 'in_progress', 'submitted')) AS "openTasks",
  p.created_at AS "createdAt", p.version`;

const TASK_COLUMNS = `c.id, c.task_no AS "taskNo", c.location_id AS "locationId", l.code AS "locationCode", c.bin_id AS "binId",
  b.code AS "binCode", z.code AS "zoneCode", c.plan_id AS "planId", p.plan_no AS "planNo", p.name AS "planName", c.source,
  c.source_ref AS "sourceRef", c.reason_code AS "reasonCode", c.status, c.blind, c.tolerance_pct::float AS "tolerancePct",
  c.assigned_to AS "assignedTo", ${userName('c.assigned_to')} AS "assignedToName", c.counted_by AS "countedBy",
  ${userName('c.counted_by')} AS "countedByName", c.recount_of AS "recountOf", o.task_no AS "recountOfNo",
  (SELECT r.id FROM wms.count_tasks r WHERE r.recount_of = c.id ORDER BY r.created_at DESC LIMIT 1) AS "recountTaskId",
  c.started_at AS "startedAt", c.submitted_at AS "submittedAt", c.completed_at AS "completedAt",
  c.variance_lines AS "varianceLines", c.zero_variance AS "zeroVariance", c.note, c.created_at AS "createdAt", c.version`;
const TASK_FROM = `FROM wms.count_tasks c JOIN wms.bins b ON b.id = c.bin_id JOIN wms.zones z ON z.id = b.zone_id
  JOIN wms.locations l ON l.id = c.location_id LEFT JOIN wms.count_plans p ON p.id = c.plan_id
  LEFT JOIN wms.count_tasks o ON o.id = c.recount_of`;

const LINE_COLUMNS = `cl.id, cl.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", cl.batch_id AS "batchId",
  bt.batch_no AS "batchNo", cl.expected_qty::float AS "expectedQty", cl.counted_qty::float AS "countedQty",
  cl.variance_qty::float AS "varianceQty", cl.variance_value_paise::text AS "varianceValuePaise", cl.status,
  cl.approval_level AS "approvalLevel", cl.approved_by AS "approvedBy", ${userName('cl.approved_by')} AS "approvedByName",
  cl.approved_at AS "approvedAt", cl.adjustment_id AS "adjustmentId", a.adjustment_no AS "adjustmentNo",
  coalesce(cl.decision_note, cl.note) AS note, cl.counted_at AS "countedAt"`;
const LINE_FROM = `FROM wms.count_lines cl JOIN wms.skus s ON s.id = cl.sku_id LEFT JOIN wms.batches bt ON bt.id = cl.batch_id
  LEFT JOIN wms.adjustments a ON a.id = cl.adjustment_id`;

/**
 * Cycle counts (task.md §7.8, P9-BE-02). Plans (scope, schedule, blind / informed, tolerance)
 * generate one task per bin. A counter claims a task, counts and submits; the expected
 * quantity is the ledger as of the count time, so moves during the count reconcile and
 * offline counts are evaluated as of `occurred_at`. Variances above tolerance trigger a
 * recount by another user; the rest wait for approval by role limit and post as `adjust_count`
 * adjustments (P4), updating `last_counted_at`. While a task is open its bin is skipped by
 * pick allocation (bin lock), unless the warehouse reconciles with moves instead.
 */
@Injectable()
export class CountsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly adjustments: AdjustmentsService,
  ) {}

  // ---------------------------------------------------------------- plans
  async listPlans(ctx: Ctx, query: ListCountPlansQuery) {
    const parsed = parseListQuery(query, ['created_at', 'name', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['p.organisation_id = $1', '($2::uuid[] IS NULL OR p.location_id = ANY($2))'];
    if (query.status) {
      params.push(query.status);
      where.push(`p.status = $${params.length}`);
    }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`(p.name ILIKE $${params.length} OR p.plan_no ILIKE $${params.length})`);
    }
    const from = `FROM wms.count_plans p JOIN wms.locations l ON l.id = p.location_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { created_at: 'p.created_at', name: 'p.name', status: 'p.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT ${PLAN_COLUMNS} ${from} ORDER BY ${order} ${parsed.sort.direction}, p.id
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async getPlan(ctx: Ctx, id: string) {
    const plan = await this.planRow(this.dataSource.manager, ctx, id);
    const counts: { status: WmsCountTaskStatus; n: number }[] = await this.dataSource.query(
      `SELECT status, count(*)::int AS n FROM wms.count_tasks WHERE plan_id = $1 GROUP BY status`,
      [id],
    );
    const taskCounts = Object.fromEntries(
      WMS_COUNT_TASK_STATUSES.map((s) => [s, counts.find((c) => c.status === s)?.n ?? 0]),
    );
    const accuracy = await this.accuracy(ctx, {
      location_id: plan.locationId,
      plan_id: id,
      from: '2000-01-01',
    });
    return { ...plan, taskCounts, accuracy };
  }

  async createPlan(ctx: Ctx, dto: CreateCountPlanDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const location = await loadLocation(m, ctx.organisationId, dto.locationId);
      if (location.kind !== 'warehouse')
        throw new BadRequestException('Counts happen at a warehouse');
      await this.checkScope(m, dto.locationId, dto.scope);
      const [profile] = await m.query(
        `SELECT count_variance_pct::float AS pct FROM wms.warehouse_profiles WHERE location_id = $1`,
        [dto.locationId],
      );
      const planNo = await nextDocNo(m, 'count_plan_no_seq', 'CP', location.code);
      const [row] = await m.query(
        `INSERT INTO wms.count_plans (organisation_id, plan_no, location_id, name, scope, schedule, blind, tolerance_pct,
            next_run_on, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, current_date, $9, $9) RETURNING id`,
        [
          ctx.organisationId,
          planNo,
          dto.locationId,
          dto.name,
          JSON.stringify(dto.scope ?? {}),
          JSON.stringify(dto.schedule),
          dto.blind,
          dto.tolerancePct ?? profile?.pct ?? 2,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'count_plan.created',
        subjectKind: 'count_plan',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: {
          planNo,
          name: dto.name,
          scope: dto.scope,
          schedule: dto.schedule,
          blind: dto.blind,
        },
      });
      return this.planRow(m, ctx, row.id);
    });
  }

  async updatePlan(ctx: Ctx, id: string, dto: UpdateCountPlanDto) {
    return this.dataSource.transaction(async (m) => {
      const [p] = await m.query(
        `SELECT * FROM wms.count_plans WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [id, ctx.organisationId],
      );
      if (!p) throw new NotFoundException(`Count plan ${id} not found`);
      assertLocationInScope(ctx, p.location_id);
      assertVersion(p.version, dto.version, `Plan ${p.plan_no}`);
      if (p.status === 'archived') throw new WmsError('INVALID_STATUS', `${p.plan_no} is archived`);
      if (dto.scope) await this.checkScope(m, p.location_id, dto.scope);
      await m.query(
        `UPDATE wms.count_plans SET name = coalesce($2, name), scope = coalesce($3, scope), schedule = coalesce($4, schedule),
                blind = coalesce($5, blind), tolerance_pct = coalesce($6, tolerance_pct), status = coalesce($7, status),
                updated_by = $8, updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          id,
          dto.name ?? null,
          dto.scope ? JSON.stringify(dto.scope) : null,
          dto.schedule ? JSON.stringify(dto.schedule) : null,
          dto.blind ?? null,
          dto.tolerancePct ?? null,
          dto.status ?? null,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: p.location_id,
        action: 'count_plan.updated',
        subjectKind: 'count_plan',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: { name: p.name, status: p.status, blind: p.blind, tolerancePct: p.tolerance_pct },
        after: { ...dto },
      });
      return this.planRow(m, ctx, id);
    });
  }

  /** One task per bin in scope; bins with a count already open are skipped. */
  async generate(ctx: Ctx, id: string) {
    return this.dataSource.transaction(async (m) => {
      const [p] = await m.query(
        `SELECT p.*, l.code AS location_code FROM wms.count_plans p JOIN wms.locations l ON l.id = p.location_id
          WHERE p.id = $1 AND p.organisation_id = $2 FOR UPDATE OF p`,
        [id, ctx.organisationId],
      );
      if (!p) throw new NotFoundException(`Count plan ${id} not found`);
      assertLocationInScope(ctx, p.location_id);
      if (p.status !== 'active')
        throw new WmsError('INVALID_STATUS', `${p.plan_no} is ${p.status}`);
      const bins = await this.binsInScope(m, p.location_id, p.scope as WmsCountPlanScope);
      const taskIds: string[] = [];
      for (const bin of bins.free)
        taskIds.push(
          await this.insertTask(m, ctx, {
            locationId: p.location_id,
            locationCode: p.location_code,
            binId: bin,
            source: 'plan',
            sourceRef: p.plan_no,
            planId: id,
            blind: p.blind,
            tolerancePct: Number(p.tolerance_pct),
            note: null,
          }),
        );
      const schedule = p.schedule as WmsCountPlanSchedule;
      await m.query(
        `UPDATE wms.count_plans SET last_generated_at = now(), next_run_on = $2, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, nextRunOn(schedule, new Date())],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: p.location_id,
        action: 'count_plan.generated',
        subjectKind: 'count_plan',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { created: taskIds.length, skipped: bins.busy },
      });
      return { planId: id, created: taskIds.length, skipped: bins.busy, taskIds };
    });
  }

  // ---------------------------------------------------------------- tasks
  async listTasks(ctx: Ctx, query: ListCountTasksQuery) {
    const parsed = parseListQuery(
      query,
      ['created_at', 'task_no', 'status', 'bin'] as const,
      'DESC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['c.organisation_id = $1', '($2::uuid[] IS NULL OR c.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('c.status = ?', query.status);
    if (query.source) add('c.source = ?', query.source);
    if (query.plan_id) add('c.plan_id = ?', query.plan_id);
    if (query.assigned === 'me') add('c.assigned_to = ?', ctx.actor.userId);
    if (query.assigned === 'unassigned') where.push('c.assigned_to IS NULL');
    if (query.recount === 'true') where.push('c.recount_of IS NOT NULL');
    if (parsed.q) add('(c.task_no ILIKE ? OR b.code ILIKE ?)', `%${parsed.q}%`);
    const from = `${TASK_FROM} WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = {
      created_at: 'c.created_at',
      task_no: 'c.task_no',
      status: 'c.status',
      bin: 'b.code',
    }[parsed.sort.field];
    const rows = await this.dataSource.query(
      `SELECT ${TASK_COLUMNS} ${from} ORDER BY ${order} ${parsed.sort.direction}, c.id
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async createTasks(ctx: Ctx, dto: CreateCountTasksDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const location = await loadLocation(m, ctx.organisationId, dto.locationId);
      if (location.kind !== 'warehouse')
        throw new BadRequestException('Counts happen at a warehouse');
      const [profile] = await m.query(
        `SELECT count_variance_pct::float AS pct FROM wms.warehouse_profiles WHERE location_id = $1`,
        [dto.locationId],
      );
      const bins = await this.binsInScope(m, dto.locationId, {
        binIds: dto.binIds,
        onlyWithStock: false,
      });
      if (bins.free.length === 0 && bins.busy === 0)
        throw new BadRequestException('None of these bins is at this warehouse');
      const taskIds: string[] = [];
      for (const bin of bins.free)
        taskIds.push(
          await this.insertTask(m, ctx, {
            locationId: dto.locationId,
            locationCode: location.code,
            binId: bin,
            source: 'manual',
            sourceRef: null,
            planId: null,
            blind: dto.blind ?? true,
            tolerancePct: dto.tolerancePct ?? profile?.pct ?? 2,
            note: dto.note ?? null,
          }),
        );
      return { created: taskIds.length, skipped: bins.busy, taskIds };
    });
  }

  async getTask(
    ctx: Ctx,
    id: string,
    opts: { floor?: boolean } = {},
    m: EntityManager = this.dataSource.manager,
  ) {
    const [t] = await m.query(
      `SELECT ${TASK_COLUMNS} ${TASK_FROM} WHERE c.id = $1 AND c.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!t) throw new NotFoundException(`Count task ${id} not found`);
    assertLocationInScope(ctx, t.locationId);
    const counting = ['open', 'in_progress'].includes(t.status);
    const hidden =
      t.blind && counting && (opts.floor || !ctx.actor.permissions.includes('wms.counts.approve'));
    const expected = hidden
      ? []
      : await m.query(
          `SELECT i.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", i.batch_id AS "batchId",
                    bt.batch_no AS "batchNo", sum(i.qty)::float AS "expectedQty"
               FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id LEFT JOIN wms.batches bt ON bt.id = i.batch_id
              WHERE i.bin_id = $1 AND i.state = ANY($2) AND i.qty > 0
              GROUP BY i.sku_id, s.code, s.name, i.batch_id, bt.batch_no ORDER BY s.code, bt.batch_no`,
          [t.binId, COUNTED_STATES],
        );
    const lines = (
      await m.query(
        `SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE cl.task_id = $1 ORDER BY s.code, bt.batch_no`,
        [id],
      )
    ).map((l: { expectedQty: number; countedQty: number }) => ({
      ...l,
      variancePct: variancePct(l.expectedQty, l.countedQty),
    }));
    return { ...t, expectedHidden: hidden, expected, lines };
  }

  async claim(ctx: Ctx, id: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      await this.claimIn(m, ctx, t);
      return this.getTask(ctx, id, {}, m);
    });
  }

  async release(ctx: Ctx, id: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (t.status !== 'in_progress' && t.status !== 'open')
        throw new WmsError('INVALID_STATUS', `${t.task_no} is ${t.status}`);
      if (
        t.assigned_to &&
        t.assigned_to !== ctx.actor.userId &&
        !ctx.actor.permissions.includes('wms.counts.manage')
      )
        throw new ForbiddenException(`${t.task_no} belongs to another counter`);
      await m.query(
        `UPDATE wms.count_tasks SET status = 'open', assigned_to = NULL, updated_by = $2, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, ctx.actor.userId],
      );
      return this.getTask(ctx, id, {}, m);
    });
  }

  async cancel(ctx: Ctx, id: string, reason: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (!['open', 'in_progress'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `${t.task_no} is ${t.status}`);
      await m.query(
        `UPDATE wms.count_tasks SET status = 'cancelled', cancel_reason = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, reason, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: 'count_task.cancelled',
        subjectKind: 'count_task',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason,
      });
      return this.getTask(ctx, id, {}, m);
    });
  }

  /**
   * Submit a count. Expected = ledger as of the count time; positions not counted count as 0.
   * Zero variance → match; above tolerance on a first count → recount task (another user);
   * the rest → pending approval. A replay with the same client event id returns the task.
   */
  async submit(ctx: Ctx, id: string, dto: SubmitCountDto, opts: { floor?: boolean } = {}) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (dto.clientEventId && t.client_event_id === dto.clientEventId)
        return this.getTask(ctx, id, opts, m);
      if (!['open', 'in_progress'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `${t.task_no} is ${t.status}`);
      if (t.status === 'open' || t.assigned_to !== ctx.actor.userId) await this.claimIn(m, ctx, t);
      if (dto.lines.length === 0 && !dto.emptyBin)
        throw new BadRequestException('Nothing counted: confirm the bin is empty');
      const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
      if (occurredAt.getTime() > Date.now() + 5 * 60_000)
        throw new BadRequestException('occurredAt is in the future');
      const counted: { skuId: string; batchId: string | null; qty: number }[] = [];
      for (const l of dto.lines)
        counted.push({
          skuId: l.skuId,
          batchId: await this.resolveBatch(m, ctx, l.skuId, l.batchId, l.batchNo),
          qty: l.countedQty,
        });
      const expected: { skuId: string; batchId: string | null; qty: number }[] = await m.query(
        `SELECT sku_id AS "skuId", batch_id AS "batchId",
                (sum(CASE WHEN to_bin_id = $1 AND to_state = ANY($3) THEN qty ELSE 0 END)
                 - sum(CASE WHEN from_bin_id = $1 AND from_state = ANY($3) THEN qty ELSE 0 END))::float AS qty
           FROM wms.stock_ledger WHERE location_id = $2 AND (to_bin_id = $1 OR from_bin_id = $1) AND occurred_at <= $4
          GROUP BY sku_id, batch_id`,
        [t.bin_id, t.location_id, COUNTED_STATES, occurredAt],
      );
      const merged = mergeCount(
        expected.filter((e) => Math.abs(e.qty) > 1e-9),
        counted,
      );
      const isRecount = !!t.recount_of;
      const tolerance = Number(t.tolerance_pct);
      const costs = await this.unitCosts(m, t.location_id, merged);
      const limits = await this.limits(m, t.location_id);
      let pending = 0;
      let recount = 0;
      let variances = 0;
      for (const row of merged) {
        const status = classifyLine({
          expected: row.expected,
          counted: row.counted,
          tolerancePct: tolerance,
          isRecount,
        });
        const variance = round3(row.counted - row.expected);
        const cost = costs.get(`${row.skuId}|${row.batchId ?? ''}`) ?? 0;
        const value = Math.round(Math.abs(variance) * cost);
        if (variance !== 0) variances += 1;
        if (status === 'pending_approval') pending += 1;
        if (status === 'recount') recount += 1;
        await m.query(
          `INSERT INTO wms.count_lines (organisation_id, task_id, sku_id, batch_id, expected_qty, counted_qty, variance_qty,
              unit_cost_paise, variance_value_paise, approval_level, status, counted_at, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            ctx.organisationId,
            id,
            row.skuId,
            row.batchId,
            Math.max(0, row.expected),
            row.counted,
            variance,
            cost,
            value,
            status === 'pending_approval' ? approvalLevelFor(value, limits) : null,
            status,
            occurredAt,
            dto.note ?? null,
          ],
        );
      }
      let recountTaskId: string | null = null;
      if (recount > 0) {
        const [loc] = await m.query(`SELECT code FROM wms.locations WHERE id = $1`, [
          t.location_id,
        ]);
        recountTaskId = await this.insertTask(m, ctx, {
          locationId: t.location_id,
          locationCode: loc.code,
          binId: t.bin_id,
          source: t.source as 'plan' | 'manual' | 'short_pick',
          sourceRef: t.task_no,
          planId: t.plan_id,
          blind: t.blind,
          tolerancePct: tolerance,
          note: `Recount of ${t.task_no}: ${recount} line(s) above ${tolerance}% tolerance`,
          recountOf: id,
        });
      }
      const status: WmsCountTaskStatus = pending > 0 ? 'submitted' : 'completed';
      await m.query(
        `UPDATE wms.count_tasks SET status = $2, counted_by = $3, counted_at = $4, submitted_at = now(),
                variance_lines = $5, zero_variance = $6, client_event_id = $7, note = coalesce($8, note),
                completed_at = CASE WHEN $2 = 'completed' THEN now() END,
                updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          id,
          status,
          ctx.actor.userId,
          occurredAt,
          variances,
          variances === 0,
          dto.clientEventId ?? null,
          dto.note ?? null,
        ],
      );
      if (status === 'completed') await this.finish(m, ctx, t, occurredAt, recountTaskId === null);
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.count_task.submitted',
        aggregateKind: 'count_task',
        aggregateId: id,
        payload: {
          countTaskId: id,
          taskNo: t.task_no,
          locationId: t.location_id,
          binId: t.bin_id,
          lines: merged.length,
          varianceLines: variances,
          pendingApproval: pending,
          recountTaskId,
        },
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: 'count_task.submitted',
        subjectKind: 'count_task',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { lines: merged.length, variances, pending, recount, recountTaskId, occurredAt },
      });
      return this.getTask(ctx, id, opts, m);
    });
  }

  async approveVariance(ctx: Ctx, taskId: string, lineId: string, note?: string) {
    return this.decide(ctx, taskId, lineId, 'approve', note);
  }

  async rejectVariance(ctx: Ctx, taskId: string, lineId: string, note: string) {
    return this.decide(ctx, taskId, lineId, 'reject', note);
  }

  async listVariances(ctx: Ctx, query: ListVariancesQuery) {
    const parsed = parseListQuery(query, ['counted_at', 'value'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
      query.status ?? 'pending_approval',
    ];
    const where = [
      'cl.organisation_id = $1',
      '($2::uuid[] IS NULL OR c.location_id = ANY($2))',
      'cl.status = $3',
    ];
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(
        `(c.task_no ILIKE $${params.length} OR b.code ILIKE $${params.length} OR s.code ILIKE $${params.length})`,
      );
    }
    const from = `${LINE_FROM} JOIN wms.count_tasks c ON c.id = cl.task_id JOIN wms.bins b ON b.id = c.bin_id
      JOIN wms.locations l ON l.id = c.location_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { counted_at: 'cl.counted_at', value: 'cl.variance_value_paise' }[
      parsed.sort.field
    ];
    const rows: (Record<string, unknown> & {
      varianceValuePaise: string;
      approvalLevel: 'supervisor' | 'manager' | 'owner';
      countedBy: string | null;
      locationId: string;
      expectedQty: number;
      countedQty: number;
    })[] = await this.dataSource.query(
      `SELECT ${LINE_COLUMNS}, c.id AS "taskId", c.task_no AS "taskNo", b.code AS "binCode", c.location_id AS "locationId",
              l.code AS "locationCode", c.counted_by AS "countedBy", ${userName('c.counted_by')} AS "countedByName"
         ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, cl.id LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    const limitsByLocation = new Map<string, CountLimits>();
    const out = [];
    for (const r of rows) {
      if (!limitsByLocation.has(r.locationId))
        limitsByLocation.set(
          r.locationId,
          await this.limits(this.dataSource.manager, r.locationId),
        );
      const refusal =
        r.status === 'pending_approval'
          ? countApprovalRefusal({
              level: r.approvalLevel,
              valuePaise: Number(r.varianceValuePaise),
              roles: ctx.actor.roles,
              canApprove: ctx.actor.permissions.includes('wms.counts.approve'),
              actorUserId: ctx.actor.userId,
              countedBy: r.countedBy,
              limits: limitsByLocation.get(r.locationId)!,
              personalLimitPaise: await this.personalLimit(
                this.dataSource.manager,
                ctx,
                r.locationId,
              ),
            })
          : 'NOT_PERMITTED';
      out.push({
        ...r,
        variancePct: variancePct(r.expectedQty, r.countedQty),
        canApprove: refusal === null,
        refusal: r.status === 'pending_approval' ? refusal : null,
      });
    }
    return toListResponse(out, total, parsed);
  }

  /** Accuracy = bins with zero variance ÷ bins counted (first counts; recounts excluded). */
  async accuracy(ctx: Ctx, query: AccuracyQuery) {
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
      query.from ?? new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
      query.to ?? null,
      query.plan_id ?? null,
    ];
    const where = `c.organisation_id = $1 AND ($2::uuid[] IS NULL OR c.location_id = ANY($2))
      AND c.status IN ('submitted', 'completed') AND c.recount_of IS NULL AND c.submitted_at >= $3::date
      AND ($4::date IS NULL OR c.submitted_at < $4::date + 1) AND ($5::uuid IS NULL OR c.plan_id = $5)`;
    const byZone: {
      zoneCode: string;
      binsCounted: number;
      binsZeroVariance: number;
    }[] = await this.dataSource.query(
      `SELECT z.code AS "zoneCode", count(DISTINCT c.bin_id)::int AS "binsCounted",
              count(DISTINCT c.bin_id) FILTER (WHERE c.zero_variance)::int AS "binsZeroVariance"
         FROM wms.count_tasks c JOIN wms.bins b ON b.id = c.bin_id JOIN wms.zones z ON z.id = b.zone_id
        WHERE ${where} GROUP BY z.code ORDER BY z.code`,
      params,
    );
    const [totals] = await this.dataSource.query(
      `SELECT count(*)::int AS "binsCounted", count(*) FILTER (WHERE c.zero_variance)::int AS "binsZeroVariance",
              coalesce(sum(c.variance_lines), 0)::int AS "linesWithVariance",
              coalesce((SELECT sum(cl.variance_qty) FROM wms.count_lines cl JOIN wms.count_tasks c2 ON c2.id = cl.task_id
                         WHERE cl.status = 'posted' AND c2.organisation_id = $1
                           AND ($2::uuid[] IS NULL OR c2.location_id = ANY($2)) AND c2.submitted_at >= $3::date
                           AND ($4::date IS NULL OR c2.submitted_at < $4::date + 1)
                           AND ($5::uuid IS NULL OR c2.plan_id = $5)), 0)::float AS "netVarianceQty",
              (SELECT count(*)::int FROM wms.count_lines cl JOIN wms.count_tasks c3 ON c3.id = cl.task_id
                WHERE cl.status = 'pending_approval' AND c3.organisation_id = $1
                  AND ($2::uuid[] IS NULL OR c3.location_id = ANY($2)) AND ($5::uuid IS NULL OR c3.plan_id = $5)) AS "pendingApprovals"
         FROM wms.count_tasks c WHERE ${where}`,
      params,
    );
    return {
      ...totals,
      accuracyPct: accuracyPct(totals.binsCounted, totals.binsZeroVariance),
      byZone: byZone.map((z) => ({
        ...z,
        accuracyPct: accuracyPct(z.binsCounted, z.binsZeroVariance),
      })),
    };
  }

  // ---------------------------------------------------------------- internals
  private async decide(
    ctx: Ctx,
    taskId: string,
    lineId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, taskId);
      const [line] = await m.query(
        `SELECT * FROM wms.count_lines WHERE id = $1 AND task_id = $2 FOR UPDATE`,
        [lineId, taskId],
      );
      if (!line) throw new NotFoundException(`Line ${lineId} is not on ${t.task_no}`);
      if (line.status !== 'pending_approval')
        throw new WmsError('INVALID_STATUS', `This variance is ${line.status}`);
      const limits = await this.limits(m, t.location_id);
      const refusal = countApprovalRefusal({
        level: line.approval_level,
        valuePaise: Number(line.variance_value_paise),
        roles: ctx.actor.roles,
        canApprove: ctx.actor.permissions.includes('wms.counts.approve'),
        actorUserId: ctx.actor.userId,
        countedBy: t.counted_by,
        limits,
        personalLimitPaise: await this.personalLimit(m, ctx, t.location_id),
      });
      if (refusal === 'NOT_PERMITTED') throw new ForbiddenException('You cannot approve counts');
      if (refusal === 'SELF')
        throw new WmsError('SELF_APPROVAL', 'You cannot approve or reject your own count');
      if (refusal === 'LIMIT_EXCEEDED')
        throw new WmsError(
          'APPROVAL_LIMIT_EXCEEDED',
          `This variance is worth ₹${(Number(line.variance_value_paise) / 100).toFixed(2)}: it needs ${line.approval_level} approval`,
        );
      let adjustmentId: string | null = null;
      let adjustmentNo: string | null = null;
      if (decision === 'approve') {
        // Short-pick holds on this position are settled by the count.
        await this.releaseShortPickHolds(m, ctx, t, line.sku_id);
        const posted = await this.adjustments.postFromCount(m, ctx, {
          locationId: t.location_id,
          countTaskId: t.id,
          taskNo: t.task_no,
          level:
            line.approval_level === 'owner'
              ? 'owner'
              : line.approval_level === 'manager'
                ? 'manager'
                : 'none',
          countedBy: t.counted_by,
          note: note ?? `Count ${t.task_no}`,
          lines: [
            {
              skuId: line.sku_id,
              binId: t.bin_id,
              batchId: line.batch_id ?? undefined,
              state: 'available',
              qtyDelta: Number(line.variance_qty),
            },
          ],
        });
        adjustmentId = posted.id;
        adjustmentNo = posted.adjustmentNo;
      }
      await m.query(
        `UPDATE wms.count_lines SET status = $2, approved_by = $3, approved_at = now(), decision_note = $4,
                adjustment_id = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          lineId,
          decision === 'approve' ? 'posted' : 'rejected',
          ctx.actor.userId,
          note ?? null,
          adjustmentId,
        ],
      );
      if (decision === 'approve') {
        const payload: WmsCountPostedPayload = {
          countTaskId: t.id,
          taskNo: t.task_no,
          locationId: t.location_id,
          binId: t.bin_id,
          adjustmentId: adjustmentId!,
          adjustmentNo: adjustmentNo!,
          variances: [
            {
              lineId,
              skuId: line.sku_id,
              batchId: line.batch_id,
              expectedQty: Number(line.expected_qty),
              countedQty: Number(line.counted_qty),
              varianceQty: Number(line.variance_qty),
              varianceValuePaise: String(line.variance_value_paise),
            },
          ],
        };
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.count.posted',
          aggregateKind: 'count_task',
          aggregateId: t.id,
          payload: payload as unknown as Record<string, unknown>,
        });
      }
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: decision === 'approve' ? 'count.approved' : 'count.rejected',
        subjectKind: 'count_task',
        subjectId: t.id,
        actorUserId: ctx.actor.userId,
        reason: note ?? null,
        after: {
          lineId,
          varianceQty: Number(line.variance_qty),
          level: line.approval_level,
          adjustmentId,
        },
      });
      const [{ left }] = await m.query(
        `SELECT count(*)::int AS left FROM wms.count_lines WHERE task_id = $1 AND status = 'pending_approval'`,
        [taskId],
      );
      if (left === 0 && t.status === 'submitted') {
        await m.query(
          `UPDATE wms.count_tasks SET status = 'completed', completed_at = now(), updated_by = $2, updated_at = now(),
                  version = version + 1 WHERE id = $1`,
          [taskId, ctx.actor.userId],
        );
        await this.finish(m, ctx, t, t.counted_at ?? new Date(), true);
      }
      return this.getTask(ctx, taskId, {}, m);
    });
  }

  /** Task done: the bin was counted; settle short-pick holds unless a recount is pending. */
  private async finish(m: EntityManager, ctx: Ctx, t: TaskRow, countedAt: Date, settled: boolean) {
    await m.query(
      `UPDATE wms.bins SET last_counted_at = greatest(coalesce(last_counted_at, $2), $2) WHERE id = $1`,
      [t.bin_id, countedAt],
    );
    if (settled) await this.releaseShortPickHolds(m, ctx, t, null);
  }

  private async releaseShortPickHolds(
    m: EntityManager,
    ctx: Ctx,
    t: TaskRow,
    skuId: string | null,
  ) {
    const released = updatedRows<{ id: string; sku_id: string }>(
      await m.query(
        `UPDATE wms.holds h SET released_at = now(), released_by = $3, release_reason = $4, updated_by = $3,
                updated_at = now(), version = h.version + 1
           FROM wms.inventory_items i
          WHERE h.scope_kind = 'item' AND h.scope_id = i.id AND h.released_at IS NULL AND i.bin_id = $1
            AND ($2::uuid IS NULL OR i.sku_id = $2) AND h.note LIKE 'Short pick on %'
          RETURNING h.id, i.sku_id`,
        [t.bin_id, skuId, ctx.actor.userId, `Settled by count ${t.task_no}`],
      ),
    );
    if (released.length)
      await refreshAndAnnounce(
        m,
        this.outbox,
        ctx.organisationId,
        t.location_id,
        released.map((r) => r.sku_id),
        { reasonCode: 'hold_released', documentKind: 'count', documentId: t.task_no },
      );
  }

  private async claimIn(m: EntityManager, ctx: Ctx, t: TaskRow) {
    if (!['open', 'in_progress'].includes(t.status))
      throw new WmsError('INVALID_STATUS', `${t.task_no} is ${t.status}`);
    if (t.assigned_to && t.assigned_to !== ctx.actor.userId && t.status === 'in_progress')
      throw new WmsError('TASK_CLAIMED', `${t.task_no} is being counted by someone else`);
    if (t.recount_of) {
      const [first] = await m.query(
        `SELECT counted_by, task_no FROM wms.count_tasks WHERE id = $1`,
        [t.recount_of],
      );
      if (first?.counted_by && first.counted_by === ctx.actor.userId)
        throw new WmsError(
          'RECOUNT_SAME_USER',
          `${t.task_no} recounts ${first.task_no}: a different person must count it`,
        );
    }
    await m.query(
      `UPDATE wms.count_tasks SET status = 'in_progress', assigned_to = $2, started_at = coalesce(started_at, now()),
              updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [t.id, ctx.actor.userId],
    );
    t.status = 'in_progress';
    t.assigned_to = ctx.actor.userId;
  }

  private async insertTask(
    m: EntityManager,
    ctx: Ctx,
    i: {
      locationId: string;
      locationCode: string;
      binId: string;
      source: 'plan' | 'manual' | 'short_pick';
      sourceRef: string | null;
      planId: string | null;
      blind: boolean;
      tolerancePct: number;
      note: string | null;
      recountOf?: string;
    },
  ): Promise<string> {
    const taskNo = await nextDocNo(m, 'count_task_no_seq', 'CT', i.locationCode);
    const [row] = await m.query(
      `INSERT INTO wms.count_tasks (organisation_id, task_no, location_id, plan_id, bin_id, source, source_ref, blind,
          tolerance_pct, recount_of, note, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12) RETURNING id`,
      [
        ctx.organisationId,
        taskNo,
        i.locationId,
        i.planId,
        i.binId,
        i.source,
        i.sourceRef,
        i.blind,
        i.tolerancePct,
        i.recountOf ?? null,
        i.note,
        ctx.actor.userId,
      ],
    );
    await this.outbox.enqueue(m, {
      organisationId: ctx.organisationId,
      eventType: 'wms.count_task.created',
      aggregateKind: 'count_task',
      aggregateId: row.id,
      payload: {
        countTaskId: row.id,
        taskNo,
        locationId: i.locationId,
        binId: i.binId,
        source: i.source,
        sourceRef: i.sourceRef,
        recountOf: i.recountOf ?? null,
      },
    });
    return row.id;
  }

  /** Bins a scope covers at a warehouse; `busy` = bins skipped because a count is open. */
  private async binsInScope(
    m: EntityManager,
    locationId: string,
    scope: WmsCountPlanScope,
  ): Promise<{ free: string[]; busy: number }> {
    const rows: { id: string; busy: boolean }[] = await m.query(
      `SELECT b.id, EXISTS (SELECT 1 FROM wms.count_tasks c WHERE c.bin_id = b.id AND c.status IN ('open', 'in_progress')) AS busy
         FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
        WHERE b.location_id = $1 AND b.status <> 'blocked'
          AND ($2::uuid[] IS NULL OR b.zone_id = ANY($2))
          AND ($3::uuid[] IS NULL OR b.id = ANY($3))
          AND ($4::uuid[] IS NULL OR EXISTS (SELECT 1 FROM wms.inventory_items i WHERE i.bin_id = b.id AND i.sku_id = ANY($4) AND i.qty > 0))
          AND ($5::text[] IS NULL OR EXISTS (SELECT 1 FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id
                 WHERE i.bin_id = b.id AND i.qty > 0 AND s.abc_class = ANY($5)))
          AND (NOT $6 OR EXISTS (SELECT 1 FROM wms.inventory_items i WHERE i.bin_id = b.id AND i.qty > 0 AND i.state = ANY($8)))
          AND ($7::int IS NULL OR b.last_counted_at IS NULL OR b.last_counted_at < now() - make_interval(days => $7))
        ORDER BY z.pick_sequence_start, b.pick_sequence, b.code`,
      [
        locationId,
        scope.zoneIds?.length ? scope.zoneIds : null,
        scope.binIds?.length ? scope.binIds : null,
        scope.skuIds?.length ? scope.skuIds : null,
        scope.abcClasses?.length ? scope.abcClasses : null,
        scope.onlyWithStock ?? true,
        scope.notCountedForDays ?? null,
        COUNTED_STATES,
      ],
    );
    return {
      free: rows.filter((r) => !r.busy).map((r) => r.id),
      busy: rows.filter((r) => r.busy).length,
    };
  }

  private async checkScope(m: EntityManager, locationId: string, scope: WmsCountPlanScope) {
    if (scope.zoneIds?.length) {
      const [{ n }] = await m.query(
        `SELECT count(*)::int AS n FROM wms.zones WHERE location_id = $1 AND id = ANY($2)`,
        [locationId, scope.zoneIds],
      );
      if (n !== new Set(scope.zoneIds).size)
        throw new BadRequestException('Every zone must be at this warehouse');
    }
    if (scope.binIds?.length) {
      const [{ n }] = await m.query(
        `SELECT count(*)::int AS n FROM wms.bins WHERE location_id = $1 AND id = ANY($2)`,
        [locationId, scope.binIds],
      );
      if (n !== new Set(scope.binIds).size)
        throw new BadRequestException('Every bin must be at this warehouse');
    }
  }

  private async resolveBatch(
    m: EntityManager,
    ctx: Ctx,
    skuId: string,
    batchId?: string,
    batchNo?: string,
  ): Promise<string | null> {
    if (batchId) {
      const [b] = await m.query(`SELECT id FROM wms.batches WHERE id = $1 AND sku_id = $2`, [
        batchId,
        skuId,
      ]);
      if (!b) throw new BadRequestException('Batch does not belong to this SKU');
      return b.id;
    }
    if (batchNo) {
      const [b] = await m.query(
        `SELECT id FROM wms.batches WHERE organisation_id = $1 AND sku_id = $2 AND batch_no = $3`,
        [ctx.organisationId, skuId, batchNo],
      );
      if (!b) throw new BadRequestException(`Batch ${batchNo} is not on file for this SKU`);
      return b.id;
    }
    const [sku] = await m.query(
      `SELECT code, is_batch_tracked FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
      [skuId, ctx.organisationId],
    );
    if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);
    if (sku.is_batch_tracked)
      throw new WmsError('BATCH_REQUIRED', `${sku.code} is batch-tracked: scan or enter the batch`);
    return null;
  }

  /** Value per unit for a variance: oldest FIFO layer, else batch cost, else standard cost. */
  private async unitCosts(
    m: EntityManager,
    locationId: string,
    rows: { skuId: string; batchId: string | null }[],
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const r of rows) {
      const [c] = await m.query(
        `SELECT coalesce(
            (SELECT unit_cost_paise FROM wms.cost_layers WHERE location_id = $1 AND sku_id = $2 AND qty_remaining > 0
              ORDER BY received_at, created_at LIMIT 1),
            (SELECT unit_cost_paise FROM wms.batches WHERE id = $3),
            (SELECT standard_cost_paise FROM wms.skus WHERE id = $2), 0)::float AS cost`,
        [locationId, r.skuId, r.batchId],
      );
      out.set(`${r.skuId}|${r.batchId ?? ''}`, c.cost);
    }
    return out;
  }

  private async limits(m: EntityManager, locationId: string): Promise<CountLimits> {
    const [p] = await m.query(
      `SELECT count_supervisor_limit_paise::float AS sup, count_manager_limit_paise::float AS mgr
         FROM wms.warehouse_profiles WHERE location_id = $1`,
      [locationId],
    );
    return p ? { supervisorPaise: p.sup, managerPaise: p.mgr } : DEFAULT_COUNT_LIMITS;
  }

  /** A Warehouse manager's personal approval limit at a location (null = role limit). */
  private async personalLimit(m: EntityManager, ctx: Ctx, locationId: string) {
    if (!ctx.actor.userId) return null;
    const rows: { limit: string | null }[] = await m.query(
      `SELECT approval_limit_paise AS limit FROM wms.user_location_scopes
        WHERE organisation_id = $1 AND user_id = $2 AND is_active AND role_code = 'warehouse_manager'
          AND (location_id IS NULL OR location_id = $3)`,
      [ctx.organisationId, ctx.actor.userId, locationId],
    );
    const set = rows.filter((r) => r.limit !== null).map((r) => Number(r.limit));
    return set.length ? Math.max(...set) : null;
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<TaskRow> {
    const [t]: TaskRow[] = await m.query(
      `SELECT * FROM wms.count_tasks WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!t) throw new NotFoundException(`Count task ${id} not found`);
    assertLocationInScope(ctx, t.location_id);
    return t;
  }

  private async planRow(m: EntityManager, ctx: Ctx, id: string) {
    const [p] = await m.query(
      `SELECT ${PLAN_COLUMNS} FROM wms.count_plans p JOIN wms.locations l ON l.id = p.location_id
        WHERE p.id = $1 AND p.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!p) throw new NotFoundException(`Count plan ${id} not found`);
    assertLocationInScope(ctx, p.locationId);
    return p;
  }
}
