import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { parseListQuery, toListResponse } from '../../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
  scopedLocations,
} from '../../common/request-context';
import { MovesService } from './moves.service';
import {
  CreateReplenishmentRuleDto,
  ListRulesQuery,
  UpdateReplenishmentRuleDto,
} from './operations.dto';
import { planReplenishment, ReplenishmentSource } from './replenishment-plan';

/** Current available quantity of the rule's SKU in its pick face. */
const PICK_FACE_QTY = `(SELECT coalesce(sum(i.qty), 0) FROM wms.inventory_items i
  WHERE i.bin_id = r.bin_id AND i.sku_id = r.sku_id AND i.state = 'available')`;

/**
 * Min/max replenishment per pick face (task.md §7.5, P4-BE-04): rules, generation of
 * replenishment tasks from bulk stock (FEFO / FIFO), execution through MovesService.
 */
@Injectable()
export class ReplenishmentService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly moves: MovesService,
    private readonly audit: AuditService,
  ) {}

  async listRules(ctx: Ctx, query: ListRulesQuery) {
    const parsed = parseListQuery(query, ['bin', 'sku', 'fill'] as const);
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['r.organisation_id = $1', '($2::uuid[] IS NULL OR r.location_id = ANY($2))'];
    if (query.below_min === 'true') where.push(`r.is_active AND ${PICK_FACE_QTY} < r.min_qty`);
    if (parsed.q) {
      params.push(`%${parsed.q}%`);
      where.push(`(b.code ILIKE $${params.length} OR s.code ILIKE $${params.length})`);
    }
    const order = {
      bin: 'b.pick_sequence',
      sku: 's.code',
      fill: `${PICK_FACE_QTY} / nullif(r.max_qty, 0)`,
    }[parsed.sort.field];
    const from = `FROM wms.replenishment_rules r JOIN wms.bins b ON b.id = r.bin_id JOIN wms.skus s ON s.id = r.sku_id
      JOIN wms.locations l ON l.id = r.location_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT r.id, r.location_id AS "locationId", l.code AS "locationCode", r.bin_id AS "binId", b.code AS "binCode",
              b.status AS "binStatus", r.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              r.min_qty::float AS "minQty", r.max_qty::float AS "maxQty", r.is_active AS "isActive",
              ${PICK_FACE_QTY}::float AS "currentQty",
              (SELECT coalesce(sum(t.qty), 0)::float FROM wms.move_tasks t
                WHERE t.rule_id = r.id AND t.status IN ('open', 'in_progress')) AS "openTaskQty",
              (r.is_active AND ${PICK_FACE_QTY} < r.min_qty) AS "belowMin", r.version
       ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, b.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async createRule(ctx: Ctx, dto: CreateReplenishmentRuleDto) {
    assertLocationInScope(ctx, dto.locationId);
    if (dto.maxQty <= dto.minQty) throw new BadRequestException('max must be greater than min');
    return this.dataSource.transaction(async (m) => {
      const [bin] = await m.query(
        `SELECT b.code, b.is_pickable, b.fixed_sku_id FROM wms.bins b WHERE b.id = $1 AND b.location_id = $2 AND b.organisation_id = $3`,
        [dto.binId, dto.locationId, ctx.organisationId],
      );
      if (!bin) throw new NotFoundException('Bin not found at this location');
      if (!bin.is_pickable)
        throw new BadRequestException(`Bin ${bin.code} is not a pick face (not pickable)`);
      if (bin.fixed_sku_id && bin.fixed_sku_id !== dto.skuId)
        throw new BadRequestException(`Bin ${bin.code} is fixed to another SKU`);
      const [sku] = await m.query(
        `SELECT code FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
        [dto.skuId, ctx.organisationId],
      );
      if (!sku) throw new NotFoundException('SKU not found');
      try {
        const [row] = await m.query(
          `INSERT INTO wms.replenishment_rules (organisation_id, location_id, bin_id, sku_id, min_qty, max_qty, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
          [
            ctx.organisationId,
            dto.locationId,
            dto.binId,
            dto.skuId,
            dto.minQty,
            dto.maxQty,
            ctx.actor.userId,
          ],
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: dto.locationId,
          action: 'replenishment_rule.created',
          subjectKind: 'replenishment_rule',
          subjectId: row.id,
          actorUserId: ctx.actor.userId,
          after: { bin: bin.code, sku: sku.code, min: dto.minQty, max: dto.maxQty },
        });
        return { id: row.id };
      } catch (error) {
        rethrowUnique(error, `A rule for ${sku.code} in ${bin.code}`);
      }
    });
  }

  async updateRule(ctx: Ctx, id: string, dto: UpdateReplenishmentRuleDto) {
    return this.dataSource.transaction(async (m) => {
      const [rule] = await m.query(
        `SELECT * FROM wms.replenishment_rules WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [id, ctx.organisationId],
      );
      if (!rule) throw new NotFoundException(`Rule ${id} not found`);
      assertLocationInScope(ctx, rule.location_id);
      assertVersion(rule.version, dto.version, 'Replenishment rule');
      const min = dto.minQty ?? Number(rule.min_qty);
      const max = dto.maxQty ?? Number(rule.max_qty);
      if (max <= min) throw new BadRequestException('max must be greater than min');
      await m.query(
        `UPDATE wms.replenishment_rules SET min_qty = $2, max_qty = $3, is_active = coalesce($4, is_active),
                updated_by = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, min, max, dto.isActive ?? null, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: rule.location_id,
        action: 'replenishment_rule.updated',
        subjectKind: 'replenishment_rule',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: { min: rule.min_qty, max: rule.max_qty, isActive: rule.is_active },
        after: { min, max, isActive: dto.isActive ?? rule.is_active },
      });
      return { id, version: rule.version + 1 };
    });
  }

  /** Creates replenishment tasks for every active rule below min that has no open task. */
  async generate(ctx: Ctx, locationId: string) {
    assertLocationInScope(ctx, locationId);
    return this.dataSource.transaction(async (m) => {
      const rules: {
        id: string;
        bin_id: string;
        bin_code: string;
        mixed_batch_allowed: boolean;
        sku_id: string;
        sku_code: string;
        is_expiry_tracked: boolean;
        min_qty: number;
        max_qty: number;
        current: number;
        current_batch: string | null;
      }[] = await m.query(
        `SELECT r.id, r.bin_id, b.code AS bin_code, b.mixed_batch_allowed, r.sku_id, s.code AS sku_code,
                s.is_expiry_tracked, r.min_qty::float AS min_qty, r.max_qty::float AS max_qty,
                ${PICK_FACE_QTY}::float AS current,
                (SELECT i.batch_id FROM wms.inventory_items i WHERE i.bin_id = r.bin_id AND i.sku_id = r.sku_id
                   AND i.qty > 0 AND i.batch_id IS NOT NULL LIMIT 1) AS current_batch
           FROM wms.replenishment_rules r JOIN wms.bins b ON b.id = r.bin_id JOIN wms.skus s ON s.id = r.sku_id
          WHERE r.organisation_id = $1 AND r.location_id = $2 AND r.is_active AND b.status <> 'blocked'
            AND NOT EXISTS (SELECT 1 FROM wms.move_tasks t WHERE t.rule_id = r.id AND t.status IN ('open', 'in_progress'))
          ORDER BY b.pick_sequence
          FOR UPDATE OF r`,
        [ctx.organisationId, locationId],
      );
      let tasks = 0;
      let belowMin = 0;
      const short: { skuCode: string; binCode: string; shortQty: number }[] = [];
      for (const rule of rules) {
        if (rule.current >= rule.min_qty) continue;
        belowMin += 1;
        const sources: ReplenishmentSource[] = await m.query(
          // Bulk stock that is sellable-quality, not held, net of quantities already planned out.
          `SELECT i.bin_id AS "binId", i.batch_id AS "batchId", (i.qty - planned.qty)::float AS qty,
                  bt.expires_on::text AS "expiresOn", bt.received_on::text AS "receivedOn", b.pick_sequence AS "pickSequence"
             FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id JOIN wms.zones z ON z.id = b.zone_id
             LEFT JOIN wms.batches bt ON bt.id = i.batch_id
             CROSS JOIN LATERAL (SELECT coalesce(sum(t.qty), 0) AS qty FROM wms.move_tasks t
                WHERE t.from_bin_id = i.bin_id AND t.sku_id = i.sku_id AND t.batch_id IS NOT DISTINCT FROM i.batch_id
                  AND t.state = 'available' AND t.status IN ('open', 'in_progress')) planned
            WHERE i.location_id = $1 AND i.sku_id = $2 AND i.state = 'available' AND i.qty > planned.qty
              AND i.bin_id <> $3 AND z.kind = 'bulk' AND b.status <> 'blocked'
              AND (bt.id IS NULL OR (bt.status = 'active' AND (bt.expires_on IS NULL OR bt.expires_on >= current_date)))
              AND NOT wms.position_held(i.organisation_id, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)`,
          [locationId, rule.sku_id, rule.bin_id],
        );
        const plan = planReplenishment({
          current: rule.current,
          minQty: rule.min_qty,
          maxQty: rule.max_qty,
          sources,
          fefo: rule.is_expiry_tracked,
          singleBatch: !rule.mixed_batch_allowed,
          currentBatchId: rule.current_batch,
        });
        for (const line of plan.lines) {
          await this.moves.insert(m, ctx, {
            locationId,
            skuId: rule.sku_id,
            batchId: line.batchId,
            fromBinId: line.binId,
            toBinId: rule.bin_id,
            qty: line.qty,
            kind: 'replenishment',
            source: 'min_max',
            ruleId: rule.id,
            note: `${rule.sku_code} in ${rule.bin_code} below min ${rule.min_qty}`,
          });
          tasks += 1;
        }
        if (plan.shortQty > 0)
          short.push({ skuCode: rule.sku_code, binCode: rule.bin_code, shortQty: plan.shortQty });
      }
      return { rulesChecked: rules.length, belowMin, tasksCreated: tasks, short };
    });
  }
}
