import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
  scopedLocations,
} from '../common/request-context';
import {
  CreatePickStrategyDto,
  CreateTotesDto,
  CreateWaveRuleDto,
  ListRulesQuery,
  ListTotesQuery,
  UpdatePickStrategyDto,
  UpdateWaveRuleDto,
} from './outbound.dto';
import { loadWarehouse } from './outbound-support';

type RuleTable = 'wave_rules' | 'pick_strategies';

/**
 * Outbound setup (task.md §6.1, §8.1 `/wms/rules/wave`, `/wms/rules/pick`; P7-BE-02):
 * wave rules and pick strategies (conditions → outcome, by priority, versioned) and totes.
 */
@Injectable()
export class OutboundSetupService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  listRules(ctx: Ctx, table: RuleTable, query: ListRulesQuery) {
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    return this.dataSource.query(
      `SELECT r.id, r.location_id AS "locationId", l.code AS "locationCode", r.name, r.priority, r.conditions,
              r.outcome, r.is_active AS "isActive", r.version, r.updated_at AS "updatedAt"
         FROM wms.${table} r JOIN wms.locations l ON l.id = r.location_id
        WHERE r.organisation_id = $1 AND ($2::uuid[] IS NULL OR r.location_id = ANY($2))
        ORDER BY l.code, r.priority, r.name`,
      [ctx.organisationId, query.location_id ? [query.location_id] : scopedLocations(ctx)],
    );
  }

  createRule(ctx: Ctx, table: RuleTable, dto: CreateWaveRuleDto | CreatePickStrategyDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const wh = await loadWarehouse(m, ctx.organisationId, dto.locationId);
      if (wh.kind !== 'warehouse') throw new NotFoundException(`${wh.code} is not a warehouse`);
      const [row] = await m.query(
        `INSERT INTO wms.${table} (organisation_id, location_id, name, priority, conditions, outcome, is_active, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id, version`,
        [
          ctx.organisationId,
          dto.locationId,
          dto.name,
          dto.priority,
          JSON.stringify(dto.conditions ?? {}),
          JSON.stringify(dto.outcome ?? {}),
          dto.isActive ?? true,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: `${ruleSubject(table)}.created`,
        subjectKind: ruleSubject(table),
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: { ...dto },
      });
      return { id: row.id as string, version: row.version as number };
    });
  }

  updateRule(
    ctx: Ctx,
    table: RuleTable,
    id: string,
    dto: UpdateWaveRuleDto | UpdatePickStrategyDto,
  ) {
    return this.dataSource.transaction(async (m) => {
      const [rule] = await m.query(
        `SELECT * FROM wms.${table} WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [id, ctx.organisationId],
      );
      if (!rule) throw new NotFoundException(`Rule ${id} not found`);
      assertLocationInScope(ctx, rule.location_id);
      assertVersion(rule.version, dto.version, 'Rule');
      const next = {
        name: dto.name ?? rule.name,
        priority: dto.priority ?? rule.priority,
        conditions: dto.conditions ?? rule.conditions,
        outcome: dto.outcome ?? rule.outcome,
        isActive: dto.isActive ?? rule.is_active,
      };
      await m.query(
        `UPDATE wms.${table} SET name = $2, priority = $3, conditions = $4, outcome = $5, is_active = $6,
                updated_by = $7, updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          id,
          next.name,
          next.priority,
          JSON.stringify(next.conditions),
          JSON.stringify(next.outcome),
          next.isActive,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: rule.location_id,
        action: `${ruleSubject(table)}.updated`,
        subjectKind: ruleSubject(table),
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: {
          name: rule.name,
          priority: rule.priority,
          conditions: rule.conditions,
          outcome: rule.outcome,
          isActive: rule.is_active,
        },
        after: next,
      });
      return { id, version: rule.version + 1 };
    });
  }

  // ---------------------------------------------------------------- totes
  async listTotes(ctx: Ctx, query: ListTotesQuery) {
    const parsed = parseListQuery(query, ['code', 'status'] as const);
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['t.organisation_id = $1', '($2::uuid[] IS NULL OR t.location_id = ANY($2))'];
    if (query.status) {
      params.push(query.status);
      where.push(`t.status = $${params.length}`);
    }
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`t.code ILIKE $${params.length}`);
    }
    const from = `FROM wms.totes t JOIN wms.locations l ON l.id = t.location_id
      LEFT JOIN wms.picklists p ON p.id = t.current_picklist_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { code: 't.code', status: 't.status' }[parsed.sort.field];
    const rows = await this.dataSource.query(
      `SELECT t.id, t.code, t.status, t.location_id AS "locationId", l.code AS "locationCode",
              t.current_picklist_id AS "currentPicklistId", p.picklist_no AS "currentPicklistNo",
              t.current_order_id AS "currentOrderId", t.version
       ${from} ORDER BY ${order} ${parsed.sort.direction}, t.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  createTotes(ctx: Ctx, dto: CreateTotesDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const wh = await loadWarehouse(m, ctx.organisationId, dto.locationId);
      if (wh.kind !== 'warehouse') throw new NotFoundException(`${wh.code} is not a warehouse`);
      const created: { id: string; code: string }[] = [];
      try {
        for (const code of [...new Set(dto.codes)]) {
          const [row] = await m.query(
            `INSERT INTO wms.totes (organisation_id, location_id, code, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $4) RETURNING id, code`,
            [ctx.organisationId, dto.locationId, code, ctx.actor.userId],
          );
          created.push(row);
        }
      } catch (error) {
        rethrowUnique(error, 'Tote');
      }
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'totes.created',
        subjectKind: 'tote',
        subjectId: created[0].id,
        actorUserId: ctx.actor.userId,
        after: { codes: created.map((t) => t.code) },
      });
      return { created };
    });
  }
}

const ruleSubject = (table: RuleTable): string =>
  table === 'wave_rules' ? 'wave_rule' : 'pick_strategy';
