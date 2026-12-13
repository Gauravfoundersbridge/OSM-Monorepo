/**
 * Allocation API types (design note 06 "Phase 5 — Allocation and SLA", §API Allocation).
 * Money is integer paise; weights are grams.
 */

export type CourierMode = 'surface' | 'air';
export type DistanceClass = 'same_prefix' | 'same_state' | 'other';
export type Strategy = 'cheapest' | 'fastest' | 'best_performance' | 'balanced';

export const STRATEGY_LABELS: Record<Strategy, string> = {
  cheapest: 'Cheapest',
  fastest: 'Fastest',
  best_performance: 'Best performance',
  balanced: 'Balanced (cost, speed, lane performance)',
};

export const DISTANCE_LABELS: Record<DistanceClass, string> = {
  same_prefix: 'Same area',
  same_state: 'Same state',
  other: 'Other state',
};

export interface LocationCandidate {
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

export interface LaneStats {
  shipments: number;
  deliveredRate: number;
  rtoRate: number;
  usedPrior: boolean;
}

export interface CourierCandidate {
  courierAccountId: string;
  courierName: string;
  mode: CourierMode;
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

export interface AllocationDecision {
  locationId: string | null;
  courierAccountId: string | null;
  mode: string | null;
  ruleId: string | null;
  ruleName: string | null;
  ruleVersion: number | null;
  strategy: string;
  /** Human-readable, e.g. "Rule 'COD North' → Delhivery surface". */
  reasons: string[];
}

/** GET /v1/orders/:id/allocation/options */
export interface AllocationOptions {
  orderId: string;
  status: string;
  courierChosenAt: 'allocation' | 'pack';
  chargeableWeightG: number;
  paymentMode: 'cod' | 'prepaid';
  destinationPincode: string;
  locations: LocationCandidate[];
  couriers: CourierCandidate[];
  decision: AllocationDecision;
  partialStock: boolean;
}

export interface AllocateInput {
  locationId?: string;
  courierAccountId?: string;
  mode?: string;
  reason?: string;
}

export type AllocationStatus = 'active' | 'released' | 'superseded';

export interface AllocationRecord {
  id: string;
  orderId: string;
  locationId: string;
  locationName: string;
  courierAccountId: string | null;
  courierName: string | null;
  mode: string | null;
  decidedBy: 'auto' | 'user';
  ruleId: string | null;
  ruleName: string | null;
  ruleVersion: number | null;
  strategy: string | null;
  isOverride: boolean;
  reason: string | null;
  recommended: { locationId: string | null; courierAccountId: string | null; mode: string | null };
  candidates: { locations: LocationCandidate[]; couriers: CourierCandidate[] };
  status: AllocationStatus;
  decidedAt: string;
  actor: string | null;
}

export interface SplitInput {
  groups: { lines: { orderLineId: string; qty: number }[] }[];
}

export interface SplitResult {
  parentId: string;
  children: { id: string; orderNo: string }[];
}

// ---- Rules (§8.7) ----

export interface ValueRange {
  min?: number;
  max?: number;
}

/** All optional, AND-ed (oms-domain `matchRule`). */
export interface RuleConditions {
  channels?: string[];
  paymentModes?: ('cod' | 'prepaid')[];
  orderValuePaise?: ValueRange;
  weightG?: ValueRange;
  destination?: {
    states?: string[];
    zones?: string[];
    pincodes?: string[];
    pincodePrefixes?: string[];
  };
  skuCodes?: string[];
  locationIds?: string[];
  priority?: boolean;
  b2b?: boolean;
}

/**
 * Spec §8.7 (one courier + mode, or a strategy) plus ClickPost's ordered preference list where
 * the first serviceable courier wins.
 */
export type RuleOutcome =
  | { kind: 'courier'; courierAccountId: string; mode: CourierMode }
  | { kind: 'priority_list'; courierAccountIds: string[]; mode?: CourierMode }
  | { kind: 'strategy'; strategy: Strategy; allow?: string[]; block?: string[] }
  /** ClickPost-style load balancing (addendum C2): percents total 100, by order-id hash. */
  | { kind: 'weighted_split'; splits: WeightedSplit[] };

export interface WeightedSplit {
  courierAccountId: string;
  mode: CourierMode;
  percent: number;
}

export interface AllocationRule {
  id: string;
  name: string;
  priority: number;
  conditions: RuleConditions;
  outcome: RuleOutcome;
  isActive: boolean;
  version: number;
  updatedAt?: string;
  updatedBy?: string | null;
  /** Orders this rule decided in the last 30 days, when the API sends it. */
  matched30d?: number;
}

export interface RuleInput {
  name: string;
  conditions: RuleConditions;
  outcome: RuleOutcome;
  isActive: boolean;
}

export interface SimulateRequest {
  from?: string;
  to?: string;
  /** Draft rule set; omitted = current rules. */
  rules?: RuleInput[];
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
  ruleName?: string | null;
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

// ---- Courier performance ----

export type PerformanceGroupBy = 'courier' | 'lane' | 'mode';

export interface CourierPerformanceRow {
  courierAccountId: string;
  courierName: string;
  lane?: string;
  mode?: string;
  shipments: number;
  delivered: number;
  rto: number;
  deliveredRate: number;
  rtoRate: number;
  avgTatDays: number | null;
  onTimeRate: number | null;
  /** Addendum A9 (§15 scorecard). */
  ndrRate?: number | null;
  ndrToDeliveredRate?: number | null;
  pickupAdherenceRate?: number | null;
  weightDisputeRate?: number | null;
  expectedFreightPerShipmentPaise?: number | null;
}

// ---- WMS stand-in ----

export interface StockStubRow {
  locationId: string;
  locationName?: string;
  skuId: string;
  skuCode: string;
  onHand: number;
  reserved: number;
  available: number;
}

/** Channel → location rule (addendum A5: by state and SKU group, plus default ship-from). */
export interface ChannelRule {
  channel: string;
  priority: number;
  states?: string[];
  skuCodes?: string[];
  isDefault?: boolean;
}

// ---- Settings (allocation section) ----

export interface BalancedWeights {
  cost: number;
  tat: number;
  delivered: number;
  rto: number;
}

export interface AllocationSettings {
  autoAllocateOnConfirm: boolean;
  courierChosenAt: 'allocation' | 'pack';
  onPartialStock: 'hold' | 'split';
  splitAllowed: boolean;
  balancedWeights: BalancedWeights;
  /** ClickPost C1: label/AWB failure re-allocates to the next courier. Default true. */
  fallbackOnLabelFailure: boolean;
}

export const DEFAULT_BALANCED_WEIGHTS: BalancedWeights = {
  cost: 0.4,
  tat: 0.3,
  delivered: 0.2,
  rto: 0.1,
};
