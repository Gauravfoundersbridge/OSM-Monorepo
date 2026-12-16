import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { AllocationConditions, RuleLike, RuleOutcome, validateRule } from '@oms/oms-domain';
import { DataSource, EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Order } from '../orders/entities/order.entity';
import { AllocationPlanner, newPlanCache } from './allocation-planner';
import { AllocationSettingsReader } from './allocation-settings';
import { RuleInputDto, RulePatchDto, SimulateRulesDto } from './dto/allocation.dto';
import {
  AllocationRule,
  AllocationRuleVersion,
  RuleSnapshot,
} from './entities/allocation.entities';

export interface RuleView {
  id: string;
  name: string;
  priority: number | null;
  conditions: AllocationConditions;
  outcome: RuleOutcome;
  isActive: boolean;
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
  matched30d: number;
}

export interface SimulationRow {
  orderId: string;
  orderNo: string;
  currentCourierAccountId: string | null;
  currentCourierName: string | null;
  currentCostPaise: number | null;
  simulatedCourierAccountId: string | null;
  simulatedCourierName: string | null;
  simulatedCostPaise: number | null;
  ruleName: string | null;
  changed: boolean;
}

export interface SimulationResult {
  summary: {
    orders: number;
    changed: number;
    currentCostPaise: number;
    simulatedCostPaise: number;
    deltaPaise: number;
    byCourier: { courierAccountId: string; name: string; current: number; simulated: number }[];
  };
  rows: SimulationRow[];
}

/** Simulation cap: orders replayed per run (keeps the request inside the web 60 s timeout). */
const SIMULATION_MAX_ORDERS = 2000;
const SIMULATION_ROWS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const snapshot = (rule: AllocationRule): RuleSnapshot => ({
  name: rule.name,
  priority: rule.priority,
  conditions: rule.conditions,
  outcome: rule.outcome,
  isActive: rule.isActive,
});

/**
 * Ordered courier allocation rules (Build Spec 1 §8.7, §11 `/allocation-rules*`): first active
 * match by priority decides; every change bumps `version` and keeps a snapshot so decision-log
 * rows (`allocations.rule_version`) always resolve. Simulation replays recent orders (§16.12).
 */
@Injectable()
export class AllocationRulesService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(AllocationRule) private readonly rules: Repository<AllocationRule>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    private readonly planner: AllocationPlanner,
    private readonly settingsReader: AllocationSettingsReader,
  ) {}

  async list(organisationId: string): Promise<RuleView[]> {
    const rows = await this.rules.find({
      where: { organisationId, priority: Not(IsNull()) },
      order: { priority: 'ASC' },
    });
    const counts = rows.length
      ? await this.dataSource.query<{ rule_id: string; n: number }[]>(
          `SELECT rule_id, count(DISTINCT order_id)::int AS n FROM allocations
            WHERE organisation_id = $1 AND rule_id = ANY($2) AND decided_at > now() - interval '30 days'
            GROUP BY rule_id`,
          [organisationId, rows.map((r) => r.id)],
        )
      : [];
    const byRule = new Map(counts.map((c) => [c.rule_id, c.n]));
    return rows.map((r) => this.view(r, byRule.get(r.id) ?? 0));
  }

  async get(organisationId: string, id: string): Promise<AllocationRule> {
    const rule = await this.rules.findOne({ where: { id, organisationId } });
    if (!rule || rule.priority === null) throw new NotFoundException(`Rule ${id} not found`);
    return rule;
  }

  async create(organisationId: string, dto: RuleInputDto, by: string | null): Promise<RuleView> {
    const conditions = (dto.conditions ?? {}) as AllocationConditions;
    const outcome = dto.outcome as unknown as RuleOutcome;
    this.check(conditions, outcome);
    const saved = await this.dataSource.transaction(async (manager) => {
      const [{ next }] = await manager.query<{ next: number }[]>(
        `SELECT COALESCE(max(priority), 0)::int + 1 AS next FROM allocation_rules WHERE organisation_id = $1`,
        [organisationId],
      );
      const rule = await manager.save(
        manager.create(AllocationRule, {
          organisationId,
          name: dto.name.trim(),
          priority: next,
          conditions,
          outcome,
          isActive: dto.isActive ?? true,
          version: 1,
          createdBy: by,
          updatedBy: by,
        }),
      );
      await this.keepVersion(manager, rule, by);
      return rule;
    });
    return this.view(saved, 0);
  }

  /** `If-Match: <version>` guards concurrent edits (412 when stale). */
  async update(
    organisationId: string,
    id: string,
    ifMatch: string | undefined,
    dto: RulePatchDto,
    by: string | null,
  ): Promise<RuleView> {
    const expected = Number(ifMatch);
    if (!ifMatch || !Number.isInteger(expected))
      throw new BadRequestException('Send the rule version in the If-Match header.');
    const saved = await this.dataSource.transaction(async (manager) => {
      const rule = await manager.findOne(AllocationRule, {
        where: { id, organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!rule || rule.priority === null) throw new NotFoundException(`Rule ${id} not found`);
      if (rule.version !== expected)
        throw new PreconditionFailedException(
          `Someone else changed this rule (now version ${rule.version}). Reload and try again.`,
        );
      const conditions = (dto.conditions ?? rule.conditions) as AllocationConditions;
      const outcome = (dto.outcome ?? rule.outcome) as unknown as RuleOutcome;
      this.check(conditions, outcome);
      Object.assign(rule, {
        name: dto.name?.trim() ?? rule.name,
        conditions,
        outcome,
        isActive: dto.isActive ?? rule.isActive,
        version: rule.version + 1,
        updatedBy: by,
      });
      const next = await manager.save(rule);
      await this.keepVersion(manager, next, by);
      return next;
    });
    return this.view(saved, 0);
  }

  /** Soft delete: inactive and out of the order (kept so old decisions still resolve). */
  async remove(organisationId: string, id: string, by: string | null): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const rule = await manager.findOne(AllocationRule, {
        where: { id, organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!rule || rule.priority === null) throw new NotFoundException(`Rule ${id} not found`);
      const removedAt = rule.priority;
      Object.assign(rule, {
        isActive: false,
        priority: null,
        version: rule.version + 1,
        updatedBy: by,
      });
      await manager.save(rule);
      await this.keepVersion(manager, rule, by);
      await manager.query(
        `UPDATE allocation_rules SET priority = priority - 1
          WHERE organisation_id = $1 AND priority > $2`,
        [organisationId, removedAt],
      );
    });
  }

  /** Full order: `ids` must list every live rule exactly once. */
  async reorder(organisationId: string, ids: string[], by: string | null): Promise<RuleView[]> {
    const unique = [...new Set(ids.map((id) => id.toLowerCase()))];
    await this.dataSource.transaction(async (manager) => {
      const live = await manager.find(AllocationRule, {
        where: { organisationId, priority: Not(IsNull()) },
        lock: { mode: 'pessimistic_write' },
      });
      const liveIds = new Set(live.map((r) => r.id));
      if (
        unique.length !== ids.length ||
        unique.length !== live.length ||
        unique.some((id) => !liveIds.has(id))
      )
        throw new ConflictException('Send every rule exactly once, in the new order.');
      // The (organisation, priority) unique constraint is deferred to commit.
      for (const [index, id] of unique.entries()) {
        const rule = live.find((r) => r.id === id)!;
        if (rule.priority === index + 1) continue;
        await manager.update(
          AllocationRule,
          { id },
          { priority: index + 1, version: rule.version + 1, updatedBy: by },
        );
        await this.keepVersion(
          manager,
          { ...rule, priority: index + 1, version: rule.version + 1 },
          by,
        );
      }
    });
    return this.list(organisationId);
  }

  /**
   * Replays orders from `from`..`to` (default last 30 days) through courier allocation with the
   * current or a draft rule set, at each order's actual ship-from location. Current courier =
   * live shipment's courier, else the active allocation's.
   */
  async simulate(organisationId: string, dto: SimulateRulesDto): Promise<SimulationResult> {
    const to = dto.to ? new Date(dto.to) : new Date();
    const from = dto.from ? new Date(dto.from) : new Date(to.getTime() - 30 * DAY_MS);
    if (from > to) throw new BadRequestException('"from" must be before "to".');

    let draft: RuleLike[] | undefined;
    if (dto.rules) {
      draft = dto.rules.map((r, index) => {
        const conditions = (r.conditions ?? {}) as AllocationConditions;
        const outcome = r.outcome as unknown as RuleOutcome;
        const errors = validateRule(conditions, outcome);
        if (errors.length)
          throw new BadRequestException(`Rule ${index + 1} (${r.name}): ${errors.join(' ')}`);
        return {
          id: `draft-${index + 1}`,
          name: r.name,
          priority: index + 1,
          isActive: r.isActive ?? true,
          version: 1,
          conditions,
          outcome,
        };
      });
      draft = draft.filter((r) => r.isActive);
    }

    const current = await this.dataSource.query<
      {
        order_id: string;
        courier_account_id: string;
        mode: string | null;
        location_id: string | null;
      }[]
    >(
      `SELECT DISTINCT ON (o.id) o.id AS order_id,
              COALESCE(s.courier_account_id, a.courier_account_id) AS courier_account_id,
              COALESCE(s.mode, a.mode) AS mode,
              COALESCE(s.ship_from_location_id, a.location_id, o.ship_from_location_id) AS location_id
         FROM orders o
         LEFT JOIN shipments s ON s.order_id = o.id AND s.organisation_id = o.organisation_id
                              AND s.status <> 'cancelled'
         LEFT JOIN allocations a ON a.order_id = o.id AND a.organisation_id = o.organisation_id
                                AND a.status = 'active'
        WHERE o.organisation_id = $1 AND o.order_date BETWEEN $2 AND $3
          AND COALESCE(o.is_split_parent, false) = false
          AND COALESCE(s.courier_account_id, a.courier_account_id) IS NOT NULL
        ORDER BY o.id, s.created_at DESC NULLS LAST
        LIMIT ${SIMULATION_MAX_ORDERS}`,
      [organisationId, from, to],
    );

    const settings = await this.settingsReader.read(organisationId);
    const accounts = await this.accounts.find({ where: { organisationId } });
    const nameOf = new Map(accounts.map((a) => [a.id, a.label]));
    const cache = newPlanCache();
    const rows: SimulationRow[] = [];
    const orders = current.length
      ? await this.orders.find({
          where: { organisationId, id: In(current.map((c) => c.order_id)) },
          relations: { lines: true },
        })
      : [];
    const orderById = new Map(orders.map((o) => [o.id, o]));

    for (const cur of current) {
      const order = orderById.get(cur.order_id);
      if (!order?.shippingAddress?.pincode) continue;
      let plan;
      try {
        plan = await this.planner.plan(order, settings);
      } catch {
        continue;
      }
      const locationId = cur.location_id ?? plan.recommendedLocationId;
      if (!locationId || !plan.locations.some((l) => l.locationId === locationId)) continue;
      const couriers = await this.planner.couriers(plan, locationId, draft, cache);
      const costOf = (accountId: string | null, mode: string | null) =>
        couriers.couriers.find(
          (c) => c.courierAccountId === accountId && (!mode || !c.mode || c.mode === mode),
        )?.costPaise ?? null;
      const chosen = couriers.chosen;
      const changed =
        !!chosen &&
        (chosen.courierAccountId !== cur.courier_account_id ||
          (!!cur.mode && !!chosen.mode && chosen.mode !== cur.mode));
      rows.push({
        orderId: order.id,
        orderNo: order.orderNo,
        currentCourierAccountId: cur.courier_account_id,
        currentCourierName: nameOf.get(cur.courier_account_id) ?? null,
        currentCostPaise: costOf(cur.courier_account_id, cur.mode),
        simulatedCourierAccountId: chosen?.courierAccountId ?? null,
        simulatedCourierName: chosen?.courierName ?? null,
        simulatedCostPaise: chosen?.costPaise ?? null,
        ruleName: couriers.rule?.name ?? null,
        changed,
      });
    }

    // Cost totals only over orders priced on both sides, so the delta compares like with like.
    const priced = rows.filter((r) => r.currentCostPaise !== null && r.simulatedCostPaise !== null);
    const currentCostPaise = priced.reduce((sum, r) => sum + (r.currentCostPaise ?? 0), 0);
    const simulatedCostPaise = priced.reduce((sum, r) => sum + (r.simulatedCostPaise ?? 0), 0);
    const byCourier = new Map<
      string,
      { courierAccountId: string; name: string; current: number; simulated: number }
    >();
    const bump = (id: string | null, field: 'current' | 'simulated') => {
      if (!id) return;
      const entry = byCourier.get(id) ?? {
        courierAccountId: id,
        name: nameOf.get(id) ?? id,
        current: 0,
        simulated: 0,
      };
      entry[field] += 1;
      byCourier.set(id, entry);
    };
    for (const r of rows) {
      bump(r.currentCourierAccountId, 'current');
      bump(r.simulatedCourierAccountId, 'simulated');
    }
    return {
      summary: {
        orders: rows.length,
        changed: rows.filter((r) => r.changed).length,
        currentCostPaise,
        simulatedCostPaise,
        deltaPaise: simulatedCostPaise - currentCostPaise,
        byCourier: [...byCourier.values()].sort(
          (a, b) => b.current + b.simulated - (a.current + a.simulated),
        ),
      },
      rows: [...rows.filter((r) => r.changed), ...rows.filter((r) => !r.changed)].slice(
        0,
        SIMULATION_ROWS,
      ),
    };
  }

  private check(conditions: AllocationConditions, outcome: RuleOutcome) {
    const errors = validateRule(conditions, outcome);
    if (errors.length) throw new BadRequestException(errors.join(' '));
  }

  private async keepVersion(
    manager: EntityManager,
    rule: Pick<AllocationRule, 'id' | 'organisationId' | 'version'> & RuleSnapshot,
    by: string | null,
  ) {
    await manager.insert(AllocationRuleVersion, {
      organisationId: rule.organisationId,
      ruleId: rule.id,
      version: rule.version,
      snapshot: snapshot(rule as AllocationRule),
      changedBy: by,
    });
  }

  private view(rule: AllocationRule, matched30d: number): RuleView {
    return {
      id: rule.id,
      name: rule.name,
      priority: rule.priority,
      conditions: rule.conditions,
      outcome: rule.outcome,
      isActive: rule.isActive,
      version: rule.version,
      updatedAt: rule.updatedAt,
      updatedBy: rule.updatedBy,
      matched30d,
    };
  }
}
