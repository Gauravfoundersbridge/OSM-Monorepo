/**
 * Courier scoring (Build Spec 1 §10 "Courier allocation"). Lower score is better.
 *
 * balanced = w.cost · norm(cost) + w.tat · norm(TAT) + w.delivered · (1 − deliveredRate)
 *          + w.rto · rtoRate
 *
 * `norm` is min-max over the eligible (serviceable, within limits, priced) candidates. Lane rates
 * come from the brand's own shipments on the lane (origin city → destination pincode prefix);
 * with fewer than 30 shipments they are blended with the platform prior:
 * rate = (n · own + 30 · prior) / (n + 30).
 */

export const ALLOCATION_STRATEGIES = [
  'cheapest',
  'fastest',
  'best_performance',
  'balanced',
] as const;
export type AllocationStrategy = (typeof ALLOCATION_STRATEGIES)[number];

export interface BalancedWeights {
  cost: number;
  tat: number;
  delivered: number;
  rto: number;
}

export const DEFAULT_BALANCED_WEIGHTS: BalancedWeights = {
  cost: 0.4,
  tat: 0.3,
  delivered: 0.2,
  rto: 0.1,
};

/** Platform prior used while a lane has too little history (§10). */
export const LANE_PRIOR = { deliveredRate: 0.9, rtoRate: 0.08 } as const;
export const LANE_PRIOR_WEIGHT = 30;

export interface LaneCounts {
  shipments: number;
  delivered: number;
  rto: number;
}

export interface LaneStats {
  shipments: number;
  deliveredRate: number;
  rtoRate: number;
  usedPrior: boolean;
}

const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

/** Own rate blended with the prior: (n·own + 30·prior)/(n+30) when n < 30, else own. */
export function blendRate(own: number, n: number, prior: number): number {
  if (n >= LANE_PRIOR_WEIGHT) return own;
  return (n * own + LANE_PRIOR_WEIGHT * prior) / (n + LANE_PRIOR_WEIGHT);
}

/** Lane rates from shipment counts, blended with the prior when history is thin. */
export function laneStats(counts: LaneCounts | null | undefined): LaneStats {
  const n = Math.max(0, counts?.shipments ?? 0);
  const ownDelivered = n ? (counts?.delivered ?? 0) / n : 0;
  const ownRto = n ? (counts?.rto ?? 0) / n : 0;
  return {
    shipments: n,
    deliveredRate: round4(blendRate(ownDelivered, n, LANE_PRIOR.deliveredRate)),
    rtoRate: round4(blendRate(ownRto, n, LANE_PRIOR.rtoRate)),
    usedPrior: n < LANE_PRIOR_WEIGHT,
  };
}

export interface CourierScoreInput {
  /** Stable key, e.g. `${courierAccountId}:${mode}`. */
  key: string;
  /** Serviceable and within the account's weight/COD limits. */
  eligible: boolean;
  costPaise: number | null;
  tatDays: number | null;
  lane: LaneStats;
}

export interface ScoredCourier<T extends CourierScoreInput = CourierScoreInput> {
  candidate: T;
  /** Balanced score (lower is better); null when not eligible or not priced. */
  score: number | null;
  /** 1 = best for the strategy; null when not eligible. */
  rank: number | null;
}

function minMax(values: number[]): (x: number) => number {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return (x) => (max === min ? 0 : (x - min) / (max - min));
}

const scorable = (c: CourierScoreInput) => c.eligible && c.costPaise !== null;

/**
 * Scores every candidate and ranks the eligible ones for `strategy`. cheapest / fastest /
 * best_performance sort on their single term and break ties by the balanced score; balanced
 * sorts on the score. Remaining ties go to the cheaper, then the key, so results are stable.
 */
export function scoreCouriers<T extends CourierScoreInput>(
  candidates: T[],
  weights: BalancedWeights = DEFAULT_BALANCED_WEIGHTS,
  strategy: AllocationStrategy = 'balanced',
): ScoredCourier<T>[] {
  const eligible = candidates.filter(scorable);
  const costs = eligible.map((c) => c.costPaise as number);
  const tats = eligible.filter((c) => c.tatDays !== null).map((c) => c.tatDays as number);
  const normCost = costs.length ? minMax(costs) : () => 0;
  const normTat = tats.length ? minMax(tats) : () => 0;

  const scored = candidates.map((candidate): ScoredCourier<T> => {
    if (!scorable(candidate)) return { candidate, score: null, rank: null };
    // Unknown TAT counts as the slowest.
    const tat = candidate.tatDays === null ? 1 : normTat(candidate.tatDays);
    const score =
      weights.cost * normCost(candidate.costPaise as number) +
      weights.tat * tat +
      weights.delivered * (1 - candidate.lane.deliveredRate) +
      weights.rto * candidate.lane.rtoRate;
    return { candidate, score: round4(score), rank: null };
  });

  const term = (s: ScoredCourier<T>): number => {
    const c = s.candidate;
    switch (strategy) {
      case 'cheapest':
        return c.costPaise as number;
      case 'fastest':
        return c.tatDays ?? Number.MAX_SAFE_INTEGER;
      case 'best_performance':
        return 1 - c.lane.deliveredRate + c.lane.rtoRate;
      case 'balanced':
        return s.score as number;
    }
  };
  const ranked = scored
    .filter((s) => s.score !== null)
    .sort(
      (a, b) =>
        term(a) - term(b) ||
        (a.score as number) - (b.score as number) ||
        (a.candidate.costPaise as number) - (b.candidate.costPaise as number) ||
        a.candidate.key.localeCompare(b.candidate.key),
    );
  ranked.forEach((s, index) => (s.rank = index + 1));
  return scored;
}
