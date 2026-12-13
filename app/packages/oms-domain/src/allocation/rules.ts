import {
  ALLOCATION_STRATEGIES,
  AllocationStrategy,
  ScoredCourier,
  CourierScoreInput,
} from './score';

/**
 * Courier allocation rules (Build Spec 1 §8.7; ClickPost courier allocation engine). Rules are
 * evaluated top to bottom; the first active rule whose conditions all hold decides; when none
 * matches (or the matching rule's couriers cannot take the order) the default strategy decides.
 */

export interface Range {
  min?: number;
  max?: number;
}

/** Every field optional; the ones present are AND-ed. Lists match any one of their values. */
export interface AllocationConditions {
  channels?: string[];
  paymentModes?: ('cod' | 'prepaid')[];
  orderValuePaise?: Range;
  weightG?: Range;
  destination?: {
    states?: string[];
    /** Courier regions: north, south, east, west, north_east (pincode master scheme). */
    zones?: string[];
    pincodes?: string[];
    pincodePrefixes?: string[];
  };
  /** Any line carries one of these SKU codes. */
  skuCodes?: string[];
  /** Ship-from location. */
  locationIds?: string[];
  priority?: boolean;
  b2b?: boolean;
}

export interface CourierChoice {
  courierAccountId: string;
  mode?: string | null;
}

/**
 * `courier`: one account and mode (spec). `priority_list`: ordered accounts, the first that can
 * take the order wins (ClickPost). `strategy`: rank the allowed couriers by a strategy.
 */
export type RuleOutcome =
  | { kind: 'courier'; courierAccountId: string; mode: string }
  | { kind: 'priority_list'; couriers: CourierChoice[] }
  | { kind: 'strategy'; strategy: AllocationStrategy; allow?: string[]; block?: string[] }
  | { kind: 'weighted_split'; couriers: WeightedChoice[] };

/** ClickPost-style load balancing: share of orders per courier (percents add up to 100). */
export interface WeightedChoice {
  courierAccountId: string;
  mode?: string | null;
  percent: number;
}

/** Stable 0–99 bucket for an order id (FNV-1a), so a re-run picks the same courier. */
export function orderBucket(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

/**
 * Courier order for a weighted split: the one whose percent band holds the order's bucket first,
 * then the others in list order (fall-through when the first cannot take the order).
 */
export function weightedOrder(choices: WeightedChoice[], seed: string): WeightedChoice[] {
  const total = choices.reduce((sum, c) => sum + Math.max(0, c.percent), 0) || 1;
  const bucket = (orderBucket(seed) * total) / 100;
  let edge = 0;
  let index = choices.length - 1;
  for (let i = 0; i < choices.length; i++) {
    edge += Math.max(0, choices[i].percent);
    if (bucket < edge) {
      index = i;
      break;
    }
  }
  return [...choices.slice(index), ...choices.slice(0, index)];
}

export interface AllocationFacts {
  channel: string;
  paymentMode: 'cod' | 'prepaid';
  orderValuePaise: number;
  weightG: number;
  destination: { state: string; zone: string; pincode: string };
  skuCodes: string[];
  locationId: string | null;
  priority: boolean;
  b2b: boolean;
}

export interface RuleLike {
  id: string;
  name: string;
  priority: number | null;
  isActive: boolean;
  version: number;
  conditions: AllocationConditions;
  outcome: RuleOutcome;
}

const key = (value: string) => value.trim().toLowerCase();
const anyOf = (list: string[] | undefined, value: string) =>
  !list?.length || list.some((item) => key(item) === key(value));
const inRange = (range: Range | undefined, value: number) =>
  !range ||
  ((range.min === undefined || range.min === null || value >= range.min) &&
    (range.max === undefined || range.max === null || value <= range.max));

/** True when every present condition holds for `facts`. Empty conditions match everything. */
export function matchRule(conditions: AllocationConditions, facts: AllocationFacts): boolean {
  const c = conditions ?? {};
  const d = c.destination;
  return (
    anyOf(c.channels, facts.channel) &&
    anyOf(c.paymentModes, facts.paymentMode) &&
    inRange(c.orderValuePaise, facts.orderValuePaise) &&
    inRange(c.weightG, facts.weightG) &&
    anyOf(d?.states, facts.destination.state) &&
    anyOf(d?.zones, facts.destination.zone) &&
    anyOf(d?.pincodes, facts.destination.pincode) &&
    (!d?.pincodePrefixes?.length ||
      d.pincodePrefixes.some((prefix) => facts.destination.pincode.startsWith(prefix.trim()))) &&
    (!c.skuCodes?.length || facts.skuCodes.some((sku) => anyOf(c.skuCodes, sku))) &&
    (!c.locationIds?.length ||
      (facts.locationId !== null && anyOf(c.locationIds, facts.locationId))) &&
    (c.priority === undefined || c.priority === null || c.priority === facts.priority) &&
    (c.b2b === undefined || c.b2b === null || c.b2b === facts.b2b)
  );
}

/** First active rule (lowest priority number) whose conditions hold; null when none. */
export function pickRule<T extends RuleLike>(rules: T[], facts: AllocationFacts): T | null {
  const ordered = rules
    .filter((rule) => rule.isActive && rule.priority !== null)
    .sort((a, b) => (a.priority as number) - (b.priority as number));
  return ordered.find((rule) => matchRule(rule.conditions, facts)) ?? null;
}

const isStringList = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '');

function checkRange(name: string, range: unknown, errors: string[]): void {
  if (range === undefined || range === null) return;
  if (typeof range !== 'object') {
    errors.push(`${name} must be { min, max }.`);
    return;
  }
  const { min, max } = range as Range;
  for (const [label, value] of [
    ['min', min],
    ['max', max],
  ] as const)
    if (value !== undefined && value !== null && !(Number.isInteger(value) && value >= 0))
      errors.push(`${name}.${label} must be a whole number of at least 0.`);
  if (typeof min === 'number' && typeof max === 'number' && min > max)
    errors.push(`${name}.min is above ${name}.max.`);
}

/** Plain-language problems with a rule's conditions and outcome; empty when valid. */
export function validateRule(conditions: unknown, outcome: unknown): string[] {
  const errors: string[] = [];
  const c = (conditions ?? {}) as Record<string, unknown>;
  if (typeof c !== 'object' || Array.isArray(c)) errors.push('conditions must be an object.');
  else {
    for (const list of ['channels', 'paymentModes', 'skuCodes', 'locationIds'])
      if (c[list] !== undefined && !isStringList(c[list]))
        errors.push(`conditions.${list} must be a list of text values.`);
    if (
      Array.isArray(c.paymentModes) &&
      !c.paymentModes.every((mode) => mode === 'cod' || mode === 'prepaid')
    )
      errors.push('conditions.paymentModes can hold cod and prepaid only.');
    checkRange('conditions.orderValuePaise', c.orderValuePaise, errors);
    checkRange('conditions.weightG', c.weightG, errors);
    const d = c.destination as Record<string, unknown> | undefined;
    if (d !== undefined && d !== null) {
      if (typeof d !== 'object') errors.push('conditions.destination must be an object.');
      else
        for (const list of ['states', 'zones', 'pincodes', 'pincodePrefixes'])
          if (d[list] !== undefined && !isStringList(d[list]))
            errors.push(`conditions.destination.${list} must be a list of text values.`);
    }
    for (const flag of ['priority', 'b2b'])
      if (c[flag] !== undefined && c[flag] !== null && typeof c[flag] !== 'boolean')
        errors.push(`conditions.${flag} must be true or false.`);
  }

  const o = outcome as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') errors.push('outcome is required.');
  else if (o.kind === 'courier') {
    if (typeof o.courierAccountId !== 'string' || !o.courierAccountId)
      errors.push('outcome.courierAccountId is required.');
    if (typeof o.mode !== 'string' || !o.mode) errors.push('outcome.mode is required.');
  } else if (o.kind === 'priority_list') {
    const list = o.couriers as unknown[];
    if (!Array.isArray(list) || !list.length)
      errors.push('outcome.couriers must list at least one courier account.');
    else if (
      !list.every(
        (item) =>
          item &&
          typeof (item as CourierChoice).courierAccountId === 'string' &&
          (item as CourierChoice).courierAccountId !== '',
      )
    )
      errors.push('Every outcome.couriers entry needs a courierAccountId.');
  } else if (o.kind === 'strategy') {
    if (!(ALLOCATION_STRATEGIES as readonly unknown[]).includes(o.strategy))
      errors.push(`outcome.strategy must be one of ${ALLOCATION_STRATEGIES.join(', ')}.`);
    for (const list of ['allow', 'block'])
      if (o[list] !== undefined && !isStringList(o[list]))
        errors.push(`outcome.${list} must be a list of courier account ids.`);
  } else if (o.kind === 'weighted_split') {
    const list = o.couriers as WeightedChoice[];
    if (!Array.isArray(list) || list.length < 2)
      errors.push('outcome.couriers must list at least two courier accounts with a percent.');
    else {
      if (!list.every((c) => c && typeof c.courierAccountId === 'string' && c.courierAccountId))
        errors.push('Every outcome.couriers entry needs a courierAccountId.');
      if (!list.every((c) => Number.isInteger(c?.percent) && c.percent > 0))
        errors.push('Every outcome.couriers percent must be a whole number above 0.');
      else if (list.reduce((sum, c) => sum + c.percent, 0) !== 100)
        errors.push('outcome.couriers percents must add up to 100.');
    }
  } else errors.push('outcome.kind must be courier, priority_list, strategy or weighted_split.');
  return errors;
}

/** Courier candidate as the decision needs it. */
export interface DecisionCandidate extends CourierScoreInput {
  courierAccountId: string;
  mode: string | null;
  label: string;
}

export interface CourierDecision<T extends DecisionCandidate> {
  chosen: ScoredCourier<T> | null;
  /** Strategy that ranked the list shown (the rule's, or the default). */
  strategy: AllocationStrategy | 'rule_courier' | 'rule_priority_list' | 'rule_weighted_split';
  /** True when the rule decided; false when it fell through to the default. */
  ruleApplied: boolean;
  /** Candidate keys the rule's allow/block list excluded. */
  blocked: Set<string>;
  /** Every candidate with the score and rank to show (blocked ones unranked). */
  ranked: ScoredCourier<T>[];
  reasons: string[];
}

const rupees = (paise: number | null) =>
  paise === null ? '' : `₹${(paise / 100).toFixed(paise % 100 ? 2 : 0)}`;
const named = (c: DecisionCandidate) => `${c.label}${c.mode ? ` ${c.mode}` : ''}`;

/**
 * Applies a rule outcome to scored candidates (scored with the default strategy). A courier or
 * priority list picks the first named account that is eligible; a strategy re-ranks the allowed
 * candidates. Nothing usable → fall through to the default ranking, with the reason.
 */
export function applyOutcome<T extends DecisionCandidate>(
  rule: Pick<RuleLike, 'name' | 'outcome'> | null,
  scored: ScoredCourier<T>[],
  rescore: (candidates: T[], strategy: AllocationStrategy) => ScoredCourier<T>[],
  defaultStrategy: AllocationStrategy = 'balanced',
  /** Order id; picks the courier of a weighted split. */
  seed = '',
): CourierDecision<T> {
  const usable = (s: ScoredCourier<T>) => s.score !== null;
  const best = (list: ScoredCourier<T>[]) =>
    list
      .filter((s) => s.rank !== null)
      .sort((a, b) => (a.rank as number) - (b.rank as number))[0] ?? null;
  const fallback = (reasons: string[]): CourierDecision<T> => {
    const chosen = best(scored);
    return {
      chosen,
      strategy: defaultStrategy,
      ruleApplied: false,
      blocked: new Set(),
      ranked: scored,
      reasons: [
        ...reasons,
        chosen
          ? `${defaultStrategy === 'balanced' ? 'Best balanced score' : `Default ${defaultStrategy}`}: ${named(chosen.candidate)} (${rupees(chosen.candidate.costPaise)}, ${chosen.candidate.tatDays ?? '?'} days)`
          : 'No serviceable courier for this order.',
      ],
    };
  };
  if (!rule) return fallback(['No rule matched.']);

  const o = rule.outcome;
  if (o.kind === 'courier' || o.kind === 'priority_list' || o.kind === 'weighted_split') {
    const wanted: CourierChoice[] =
      o.kind === 'courier'
        ? [{ courierAccountId: o.courierAccountId, mode: o.mode }]
        : o.kind === 'weighted_split'
          ? weightedOrder(o.couriers, seed)
          : o.couriers;
    for (const choice of wanted) {
      const hit = scored.find(
        (s) =>
          s.candidate.courierAccountId === choice.courierAccountId &&
          (!choice.mode || s.candidate.mode === choice.mode) &&
          usable(s),
      );
      if (hit)
        return {
          chosen: hit,
          strategy: `rule_${o.kind}`,
          ruleApplied: true,
          blocked: new Set(),
          ranked: scored,
          reasons: [`Rule '${rule.name}' → ${named(hit.candidate)}`],
        };
    }
    return fallback([`Rule '${rule.name}' matched but none of its couriers can take this order.`]);
  }

  const allow = o.allow?.length ? new Set(o.allow) : null;
  const block = new Set(o.block ?? []);
  const blocked = new Set(
    scored
      .filter(
        (s) =>
          (allow && !allow.has(s.candidate.courierAccountId)) ||
          block.has(s.candidate.courierAccountId),
      )
      .map((s) => s.candidate.key),
  );
  const allowed = scored.map((s) => s.candidate).filter((c) => !blocked.has(c.key));
  const reranked = rescore(allowed, o.strategy);
  const chosen = best(reranked);
  if (!chosen)
    return {
      ...fallback([`Rule '${rule.name}' matched but no allowed courier can take this order.`]),
      blocked,
    };
  const byKey = new Map(reranked.map((s) => [s.candidate.key, s]));
  return {
    chosen,
    strategy: o.strategy,
    ruleApplied: true,
    blocked,
    ranked: scored.map((s) => byKey.get(s.candidate.key) ?? { ...s, rank: null }),
    reasons: [
      `Rule '${rule.name}' → ${o.strategy.replace('_', ' ')}: ${named(chosen.candidate)} (${rupees(chosen.candidate.costPaise)}, ${chosen.candidate.tatDays ?? '?'} days)`,
    ],
  };
}
