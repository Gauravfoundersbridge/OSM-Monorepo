import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WmsPutawayCompletedPayload, WmsPutawayConditions } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  scopedLocations,
} from '../common/request-context';
import { LedgerService } from '../inventory/ledger/ledger.service';
import { requireReason, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import { daysUntil } from './grn-rules';
import {
  AssignPutawayDto,
  CompletePutawayDto,
  CreatePutawayRuleDto,
  ListPutawayQuery,
  ListPutawayRulesQuery,
  UpdatePutawayRuleDto,
} from './inbound.dto';
import { nextInboundNo, num, updatedRows } from './inbound-support';
import {
  CandidateBin,
  PutawayItem,
  PutawayRule,
  suggestPutaway,
  Suggestion,
} from './putaway-engine';

interface TaskRow {
  id: string;
  task_no: string;
  location_id: string;
  grn_id: string;
  grn_line_id: string;
  sku_id: string;
  batch_id: string | null;
  qty: string;
  qty_done: string;
  from_bin_id: string;
  suggested_bin_id: string | null;
  status: string;
  started_at: Date | null;
}

export interface NewPutawayTask {
  locationId: string;
  locationCode: string;
  grnId: string;
  grnLineId: string;
  skuId: string;
  batchId: string | null;
  qty: number;
  fromBinId: string;
  vendorPartyId: string | null;
}

/**
 * Put-away (task.md §7.6, P5-BE-05/06): rules, ranked bin suggestions, tasks and their
 * execution. Completing a task posts `putaway` (received → available) through the ledger,
 * possibly split across bins; a bin other than the suggestion needs an override reason.
 * Stock becomes sellable only here.
 */
@Injectable()
export class PutawayService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // ---------------------------------------------------------------- rules
  async listRules(ctx: Ctx, query: ListPutawayRulesQuery) {
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    return this.dataSource.query(
      `SELECT r.id, r.location_id AS "locationId", l.code AS "locationCode", r.priority, r.name, r.conditions,
              r.target_kind AS "targetKind", r.target_zone_id AS "targetZoneId", z.code AS "targetZoneCode",
              r.target_bin_id AS "targetBinId", b.code AS "targetBinCode", r.is_active AS "isActive", r.version
         FROM wms.putaway_rules r JOIN wms.locations l ON l.id = r.location_id
         LEFT JOIN wms.zones z ON z.id = r.target_zone_id LEFT JOIN wms.bins b ON b.id = r.target_bin_id
        WHERE r.organisation_id = $1 AND ($2::uuid[] IS NULL OR r.location_id = ANY($2))
        ORDER BY l.code, r.priority, r.name`,
      [ctx.organisationId, query.location_id ? [query.location_id] : scopedLocations(ctx)],
    );
  }

  async createRule(ctx: Ctx, dto: CreatePutawayRuleDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      await this.checkRuleTarget(m, ctx, dto.locationId, dto);
      const [row] = await m.query(
        `INSERT INTO wms.putaway_rules (organisation_id, location_id, priority, name, conditions, target_kind,
            target_zone_id, target_bin_id, is_active, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING id, version`,
        [
          ctx.organisationId,
          dto.locationId,
          dto.priority,
          dto.name,
          JSON.stringify(dto.conditions ?? {}),
          dto.targetKind,
          dto.targetZoneId ?? null,
          dto.targetBinId ?? null,
          dto.isActive ?? true,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'putaway_rule.created',
        subjectKind: 'putaway_rule',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: { ...dto },
      });
      return { id: row.id, version: row.version };
    });
  }

  async updateRule(ctx: Ctx, id: string, dto: UpdatePutawayRuleDto) {
    return this.dataSource.transaction(async (m) => {
      const [rule] = await m.query(
        `SELECT * FROM wms.putaway_rules WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [id, ctx.organisationId],
      );
      if (!rule) throw new NotFoundException(`Put-away rule ${id} not found`);
      assertLocationInScope(ctx, rule.location_id);
      assertVersion(rule.version, dto.version, 'Put-away rule');
      const next = {
        priority: dto.priority ?? rule.priority,
        name: dto.name ?? rule.name,
        conditions: dto.conditions ?? rule.conditions,
        targetKind: dto.targetKind ?? rule.target_kind,
        targetZoneId: dto.targetZoneId !== undefined ? dto.targetZoneId : rule.target_zone_id,
        targetBinId: dto.targetBinId !== undefined ? dto.targetBinId : rule.target_bin_id,
        isActive: dto.isActive ?? rule.is_active,
      };
      await this.checkRuleTarget(m, ctx, rule.location_id, next);
      await m.query(
        `UPDATE wms.putaway_rules SET priority = $2, name = $3, conditions = $4, target_kind = $5, target_zone_id = $6,
                target_bin_id = $7, is_active = $8, updated_by = $9, updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          id,
          next.priority,
          next.name,
          JSON.stringify(next.conditions),
          next.targetKind,
          next.targetZoneId,
          next.targetBinId,
          next.isActive,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: rule.location_id,
        action: 'putaway_rule.updated',
        subjectKind: 'putaway_rule',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: { priority: rule.priority, targetKind: rule.target_kind, isActive: rule.is_active },
        after: next,
      });
      return { id, version: rule.version + 1 };
    });
  }

  private async checkRuleTarget(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    t: { targetKind: string; targetZoneId?: string | null; targetBinId?: string | null },
  ): Promise<void> {
    if (t.targetKind === 'zone') {
      if (!t.targetZoneId) throw new BadRequestException('A zone rule needs a target zone');
      const [zone] = await m.query(
        `SELECT kind FROM wms.zones WHERE id = $1 AND location_id = $2 AND organisation_id = $3`,
        [t.targetZoneId, locationId, ctx.organisationId],
      );
      if (!zone) throw new NotFoundException('Target zone is not at this warehouse');
      if (!['pick', 'bulk'].includes(zone.kind))
        throw new BadRequestException('Put-away targets must be pick or bulk zones');
    }
    if (t.targetBinId) {
      if (t.targetKind !== 'fixed_bin')
        throw new BadRequestException('Only a fixed-bin rule names a bin');
      const [bin] = await m.query(`SELECT id FROM wms.bins WHERE id = $1 AND location_id = $2`, [
        t.targetBinId,
        locationId,
      ]);
      if (!bin) throw new NotFoundException('Target bin is not at this warehouse');
    }
  }

  // ---------------------------------------------------------------- suggestions
  /** Ranked bins for a SKU / batch / qty at a warehouse, from the rules and live bin state. */
  async suggest(
    m: EntityManager,
    organisationId: string,
    locationId: string,
    input: {
      skuId: string;
      batchId: string | null;
      qty: number;
      vendorPartyId: string | null;
      excludeTaskId?: string;
    },
  ): Promise<Suggestion[]> {
    const [sku] = await m.query(
      `SELECT s.id, s.category, s.item_class, s.is_batch_tracked,
              coalesce(s.length_mm * s.width_mm * s.height_mm / 1000.0, 0)::float AS volume, coalesce(s.weight_g, 0)::float AS weight,
              (SELECT b.expires_on::text FROM wms.batches b WHERE b.id = $2) AS expires_on
         FROM wms.skus s WHERE s.id = $1`,
      [input.skuId, input.batchId],
    );
    if (!sku) throw new NotFoundException(`SKU ${input.skuId} not found`);
    const item: PutawayItem = {
      skuId: sku.id,
      category: sku.category,
      itemClass: sku.item_class,
      isBatchTracked: sku.is_batch_tracked,
      batchId: input.batchId,
      daysToExpiry: daysUntil(sku.expires_on),
      qty: input.qty,
      vendorPartyId: input.vendorPartyId,
    };
    const rules: PutawayRule[] = (
      await m.query(
        `SELECT id, priority, name, conditions, target_kind, target_zone_id, target_bin_id
           FROM wms.putaway_rules WHERE organisation_id = $1 AND location_id = $2 AND is_active ORDER BY priority`,
        [organisationId, locationId],
      )
    ).map(
      (r: {
        id: string;
        priority: number;
        name: string;
        conditions: WmsPutawayConditions;
        target_kind: PutawayRule['targetKind'];
        target_zone_id: string | null;
        target_bin_id: string | null;
      }) => ({
        id: r.id,
        priority: r.priority,
        name: r.name,
        conditions: r.conditions,
        targetKind: r.target_kind,
        targetZoneId: r.target_zone_id,
        targetBinId: r.target_bin_id,
      }),
    );
    const bins: CandidateBin[] = (
      await m.query(
        `SELECT b.id, b.code, b.zone_id AS "zoneId", z.kind AS "zoneKind", b.pick_sequence AS "pickSequence", b.status,
                b.allowed_item_classes AS "allowedItemClasses", b.mixed_sku_allowed AS "mixedSkuAllowed",
                b.mixed_batch_allowed AS "mixedBatchAllowed", b.fixed_sku_id AS "fixedSkuId",
                (CASE bt.capacity_measure
                   WHEN 'units' THEN coalesce(b.capacity_units, 1000000) - b.used_units
                   WHEN 'volume' THEN CASE WHEN $3::float8 > 0 THEN (coalesce(b.capacity_volume_cm3, 1e12) - b.used_volume_cm3) / $3::float8
                                      ELSE coalesce(b.capacity_units, 1000000) - b.used_units END
                   ELSE CASE WHEN $4::float8 > 0 THEN (coalesce(b.capacity_weight_g, 1e12) - b.used_weight_g) / $4::float8
                        ELSE coalesce(b.capacity_units, 1000000) - b.used_units END
                 END)::float AS "freeUnits",
                coalesce((SELECT array_agg(DISTINCT i.sku_id) FROM wms.inventory_items i
                           WHERE i.bin_id = b.id AND i.qty > 0 AND i.state NOT IN ('dispatched', 'scrapped')), '{}') AS "skuIds",
                coalesce((SELECT array_agg(DISTINCT i.batch_id) FROM wms.inventory_items i
                           WHERE i.bin_id = b.id AND i.sku_id = $2 AND i.qty > 0 AND i.state NOT IN ('dispatched', 'scrapped')), '{}') AS "batchIds",
                -- Bins already suggested to other open put-away tasks count as taken.
                coalesce((SELECT array_agg(DISTINCT pt.sku_id) FROM wms.putaway_tasks pt
                           WHERE pt.suggested_bin_id = b.id AND pt.status IN ('open', 'in_progress', 'exception')
                             AND pt.id IS DISTINCT FROM $5), '{}') AS "plannedSkuIds",
                coalesce((SELECT sum(pt.qty - pt.qty_done) FROM wms.putaway_tasks pt
                           WHERE pt.suggested_bin_id = b.id AND pt.status IN ('open', 'in_progress', 'exception')
                             AND pt.id IS DISTINCT FROM $5), 0)::float AS "plannedQty"
           FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id JOIN wms.bin_types bt ON bt.id = b.bin_type_id
          WHERE b.location_id = $1 AND z.status = 'active' AND z.kind IN ('pick', 'bulk') AND b.status <> 'blocked'`,
        [locationId, input.skuId, sku.volume, sku.weight, input.excludeTaskId ?? null],
      )
    ).map((b: CandidateBin & { plannedSkuIds: string[]; plannedQty: number }) => {
      const { plannedSkuIds, plannedQty, ...bin } = b;
      return {
        ...bin,
        skuIds: [...new Set([...bin.skuIds, ...plannedSkuIds])],
        freeUnits: Math.max(0, bin.freeUnits - plannedQty),
      };
    });
    return suggestPutaway(item, rules, bins);
  }

  // ---------------------------------------------------------------- tasks
  /** Creates the put-away task for an accepted GRN line (called by GRN post). */
  async createTask(m: EntityManager, ctx: Ctx, t: NewPutawayTask) {
    const suggestions = await this.suggest(m, ctx.organisationId, t.locationId, t);
    const taskNo = await nextInboundNo(m, 'putaway_task_no_seq', 'PA', t.locationCode);
    const labelNo = `PAL${taskNo.split('-').pop()}${t.locationCode.replace(/[^A-Z0-9]/g, '')}`;
    const [row] = await m.query(
      `INSERT INTO wms.putaway_tasks (organisation_id, task_no, location_id, grn_id, grn_line_id, label_no, sku_id, batch_id,
          qty, from_bin_id, suggested_bin_id, rule_id, suggestions, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING id`,
      [
        ctx.organisationId,
        taskNo,
        t.locationId,
        t.grnId,
        t.grnLineId,
        labelNo,
        t.skuId,
        t.batchId,
        t.qty,
        t.fromBinId,
        suggestions[0]?.binId ?? null,
        suggestions[0]?.ruleId ?? null,
        JSON.stringify(suggestions),
        ctx.actor.userId,
      ],
    );
    return { id: row.id as string, taskNo, labelNo, suggestedBin: suggestions[0]?.binCode ?? null };
  }

  async list(ctx: Ctx, query: ListPutawayQuery) {
    const parsed = parseListQuery(query, ['created_at', 'task_no', 'status'] as const, 'ASC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['t.organisation_id = $1', '($2::uuid[] IS NULL OR t.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('t.status = ?', query.status);
    if (query.state_group === 'open')
      where.push(`t.status IN ('open', 'in_progress', 'exception')`);
    if (query.state_group === 'closed') where.push(`t.status IN ('done', 'cancelled')`);
    if (query.grn_id) add('t.grn_id = ?', query.grn_id);
    if (query.assigned === 'me') add('t.assigned_to = ?', ctx.actor.userId);
    if (query.assigned === 'unassigned') where.push('t.assigned_to IS NULL');
    if (query.ageing === 'true')
      where.push(
        `t.status IN ('open', 'in_progress', 'exception') AND t.created_at < now() - make_interval(hours => wp.putaway_ageing_hours)`,
      );
    if (parsed.q)
      add(
        '(t.task_no ILIKE ? OR t.label_no ILIKE ? OR s.code ILIKE ? OR g.grn_no ILIKE ? OR sb.code ILIKE ?)',
        `%${parsed.q}%`,
      );
    const order = { created_at: 't.created_at', task_no: 't.task_no', status: 't.status' }[
      parsed.sort.field
    ];
    const from = `FROM wms.putaway_tasks t JOIN wms.skus s ON s.id = t.sku_id JOIN wms.grns g ON g.id = t.grn_id
      JOIN wms.locations l ON l.id = t.location_id JOIN wms.bins fb ON fb.id = t.from_bin_id
      LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id LEFT JOIN wms.batches bt ON bt.id = t.batch_id
      LEFT JOIN wms.warehouse_profiles wp ON wp.location_id = t.location_id
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT ${TASK_COLUMNS} ${from}
        ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, t.task_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string) {
    const [task] = await this.dataSource.query(
      `SELECT ${TASK_COLUMNS}
         FROM wms.putaway_tasks t JOIN wms.skus s ON s.id = t.sku_id JOIN wms.grns g ON g.id = t.grn_id
         JOIN wms.locations l ON l.id = t.location_id JOIN wms.bins fb ON fb.id = t.from_bin_id
         LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id LEFT JOIN wms.batches bt ON bt.id = t.batch_id
         LEFT JOIN wms.warehouse_profiles wp ON wp.location_id = t.location_id
        WHERE t.id = $1 AND t.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!task) throw new NotFoundException(`Put-away task ${id} not found`);
    assertLocationInScope(ctx, task.locationId);
    const lines = await this.dataSource.query(
      `SELECT pl.id, pl.to_bin_id AS "toBinId", b.code AS "toBinCode", pl.qty::float AS qty, pl.override_reason AS "overrideReason",
              pl.forced_capacity AS "forcedCapacity", pl.posting_id AS "postingId", pl.executed_at AS "executedAt",
              ${userName('pl.executed_by')} AS "executedByName"
         FROM wms.putaway_task_lines pl JOIN wms.bins b ON b.id = pl.to_bin_id WHERE pl.task_id = $1 ORDER BY pl.executed_at`,
      [id],
    );
    return { ...task, lines };
  }

  async assign(ctx: Ctx, id: string, dto: AssignPutawayDto) {
    const userId = dto.userId ?? ctx.actor.userId;
    if (
      dto.userId &&
      dto.userId !== ctx.actor.userId &&
      !ctx.actor.permissions.includes('wms.inbound.post_grn')
    )
      throw new ForbiddenException('Only a supervisor can assign tasks to someone else');
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (!['open', 'in_progress', 'exception'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `Task ${t.task_no} is ${t.status}`);
      const [user] = await m.query(
        `SELECT display_name FROM wms.user_location_scopes WHERE organisation_id = $1 AND user_id = $2
            AND (location_id IS NULL OR location_id = $3) LIMIT 1`,
        [ctx.organisationId, userId, t.location_id],
      );
      if (!user) throw new BadRequestException('That user cannot work at this warehouse');
      await m.query(
        `UPDATE wms.putaway_tasks SET assigned_to = $2, updated_by = $3, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, userId, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: 'putaway.assigned',
        subjectKind: 'putaway_task',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { assignedTo: userId },
      });
      return { id, assignedTo: userId, assignedToName: user.display_name as string };
    });
  }

  /** Recomputes suggestions (bins filled up since the task was created). */
  async resuggest(ctx: Ctx, id: string) {
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      if (!['open', 'in_progress', 'exception'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `Task ${t.task_no} is ${t.status}`);
      const [grn] = await m.query(`SELECT vendor_party_id FROM wms.grns WHERE id = $1`, [t.grn_id]);
      const remaining = num(t.qty) - num(t.qty_done);
      const suggestions = await this.suggest(m, ctx.organisationId, t.location_id, {
        skuId: t.sku_id,
        batchId: t.batch_id,
        qty: remaining,
        vendorPartyId: grn?.vendor_party_id ?? null,
        excludeTaskId: id,
      });
      await m.query(
        `UPDATE wms.putaway_tasks SET suggestions = $2, suggested_bin_id = $3, rule_id = $4, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [
          id,
          JSON.stringify(suggestions),
          suggestions[0]?.binId ?? null,
          suggestions[0]?.ruleId ?? null,
        ],
      );
      return { id, suggestions };
    });
  }

  /**
   * Puts stock away, split across up to 20 bins. Each bin other than the suggested one needs
   * an override reason (kind `override`). Overfilling a bin needs supervisor rights.
   */
  async complete(ctx: Ctx, id: string, dto: CompletePutawayDto) {
    if (dto.forceCapacity && !ctx.actor.permissions.includes('wms.stock.adjust'))
      throw new ForbiddenException('Only a supervisor can overfill a bin');
    return this.dataSource.transaction(async (m) => {
      const t = await this.lock(m, ctx, id);
      // A device replaying a scan it already sent gets the first result back (task.md §7.9).
      if (dto.clientEventId) {
        const [prior] = await m.query(
          `SELECT result FROM wms.idempotency_keys WHERE client_event_id = $1 AND organisation_id = $2`,
          [dto.clientEventId, ctx.organisationId],
        );
        if (prior?.result)
          return {
            id,
            taskNo: t.task_no,
            replayed: true,
            postingId: prior.result.postingId as string,
          };
      }
      if (!['open', 'in_progress', 'exception'].includes(t.status))
        throw new WmsError('INVALID_STATUS', `Task ${t.task_no} is ${t.status}`);
      const remaining = num(t.qty) - num(t.qty_done);
      const total = dto.lines.reduce((s, l) => s + l.qty, 0);
      if (total > remaining + 1e-9)
        throw new BadRequestException(`Only ${remaining} left to put away on ${t.task_no}`);
      const binIds = dto.lines.map((l) => l.toBinId);
      if (new Set(binIds).size !== binIds.length)
        throw new BadRequestException('Each bin may appear once per put-away');
      const targets: {
        id: string;
        code: string;
        status: string;
        zone_kind: string;
        allowed: string[];
      }[] = await m.query(
        `SELECT b.id, b.code, b.status, z.kind AS zone_kind, b.allowed_item_classes AS allowed
             FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id WHERE b.id = ANY($1) AND b.location_id = $2`,
        [binIds, t.location_id],
      );
      const [sku] = await m.query(`SELECT code, item_class FROM wms.skus WHERE id = $1`, [
        t.sku_id,
      ]);
      for (const line of dto.lines) {
        const bin = targets.find((b) => b.id === line.toBinId);
        if (!bin) throw new NotFoundException(`Bin ${line.toBinId} is not at this warehouse`);
        if (bin.id === t.from_bin_id)
          throw new BadRequestException('Put away into a storage bin, not the dock');
        if (['receiving', 'qc', 'packing', 'staging'].includes(bin.zone_kind))
          throw new BadRequestException(`Bin ${bin.code} is in a ${bin.zone_kind} zone`);
        if (bin.status === 'blocked')
          throw new WmsError('BIN_BLOCKED', `Bin ${bin.code} is blocked`);
        if (bin.allowed.length > 0 && !bin.allowed.includes(sku.item_class))
          throw new WmsError(
            'ITEM_CLASS_NOT_ALLOWED',
            `Bin ${bin.code} takes ${bin.allowed.join(', ')}; ${sku.code} is ${sku.item_class}`,
          );
        const overridden = t.suggested_bin_id !== null && line.toBinId !== t.suggested_bin_id;
        if (overridden && !line.overrideReason)
          throw new WmsError(
            'OVERRIDE_REASON_REQUIRED',
            `Bin ${bin.code} is not the suggested bin: give a reason (bin full, damaged, wrong zone)`,
          );
        if (line.overrideReason)
          await requireReason(m, ctx.organisationId, ['override'], line.overrideReason);
      }
      const n = await m.query(
        `SELECT count(*)::int AS n FROM wms.putaway_task_lines WHERE task_id = $1`,
        [id],
      );
      const result = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: t.location_id,
          reasonCode: 'putaway',
          documentKind: 'putaway_task',
          documentId: t.task_no,
          actorUserId: ctx.actor.userId,
          clientEventId: dto.clientEventId ?? `putaway:${id}:${n[0].n + 1}`,
          forceCapacity: dto.forceCapacity ? { reason: dto.note ?? 'supervisor override' } : null,
          lines: dto.lines.map((l) => ({
            skuId: t.sku_id,
            batchId: t.batch_id,
            fromBinId: t.from_bin_id,
            toBinId: l.toBinId,
            fromState: 'received' as const,
            toState: 'available' as const,
            qty: l.qty,
            documentLineId: t.grn_line_id,
            note: l.overrideReason ? `override: ${l.overrideReason}` : null,
          })),
        },
        m,
      );
      if (result.replayed)
        return { id, taskNo: t.task_no, replayed: true, postingId: result.postingId };
      for (const l of dto.lines)
        await m.query(
          `INSERT INTO wms.putaway_task_lines (organisation_id, task_id, to_bin_id, qty, override_reason, forced_capacity,
              posting_id, executed_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            ctx.organisationId,
            id,
            l.toBinId,
            l.qty,
            l.overrideReason ?? null,
            Boolean(dto.forceCapacity),
            result.postingId,
            ctx.actor.userId,
          ],
        );
      const done = num(t.qty_done) + total;
      const finished = done + 1e-9 >= num(t.qty);
      await m.query(
        `UPDATE wms.putaway_tasks SET qty_done = $2, status = $3, started_at = coalesce(started_at, now()),
                completed_at = CASE WHEN $3 = 'done' THEN now() END, assigned_to = coalesce(assigned_to, $4),
                updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, done, finished ? 'done' : 'in_progress', ctx.actor.userId],
      );
      await m.query(
        `UPDATE wms.grn_lines gl SET putaway_status = CASE
             WHEN NOT EXISTS (SELECT 1 FROM wms.putaway_tasks x WHERE x.grn_line_id = gl.id AND x.status NOT IN ('done', 'cancelled'))
             THEN 'done' ELSE 'in_progress' END, updated_at = now()
          WHERE gl.id = $1`,
        [t.grn_line_id],
      );
      const grnPosted =
        updatedRows(
          await m.query(
            `UPDATE wms.grns g SET status = 'posted', putaway_completed_at = now(), updated_at = now(), version = version + 1
          WHERE g.id = $1 AND g.status = 'putaway_pending'
            AND NOT EXISTS (SELECT 1 FROM wms.putaway_tasks x WHERE x.grn_id = g.id AND x.status NOT IN ('done', 'cancelled'))
          RETURNING g.grn_no`,
            [t.grn_id],
          ),
        ).length > 0;
      const payload: WmsPutawayCompletedPayload = {
        taskId: id,
        taskNo: t.task_no,
        grnId: t.grn_id,
        grnLineId: t.grn_line_id,
        locationId: t.location_id,
        skuId: t.sku_id,
        batchId: t.batch_id,
        bins: dto.lines.map((l) => ({
          binId: l.toBinId,
          qty: l.qty,
          overrideReason: l.overrideReason ?? null,
        })),
        qty: total,
        postingId: result.postingId,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.putaway.completed',
        aggregateKind: 'putaway_task',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: t.location_id,
        action: 'putaway.completed',
        subjectKind: 'putaway_task',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.lines.find((l) => l.overrideReason)?.overrideReason ?? null,
        after: {
          qty: total,
          bins: dto.lines.length,
          overrides: dto.lines.filter((l) => l.overrideReason).length,
          forced: Boolean(dto.forceCapacity),
          postingId: result.postingId,
        },
      });
      return {
        id,
        taskNo: t.task_no,
        status: finished ? ('done' as const) : ('in_progress' as const),
        qtyDone: done,
        remaining: Math.max(0, num(t.qty) - done),
        postingId: result.postingId,
        grnPosted,
      };
    });
  }

  /** Received-but-not-put-away older than the warehouse threshold (dashboard alert). */
  async ageing(ctx: Ctx, locationId: string | null) {
    const [row] = await this.dataSource.query(
      `SELECT count(*)::int AS tasks, coalesce(sum(t.qty - t.qty_done), 0)::float AS units,
              min(t.created_at) AS oldest
         FROM wms.putaway_tasks t JOIN wms.warehouse_profiles wp ON wp.location_id = t.location_id
        WHERE t.organisation_id = $1 AND ($2::uuid[] IS NULL OR t.location_id = ANY($2))
          AND t.status IN ('open', 'in_progress', 'exception')
          AND t.created_at < now() - make_interval(hours => wp.putaway_ageing_hours)`,
      [ctx.organisationId, locationId ? [locationId] : scopedLocations(ctx)],
    );
    return row as { tasks: number; units: number; oldest: string | null };
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<TaskRow> {
    const [t]: TaskRow[] = await m.query(
      `SELECT id, task_no, location_id, grn_id, grn_line_id, sku_id, batch_id, qty, qty_done, from_bin_id,
              suggested_bin_id, status, started_at
         FROM wms.putaway_tasks WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!t) throw new NotFoundException(`Put-away task ${id} not found`);
    assertLocationInScope(ctx, t.location_id);
    return t;
  }
}

const TASK_COLUMNS = `t.id, t.task_no AS "taskNo", t.label_no AS "labelNo", t.status, t.location_id AS "locationId", l.code AS "locationCode",
  t.grn_id AS "grnId", g.grn_no AS "grnNo", t.grn_line_id AS "grnLineId", t.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
  t.batch_id AS "batchId", bt.batch_no AS "batchNo", bt.expires_on::text AS "expiresOn", t.qty::float AS qty, t.qty_done::float AS "qtyDone",
  (t.qty - t.qty_done)::float AS remaining, t.from_bin_id AS "fromBinId", fb.code AS "fromBinCode",
  t.suggested_bin_id AS "suggestedBinId", sb.code AS "suggestedBinCode", t.suggestions, t.rule_id AS "ruleId",
  t.assigned_to AS "assignedTo", ${userName('t.assigned_to')} AS "assignedToName", t.started_at AS "startedAt",
  t.completed_at AS "completedAt", t.created_at AS "createdAt",
  (t.status IN ('open', 'in_progress', 'exception') AND t.created_at < now() - make_interval(hours => coalesce(wp.putaway_ageing_hours, 24))) AS ageing,
  t.version`;
