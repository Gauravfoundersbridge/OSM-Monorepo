import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  AllocationFacts,
  AllocationStrategy,
  BalancedWeights,
  Cutoff,
  DEFAULT_CALENDAR,
  DecisionCandidate,
  LaneCounts,
  LaneStats,
  LocationCalendar,
  RuleLike,
  applyOutcome,
  chargeableWeightG,
  cutoffsForCourier,
  declaredWeightG,
  describePincode,
  distanceClass,
  DistanceClass,
  laneStats,
  nextCutoff,
  pickRule,
  rankLocations,
  scoreCouriers,
} from '@oms/oms-domain';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { Sku } from '../master-data/entities/sku.entity';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CourierAccountsService } from '../couriers/courier-accounts.service';
import { OrderLine } from '../orders/entities/order-line.entity';
import { Order } from '../orders/entities/order.entity';
import { AllocationSettings } from '../settings/order-settings.defaults';
import { ShippingRatesResult, ShippingRatesService } from '../shipping/shipping-rates.service';
import { AllocationRule, LocationChannelRule } from './entities/allocation.entities';
import { INVENTORY_PORT, InventoryPort } from './inventory/inventory.port';

/** One candidate location in the allocation panel (§6.1). */
export interface LocationOption {
  locationId: string;
  code: string;
  name: string;
  city: string;
  state: string;
  pincode: string;
  lines: { orderLineId: string; skuCode: string; qty: number; available: number }[];
  fullStock: boolean;
  distanceClass: DistanceClass;
  channelAllowed: boolean;
  cutoffAt: string | null;
  cutoffMinutesLeft: number | null;
  rank: number;
  recommended: boolean;
}

/** One candidate courier account + mode for a location (§6.1). */
export interface CourierOption {
  courierAccountId: string;
  courierName: string;
  mode: string | null;
  serviceable: boolean;
  reason?: string;
  codSupported: boolean;
  costPaise: number | null;
  tatDays: number | null;
  lane: LaneStats;
  withinLimits: boolean;
  score: number | null;
  rank: number | null;
  recommended: boolean;
  blockedByRule?: boolean;
}

export interface AllocationDecisionView {
  locationId: string | null;
  courierAccountId: string | null;
  mode: string | null;
  ruleId: string | null;
  ruleName: string | null;
  ruleVersion: number | null;
  strategy: string;
  reasons: string[];
}

/** `GET /orders/:id/allocation/options` (design note 06). */
export interface AllocationOptions {
  orderId: string;
  status: string;
  courierChosenAt: 'allocation' | 'pack';
  chargeableWeightG: number;
  paymentMode: 'cod' | 'prepaid';
  destinationPincode: string;
  locations: LocationOption[];
  couriers: CourierOption[];
  decision: AllocationDecisionView;
  partialStock: boolean;
}

export interface OpenLine {
  line: OrderLine;
  openQty: number;
  skuId: string | null;
}

export interface PlannedLocation extends LocationOption {
  anyStock: boolean;
  eligible: boolean;
  /** Available units per order line id at this location. */
  stock: Map<string, number>;
  originCity: string;
}

/** Everything allocation needs to know about an order, before choosing a courier. */
/** Packed facts that replace the pre-pack estimate (assign courier at pack, A7). */
export interface PackedFacts {
  weightG?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
}

export interface OrderPlan {
  order: Order;
  packed: PackedFacts | null;
  settings: AllocationSettings;
  openLines: OpenLine[];
  facts: AllocationFacts;
  weightG: number;
  paymentMode: 'cod' | 'prepaid';
  codAmountPaise: number;
  /** Ranked, best first. */
  locations: PlannedLocation[];
  recommendedLocationId: string | null;
  partialStock: boolean;
  locationReason: string;
}

export interface CourierPlan {
  couriers: CourierOption[];
  chosen: CourierOption | null;
  rule: RuleLike | null;
  ruleApplied: boolean;
  strategy: string;
  reasons: string[];
}

/** Caches shared across many orders (simulation). */
export interface PlanCache {
  rates: Map<string, Promise<ShippingRatesResult>>;
  lanes: Map<string, Promise<Map<string, LaneCounts>>>;
}

export const newPlanCache = (): PlanCache => ({ rates: new Map(), lanes: new Map() });

/** Final outcomes counted for lane performance (§10: own shipments, last 90 days). */
export const FINAL_STATUSES = [
  'delivered',
  'rto_initiated',
  'rto_in_transit',
  'rto_delivered',
  'lost',
  'damaged',
];
export const RTO_STATUSES = ['rto_initiated', 'rto_in_transit', 'rto_delivered'];

const DISTANCE_LABEL: Record<DistanceClass, string> = {
  same_prefix: 'same pincode area',
  same_state: 'same state',
  other: 'other state',
};

const isCod = (order: Order) =>
  order.paymentMode === 'cod' || (order.paymentMode === 'partial' && order.codToCollectPaise > 0);

export const openQty = (line: OrderLine) =>
  line.status === 'cancelled' ? 0 : Math.max(0, line.qtyOrdered - line.qtyCancelled);

/**
 * Builds the allocation panel data (Build Spec 1 §6.1, §10): candidate locations with stock per
 * line, distance, channel rules and cut-off; candidate couriers for a location with cost, TAT,
 * lane performance and score; and the recommendation with its reasons. Read-only.
 */
@Injectable()
export class AllocationPlanner {
  private readonly logger = new Logger(AllocationPlanner.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Location) private readonly locationsRepo: Repository<Location>,
    @InjectRepository(Sku) private readonly skus: Repository<Sku>,
    @InjectRepository(Pincode) private readonly pincodes: Repository<Pincode>,
    @InjectRepository(LocationChannelRule)
    private readonly channelRules: Repository<LocationChannelRule>,
    @InjectRepository(AllocationRule) private readonly rules: Repository<AllocationRule>,
    @Inject(INVENTORY_PORT) private readonly inventory: InventoryPort,
    private readonly rates: ShippingRatesService,
    private readonly accounts: CourierAccountsService,
  ) {}

  async plan(
    order: Order,
    settings: AllocationSettings,
    packed: PackedFacts | null = null,
    now = new Date(),
  ): Promise<OrderPlan> {
    const organisationId = order.organisationId;
    const lines = [...(order.lines ?? [])].sort((a, b) => a.lineNo - b.lineNo);
    const codes = [...new Set(lines.filter((l) => !l.skuId).map((l) => l.sku))];
    const [skuRows, locations, channelRows, pin] = await Promise.all([
      codes.length || lines.some((l) => l.skuId)
        ? this.skus.find({
            where: [
              ...(codes.length ? [{ organisationId, code: In(codes) }] : []),
              ...(lines.some((l) => l.skuId)
                ? [{ organisationId, id: In(lines.filter((l) => l.skuId).map((l) => l.skuId!)) }]
                : []),
            ],
          })
        : Promise.resolve([] as Sku[]),
      this.locationsRepo.find({
        where: { organisationId, isActive: true },
        order: { isDefault: 'DESC', code: 'ASC' },
      }),
      this.channelRules.find({ where: { organisationId, channel: order.channel } }),
      this.pincodes.findOne({ where: { pincode: order.shippingAddress.pincode } }),
    ]);
    const skuByCode = new Map(skuRows.map((s) => [s.code, s]));
    const skuById = new Map(skuRows.map((s) => [s.id, s]));
    const openLines: OpenLine[] = lines
      .map((line) => ({
        line,
        openQty: openQty(line),
        skuId: line.skuId ?? skuByCode.get(line.sku)?.id ?? null,
      }))
      .filter((l) => l.openQty > 0);

    const paymentMode = isCod(order) ? 'cod' : 'prepaid';
    const weightG = packed?.weightG
      ? chargeableWeightG(packed.weightG)
      : chargeableWeightG(
          declaredWeightG(
            openLines.map((l) => ({
              qty: l.openQty,
              weightG: l.line.weightG ?? (l.skuId ? skuById.get(l.skuId)?.weightG : null),
            })),
          ),
        );
    const destination = describePincode(order.shippingAddress.pincode, {
      pincode: order.shippingAddress.pincode,
      city: pin?.city ?? order.shippingAddress.city,
      state: pin?.state ?? order.shippingAddress.state,
    });
    const facts: AllocationFacts = {
      channel: order.channel,
      paymentMode,
      orderValuePaise: order.totalPaise,
      weightG,
      destination: {
        state: destination.state,
        zone: destination.region,
        pincode: destination.pincode,
      },
      skuCodes: openLines.map((l) => l.line.sku),
      locationId: null,
      priority: order.priority,
      b2b: order.isB2b,
    };

    const skuIds = [...new Set(openLines.map((l) => l.skuId).filter((id): id is string => !!id))];
    const [levels, calendars, cutoffs] = await Promise.all([
      this.inventory.available(
        organisationId,
        skuIds,
        locations.map((l) => l.id),
      ),
      this.calendars(organisationId),
      this.cutoffs(
        organisationId,
        locations.map((l) => l.id),
      ),
    ]);
    const levelOf = new Map(levels.map((s) => [`${s.locationId}:${s.skuId}`, s.available]));
    const channelByLocation = channelRuleIndex(channelRows, destination.state, facts.skuCodes);

    const candidates = locations.map((location) => {
      const stock = new Map<string, number>();
      // Two lines with the same SKU share the location's stock.
      const left = new Map<string, number>();
      const lineViews = openLines.map(({ line, openQty: qty, skuId }) => {
        const key = `${location.id}:${skuId}`;
        const pool = skuId ? (left.get(key) ?? levelOf.get(key) ?? 0) : 0;
        if (skuId) left.set(key, Math.max(0, pool - qty));
        stock.set(line.id, pool);
        return { orderLineId: line.id, skuCode: line.sku, qty, available: pool };
      });
      const calendar = calendars.get(location.id) ?? { calendar: DEFAULT_CALENDAR, priority: 100 };
      const cutoff = nextCutoff(
        now,
        cutoffsForCourier(cutoffs.get(location.id) ?? [], null),
        calendar.calendar,
      );
      const originState = location.address?.state ?? '';
      return {
        locationId: location.id,
        code: location.code,
        name: location.name,
        city: location.address?.city ?? '',
        state: originState,
        pincode: location.pincode,
        lines: lineViews,
        fullStock: openLines.length > 0 && lineViews.every((l) => l.available >= l.qty),
        anyStock: lineViews.some((l) => l.available > 0),
        distanceClass: distanceClass(
          { pincode: location.pincode, state: originState },
          { pincode: destination.pincode, state: destination.state },
        ),
        channelAllowed: !channelByLocation || channelByLocation.has(location.id),
        channelPriority: channelByLocation?.get(location.id) ?? null,
        locationPriority: calendar.priority,
        stockDepth: lineViews.reduce((sum, l) => sum + l.available, 0),
        cutoffAt: cutoff ? cutoff.toISOString() : null,
        cutoffMinutesLeft: cutoff ? Math.max(0, Math.round((+cutoff - +now) / 60_000)) : null,
        stock,
        originCity: location.address?.city ?? '',
      };
    });
    const ranked = rankLocations(candidates, { splitAllowed: false });
    const recommended = ranked.find((r) => r.eligible && r.rank === 1) ?? null;
    const allowed = ranked.filter((r) => r.candidate.channelAllowed);
    const partialStock = !allowed.some((r) => r.candidate.fullStock);
    const planned: PlannedLocation[] = ranked.map(({ candidate, rank, eligible }) => {
      const { channelPriority: _cp, locationPriority: _lp, stockDepth: _sd, ...view } = candidate;
      void _cp;
      void _lp;
      void _sd;
      return {
        ...view,
        rank,
        eligible,
        recommended: recommended?.candidate.locationId === candidate.locationId,
      };
    });

    let locationReason: string;
    if (!openLines.length) locationReason = 'The order has no open lines to allocate.';
    else if (recommended)
      locationReason = `${recommended.candidate.code} has stock for every line (${DISTANCE_LABEL[recommended.candidate.distanceClass]}).`;
    else if (allowed.some((r) => r.candidate.anyStock))
      locationReason = 'No single location has stock for every line.';
    else locationReason = 'No location has stock for this order.';

    return {
      order,
      packed,
      settings,
      openLines,
      facts,
      weightG,
      paymentMode,
      codAmountPaise: paymentMode === 'cod' ? order.codToCollectPaise : 0,
      locations: planned,
      recommendedLocationId: recommended?.candidate.locationId ?? null,
      partialStock: openLines.length > 0 && partialStock,
      locationReason,
    };
  }

  /** Active rules in evaluation order. */
  activeRules(organisationId: string): Promise<AllocationRule[]> {
    return this.rules.find({
      where: { organisationId, isActive: true, priority: Not(IsNull()) },
      order: { priority: 'ASC' },
    });
  }

  /**
   * Couriers for `locationId` (§10 courier allocation): serviceable for the destination and
   * payment mode within weight/COD limits, rules in priority order, default strategy balanced.
   * `rules` overrides the stored rules (simulation of a draft set).
   */
  async couriers(
    plan: OrderPlan,
    locationId: string,
    rules?: RuleLike[],
    cache: PlanCache = newPlanCache(),
  ): Promise<CourierPlan> {
    const { order, settings } = plan;
    const organisationId = order.organisationId;
    const location = plan.locations.find((l) => l.locationId === locationId);
    if (!location)
      return {
        couriers: [],
        chosen: null,
        rule: null,
        ruleApplied: false,
        strategy: 'balanced',
        reasons: [],
      };

    const rateKey = [
      organisationId,
      locationId,
      order.shippingAddress.pincode,
      plan.weightG,
      plan.paymentMode,
      plan.codAmountPaise,
      plan.packed?.lengthMm ?? '',
      plan.packed?.widthMm ?? '',
      plan.packed?.heightMm ?? '',
    ].join('|');
    let ratesPromise = cache.rates.get(rateKey);
    if (!ratesPromise) {
      ratesPromise = this.rates.rates(organisationId, {
        shipFromLocationId: locationId,
        toPincode: order.shippingAddress.pincode,
        weightG: plan.weightG,
        paymentMode: plan.paymentMode,
        codAmountPaise: plan.paymentMode === 'cod' ? plan.codAmountPaise : undefined,
        // Packed box: the rate card applies the courier's own volumetric divisor (§10).
        ...(plan.packed?.lengthMm && plan.packed.widthMm && plan.packed.heightMm
          ? {
              lengthCm: Math.max(1, Math.round(plan.packed.lengthMm / 10)),
              widthCm: Math.max(1, Math.round(plan.packed.widthMm / 10)),
              heightCm: Math.max(1, Math.round(plan.packed.heightMm / 10)),
            }
          : {}),
      });
      cache.rates.set(rateKey, ratesPromise);
    }
    const prefix = order.shippingAddress.pincode.slice(0, 3);
    const laneKey = `${organisationId}|${location.originCity.toLowerCase()}|${prefix}`;
    let lanePromise = cache.lanes.get(laneKey);
    if (!lanePromise) {
      lanePromise = this.laneCounts(organisationId, location.originCity, prefix);
      cache.lanes.set(laneKey, lanePromise);
    }
    const [rates, lanes, accounts] = await Promise.all([
      ratesPromise,
      lanePromise,
      this.accounts.listActive(organisationId),
    ]);
    const accountById = new Map<string, CourierAccount>(accounts.map((a) => [a.id, a]));

    const candidates = rates.quotes
      .filter((q) => accountById.has(q.courierAccountId))
      .map((q): DecisionCandidate & { option: CourierOption } => {
        const account = accountById.get(q.courierAccountId)!;
        const limits = courierLimitProblems(account, {
          weightG: q.chargeableWeightG ?? plan.weightG,
          codAmountPaise: plan.paymentMode === 'cod' ? plan.codAmountPaise : 0,
          declaredValuePaise: order.totalPaise,
          dims: plan.packed,
        });
        const lane = laneStats(lanes.get(q.courierAccountId));
        const withinLimits = limits.length === 0;
        const option: CourierOption = {
          courierAccountId: q.courierAccountId,
          courierName: q.label,
          mode: q.mode,
          serviceable: q.serviceable,
          ...(q.reason || limits[0] ? { reason: q.reason ?? limits[0] } : {}),
          codSupported: account.services.includes('cod'),
          costPaise: q.totalPaise,
          tatDays: q.tatDays,
          lane,
          withinLimits,
          score: null,
          rank: null,
          recommended: false,
        };
        return {
          key: `${q.courierAccountId}:${q.mode ?? ''}`,
          courierAccountId: q.courierAccountId,
          mode: q.mode,
          label: q.label,
          eligible: q.serviceable && withinLimits,
          costPaise: q.totalPaise,
          tatDays: q.tatDays,
          lane,
          option,
        };
      });

    const weights: BalancedWeights = settings.balancedWeights;
    const rescore = (list: typeof candidates, strategy: AllocationStrategy) =>
      scoreCouriers(list, weights, strategy);
    const scored = rescore(candidates, 'balanced');
    const ruleSet = rules ?? (await this.activeRules(organisationId));
    const rule = pickRule(ruleSet, { ...plan.facts, locationId });
    const decision = applyOutcome(rule, scored, rescore, 'balanced', order.id);

    const couriers = decision.ranked.map((s) => ({
      ...s.candidate.option,
      score: s.score,
      rank: s.rank,
      recommended: decision.chosen?.candidate.key === s.candidate.key,
      ...(decision.blocked.has(s.candidate.key) ? { blockedByRule: true } : {}),
    }));
    couriers.sort(
      (a, b) =>
        (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) ||
        Number(b.serviceable) - Number(a.serviceable) ||
        a.courierName.localeCompare(b.courierName),
    );
    return {
      couriers,
      chosen: couriers.find((c) => c.recommended) ?? null,
      rule: decision.ruleApplied ? rule : null,
      ruleApplied: decision.ruleApplied,
      strategy: decision.strategy,
      reasons: decision.reasons,
    };
  }

  /** Panel data: plan + couriers for the recommended (or top-ranked) location. */
  async options(order: Order, settings: AllocationSettings): Promise<AllocationOptions> {
    const plan = await this.plan(order, settings);
    const shown = plan.recommendedLocationId ?? plan.locations[0]?.locationId ?? null;
    const couriers = shown ? await this.couriers(plan, shown) : null;
    return toOptions(plan, couriers);
  }

  /** Brand shipments with a final outcome on the lane, last 90 days, per courier account. */
  private async laneCounts(
    organisationId: string,
    originCity: string,
    prefix: string,
  ): Promise<Map<string, LaneCounts>> {
    const rows = await this.dataSource.query<
      { courier_account_id: string; shipments: number; delivered: number; rto: number }[]
    >(
      `SELECT s.courier_account_id,
              COUNT(*)::int AS shipments,
              COUNT(*) FILTER (WHERE s.status = 'delivered')::int AS delivered,
              COUNT(*) FILTER (WHERE s.status = ANY($5))::int AS rto
         FROM shipments s
         JOIN locations l ON l.id = s.ship_from_location_id AND l.organisation_id = s.organisation_id
        WHERE s.organisation_id = $1 AND s.direction = 'forward'
          AND s.status = ANY($4)
          AND s.created_at >= now() - interval '90 days'
          AND lower(l.address->>'city') = lower($2)
          AND left(s.destination_pincode, 3) = $3
        GROUP BY s.courier_account_id`,
      [organisationId, originCity, prefix, FINAL_STATUSES, RTO_STATUSES],
    );
    return new Map(
      rows.map((r) => [
        r.courier_account_id,
        { shipments: Number(r.shipments), delivered: Number(r.delivered), rto: Number(r.rto) },
      ]),
    );
  }

  /** Location calendar + priority (SLA track columns); defaults when not there yet. */
  private async calendars(
    organisationId: string,
  ): Promise<Map<string, { calendar: LocationCalendar; priority: number }>> {
    try {
      const rows = await this.dataSource.query<
        {
          id: string;
          timezone: string | null;
          business_hours: LocationCalendar['businessHours'];
          holidays: string[] | null;
          priority: number | null;
        }[]
      >(
        `SELECT id, timezone, business_hours, holidays::text[] AS holidays, priority
           FROM locations WHERE organisation_id = $1`,
        [organisationId],
      );
      return new Map(
        rows.map((r) => [
          r.id,
          {
            calendar: {
              timezone: r.timezone ?? DEFAULT_CALENDAR.timezone,
              businessHours: r.business_hours ?? null,
              holidays: r.holidays ?? [],
            },
            priority: r.priority ?? 100,
          },
        ]),
      );
    } catch (error) {
      this.logger.debug(`Location calendars unavailable: ${(error as Error).message}`);
      return new Map();
    }
  }

  /** Pickup cut-offs per location (SLA track table); none when not there yet. */
  private async cutoffs(
    organisationId: string,
    locationIds: string[],
  ): Promise<Map<string, (Cutoff & { courierAccountId: string | null })[]>> {
    const result = new Map<string, (Cutoff & { courierAccountId: string | null })[]>();
    if (!locationIds.length) return result;
    try {
      const rows = await this.dataSource.query<
        {
          location_id: string;
          courier_account_id: string | null;
          cutoff_time: string;
          days: number[];
        }[]
      >(
        `SELECT location_id, courier_account_id, cutoff_time, days
           FROM location_cutoffs WHERE organisation_id = $1 AND location_id = ANY($2)`,
        [organisationId, locationIds],
      );
      for (const r of rows) {
        const list = result.get(r.location_id) ?? [];
        list.push({
          courierAccountId: r.courier_account_id,
          cutoffTime: String(r.cutoff_time).slice(0, 5),
          days: (r.days ?? []).map(Number),
        });
        result.set(r.location_id, list);
      }
    } catch (error) {
      this.logger.debug(`Location cut-offs unavailable: ${(error as Error).message}`);
    }
    return result;
  }
}

/**
 * Channel-to-location rules (§7.6, addendum A5) → allowed locations with their priority, or null
 * when the channel has no rules (every location allowed). A row applies when its states and SKU
 * group (both optional) match; default rows always apply, ranked after specific matches.
 */
export function channelRuleIndex(
  rows: Pick<
    LocationChannelRule,
    'locationId' | 'priority' | 'states' | 'skuCodes' | 'isDefault'
  >[],
  destinationState: string,
  skuCodes: string[],
): Map<string, number> | null {
  if (!rows.length) return null;
  const key = (v: string) => v.trim().toLowerCase();
  const state = key(destinationState);
  const skus = new Set(skuCodes.map(key));
  const result = new Map<string, number>();
  for (const row of rows) {
    const stateOk = !row.states?.length || row.states.some((s) => key(s) === state);
    const skuOk = !row.skuCodes?.length || row.skuCodes.some((s) => skus.has(key(s)));
    if (!row.isDefault && !(stateOk && skuOk)) continue;
    const priority =
      row.isDefault && !(row.states?.length || row.skuCodes?.length)
        ? 1_000_000 + row.priority
        : row.priority;
    const current = result.get(row.locationId);
    if (current === undefined || priority < current) result.set(row.locationId, priority);
  }
  return result;
}

/** Why a courier account cannot take the parcel (weight, COD, value, box size; A6). */
export function courierLimitProblems(
  account: Pick<
    CourierAccount,
    | 'label'
    | 'maxWeightG'
    | 'maxCodPaise'
    | 'maxDeclaredValuePaise'
    | 'maxLengthMm'
    | 'maxWidthMm'
    | 'maxHeightMm'
  >,
  parcel: {
    weightG: number;
    codAmountPaise: number;
    declaredValuePaise: number;
    dims?: PackedFacts | null;
  },
): string[] {
  const problems: string[] = [];
  if (account.maxWeightG && parcel.weightG > account.maxWeightG)
    problems.push(`Above ${account.label}'s weight limit`);
  if (account.maxCodPaise && parcel.codAmountPaise > account.maxCodPaise)
    problems.push(`Above ${account.label}'s COD limit`);
  if (account.maxDeclaredValuePaise && parcel.declaredValuePaise > account.maxDeclaredValuePaise)
    problems.push(`Above ${account.label}'s declared value limit`);
  const d = parcel.dims;
  if (
    d &&
    ((account.maxLengthMm && (d.lengthMm ?? 0) > account.maxLengthMm) ||
      (account.maxWidthMm && (d.widthMm ?? 0) > account.maxWidthMm) ||
      (account.maxHeightMm && (d.heightMm ?? 0) > account.maxHeightMm))
  )
    problems.push(`Box larger than ${account.label} accepts`);
  return problems;
}

/** Strips planner internals into the API shape. */
export function toOptions(plan: OrderPlan, couriers: CourierPlan | null): AllocationOptions {
  const locationId = plan.recommendedLocationId;
  const chosen = locationId ? (couriers?.chosen ?? null) : null;
  return {
    orderId: plan.order.id,
    status: plan.order.status,
    courierChosenAt: plan.settings.courierChosenAt,
    chargeableWeightG: plan.weightG,
    paymentMode: plan.paymentMode,
    destinationPincode: plan.order.shippingAddress.pincode,
    locations: plan.locations.map(publicLocation),
    couriers: couriers?.couriers ?? [],
    decision: {
      locationId,
      courierAccountId: chosen?.courierAccountId ?? null,
      mode: chosen?.mode ?? null,
      ruleId: locationId ? (couriers?.rule?.id ?? null) : null,
      ruleName: locationId ? (couriers?.rule?.name ?? null) : null,
      ruleVersion: locationId ? (couriers?.rule?.version ?? null) : null,
      strategy: couriers?.strategy ?? 'balanced',
      reasons: [plan.locationReason, ...(locationId ? (couriers?.reasons ?? []) : [])],
    },
    partialStock: plan.partialStock,
  };
}

export function publicLocation(location: PlannedLocation): LocationOption {
  const { anyStock: _a, eligible: _e, stock: _s, originCity: _o, ...view } = location;
  void _a;
  void _e;
  void _s;
  void _o;
  return view;
}
