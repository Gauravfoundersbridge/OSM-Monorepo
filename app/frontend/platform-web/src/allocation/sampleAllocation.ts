/**
 * Made-up allocation data for the Phase 5 screens, used only when sample data is on
 * (`sampleDataEnabled`) and the order service fails or has nothing yet. Every screen using it
 * shows the "Sample data" banner. The real engine is `@oms/oms-domain` allocation.
 */
import { SAMPLE_LOCATIONS, SAMPLE_SKUS } from '../orders/sampleOrders';
import { OrderDetail } from '../orders/types';
import { sampleDataEnabled } from '../oms/sample';
import {
  AllocateInput,
  AllocationOptions,
  AllocationRecord,
  AllocationRule,
  ChannelRule,
  CourierCandidate,
  CourierPerformanceRow,
  DistanceClass,
  PerformanceGroupBy,
  LocationCandidate,
  RuleInput,
  SimulationResult,
  StockStubRow,
} from './types';

export { sampleDataEnabled };

/** Runs `load`; falls back to `sample()` when it fails and sample data is on. */
export async function orSample<T>(
  load: () => Promise<T>,
  sample: () => T,
  isEmpty: (value: T) => boolean = () => false,
): Promise<{ value: T; sample: boolean }> {
  try {
    const value = await load();
    if (isEmpty(value) && sampleDataEnabled()) return { value: sample(), sample: true };
    return { value, sample: false };
  } catch (error) {
    if (sampleDataEnabled()) return { value: sample(), sample: true };
    throw error;
  }
}

export const isEmptyList = (value: unknown[]): boolean => value.length === 0;

const SAMPLE_COURIERS: {
  id: string;
  name: string;
  mode: 'surface' | 'air';
  base: number;
  tat: number;
  delivered: number;
  rto: number;
  n: number;
}[] = [
  {
    id: 'sample-ca-1',
    name: 'Delhivery B2C',
    mode: 'surface',
    base: 6200,
    tat: 4,
    delivered: 0.93,
    rto: 0.06,
    n: 412,
  },
  {
    id: 'sample-ca-2',
    name: 'Bluedart Air',
    mode: 'air',
    base: 11800,
    tat: 2,
    delivered: 0.96,
    rto: 0.03,
    n: 128,
  },
  {
    id: 'sample-ca-3',
    name: 'Xpressbees Surface',
    mode: 'surface',
    base: 5600,
    tat: 5,
    delivered: 0.88,
    rto: 0.1,
    n: 220,
  },
  {
    id: 'sample-ca-4',
    name: 'Shiprocket',
    mode: 'surface',
    base: 6900,
    tat: 4,
    delivered: 0.9,
    rto: 0.08,
    n: 12,
  },
];

export const sampleCourierName = (id: string | null | undefined): string =>
  SAMPLE_COURIERS.find((c) => c.id === id)?.name ?? (id ? id.slice(0, 8) : '—');

/** Stock per sample location per SKU; Bengaluru is short on some SKUs to show split / hold. */
function stockFor(locationIndex: number, skuIndex: number): number {
  if (locationIndex === 2 && skuIndex % 2 === 0) return 0;
  return 8 + ((locationIndex * 7 + skuIndex * 5) % 40);
}

function distance(order: OrderDetail, pincode: string, state: string): DistanceClass {
  if (order.shippingAddress.pincode.slice(0, 3) === pincode.slice(0, 3)) return 'same_prefix';
  if (order.shippingAddress.state === state) return 'same_state';
  return 'other';
}

const minutesUntil = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  const at = new Date();
  at.setHours(h, m, 0, 0);
  return Math.round((at.getTime() - Date.now()) / 60000);
};

const cutoffIso = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number);
  const at = new Date();
  at.setHours(h, m, 0, 0);
  return at.toISOString();
};

/** Same order of ranking as oms-domain `rankLocations` (full stock, distance, depth). */
export function sampleAllocationOptions(order: OrderDetail): AllocationOptions {
  const lines = order.lines ?? [];
  const cutoffs = ['16:00', '14:30', '17:00'];
  const locations: LocationCandidate[] = SAMPLE_LOCATIONS.map((loc, li) => {
    const lineStock = lines.map((line) => {
      const skuIndex = Math.max(
        0,
        SAMPLE_SKUS.findIndex((s) => s.sku === line.sku),
      );
      return {
        orderLineId: line.id,
        skuCode: line.sku,
        qty: line.qtyOrdered - line.qtyCancelled,
        available: stockFor(li, skuIndex),
      };
    });
    const left = minutesUntil(cutoffs[li]);
    return {
      locationId: loc.id,
      code: loc.code ?? '',
      name: loc.name,
      city: loc.city ?? '',
      state: loc.state ?? '',
      pincode: loc.pincode ?? '',
      lines: lineStock,
      fullStock: lineStock.every((l) => l.available >= l.qty),
      distanceClass: distance(order, loc.pincode ?? '', loc.state ?? ''),
      channelAllowed: !(li === 1 && order.channel === 'amazon'),
      cutoffAt: cutoffIso(cutoffs[li]),
      cutoffMinutesLeft: left > 0 ? left : null,
      rank: 0,
      recommended: false,
    };
  });
  const distRank: Record<DistanceClass, number> = { same_prefix: 0, same_state: 1, other: 2 };
  const ranked = [...locations].sort(
    (a, b) =>
      Number(b.fullStock) - Number(a.fullStock) ||
      Number(b.channelAllowed) - Number(a.channelAllowed) ||
      distRank[a.distanceClass] - distRank[b.distanceClass],
  );
  ranked.forEach((l, i) => {
    l.rank = i + 1;
    l.recommended = i === 0 && l.fullStock && l.channelAllowed;
  });
  const weight = Math.max(
    500,
    lines.reduce((a, l) => a + 400 * (l.qtyOrdered - l.qtyCancelled), 0),
  );
  const slabs = Math.ceil(weight / 500);
  const cod = order.paymentMode === 'cod';
  const couriers: CourierCandidate[] = SAMPLE_COURIERS.map((c, ci) => {
    const serviceable = !(ci === 2 && order.shippingAddress.pincode.startsWith('78'));
    const usedPrior = c.n < 30;
    const blend = (own: number, prior: number) => (c.n * own + 30 * prior) / (c.n + 30);
    return {
      courierAccountId: c.id,
      courierName: c.name,
      mode: c.mode,
      serviceable,
      reason: serviceable ? undefined : 'Pincode not serviceable',
      codSupported: ci !== 1,
      costPaise: serviceable ? c.base * slabs + (cod ? 3500 : 0) : null,
      tatDays: serviceable ? c.tat : null,
      lane: {
        shipments: c.n,
        deliveredRate: usedPrior ? blend(c.delivered, 0.9) : c.delivered,
        rtoRate: usedPrior ? blend(c.rto, 0.08) : c.rto,
        usedPrior,
      },
      withinLimits: !(cod && ci === 1),
      score: null,
      rank: null,
      recommended: false,
    };
  });
  const eligible = couriers.filter(
    (c) => c.serviceable && c.withinLimits && (!cod || c.codSupported),
  );
  const norm = (values: number[], v: number) => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    return max === min ? 0 : (v - min) / (max - min);
  };
  const costs = eligible.map((c) => c.costPaise ?? 0);
  const tats = eligible.map((c) => c.tatDays ?? 0);
  for (const c of eligible) {
    c.score =
      Math.round(
        (0.4 * norm(costs, c.costPaise ?? 0) +
          0.3 * norm(tats, c.tatDays ?? 0) +
          0.2 * (1 - c.lane.deliveredRate) +
          0.1 * c.lane.rtoRate) *
          1000,
      ) / 1000;
  }
  eligible.sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  eligible.forEach((c, i) => {
    c.rank = i + 1;
    c.recommended = i === 0;
  });
  const bestLoc = ranked.find((l) => l.recommended) ?? null;
  const best = eligible[0] ?? null;
  const reasons = [
    bestLoc
      ? `${bestLoc.name}: full stock, ${bestLoc.distanceClass.replace('_', ' ')}`
      : 'No location has every line in stock',
    best
      ? `Balanced score ${best.score?.toFixed(3)}: ${best.courierName} ${best.mode}, ₹${((best.costPaise ?? 0) / 100).toFixed(0)}, ${best.tatDays} d`
      : 'No serviceable courier',
  ];
  return {
    orderId: order.id,
    status: order.status,
    courierChosenAt: 'allocation',
    chargeableWeightG: weight,
    paymentMode: cod ? 'cod' : 'prepaid',
    destinationPincode: order.shippingAddress.pincode,
    locations: ranked,
    couriers: [...couriers].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)),
    decision: {
      locationId: bestLoc?.locationId ?? null,
      courierAccountId: best?.courierAccountId ?? null,
      mode: best?.mode ?? null,
      ruleId: null,
      ruleName: null,
      ruleVersion: null,
      strategy: 'balanced',
      reasons,
    },
    partialStock: !locations.some((l) => l.fullStock),
  };
}

const allocationLog = new Map<string, AllocationRecord[]>();

export function sampleAllocations(orderId: string): AllocationRecord[] {
  return [...(allocationLog.get(orderId) ?? [])];
}

export function sampleRecordAllocation(
  options: AllocationOptions,
  input: AllocateInput,
  decidedBy: 'auto' | 'user' = 'user',
): AllocationRecord {
  const locationId = input.locationId ?? options.decision.locationId ?? '';
  const courierAccountId = input.courierAccountId ?? options.decision.courierAccountId;
  const mode = input.mode ?? options.decision.mode;
  const isOverride =
    locationId !== options.decision.locationId ||
    courierAccountId !== options.decision.courierAccountId ||
    mode !== options.decision.mode;
  if (isOverride && !input.reason?.trim())
    throw new Error('A reason is needed when you change the recommendation.');
  const previous = allocationLog.get(options.orderId) ?? [];
  for (const p of previous) if (p.status === 'active') p.status = 'superseded';
  const record: AllocationRecord = {
    id: `sample-al-${Date.now()}-${previous.length}`,
    orderId: options.orderId,
    locationId,
    locationName: SAMPLE_LOCATIONS.find((l) => l.id === locationId)?.name ?? locationId,
    courierAccountId: courierAccountId ?? null,
    courierName: courierAccountId ? sampleCourierName(courierAccountId) : null,
    mode: mode ?? null,
    decidedBy,
    ruleId: options.decision.ruleId,
    ruleName: options.decision.ruleName,
    ruleVersion: options.decision.ruleVersion,
    strategy: options.decision.strategy,
    isOverride,
    reason: input.reason ?? null,
    recommended: {
      locationId: options.decision.locationId,
      courierAccountId: options.decision.courierAccountId,
      mode: options.decision.mode,
    },
    candidates: { locations: options.locations, couriers: options.couriers },
    status: 'active',
    decidedAt: new Date().toISOString(),
    actor: 'You',
  };
  allocationLog.set(options.orderId, [record, ...previous]);
  return record;
}

export function sampleReleaseAllocation(orderId: string): void {
  for (const p of allocationLog.get(orderId) ?? [])
    if (p.status === 'active') p.status = 'released';
}

// ---- Rules ----

let rules: AllocationRule[] = [];
const initialRules = (): AllocationRule[] => [
  {
    id: 'sample-rule-1',
    name: 'COD above ₹3,000 → preference list',
    priority: 1,
    conditions: { paymentModes: ['cod'], orderValuePaise: { min: 300000 } },
    outcome: {
      kind: 'priority_list',
      courierAccountIds: ['sample-ca-1', 'sample-ca-4', 'sample-ca-3'],
    },
    isActive: true,
    version: 3,
    updatedAt: new Date(Date.now() - 86400_000 * 4).toISOString(),
    updatedBy: 'Riya (Ops)',
    matched30d: 214,
  },
  {
    id: 'sample-rule-2',
    name: 'North-East by air, fastest',
    priority: 2,
    conditions: { destination: { states: ['Assam', 'Meghalaya', 'Manipur', 'Tripura'] } },
    outcome: { kind: 'strategy', strategy: 'fastest', allow: ['sample-ca-2', 'sample-ca-1'] },
    isActive: true,
    version: 1,
    updatedAt: new Date(Date.now() - 86400_000 * 12).toISOString(),
    updatedBy: 'Riya (Ops)',
    matched30d: 37,
  },
  {
    id: 'sample-rule-3',
    name: 'B2B → Delhivery surface',
    priority: 3,
    conditions: { b2b: true },
    outcome: { kind: 'courier', courierAccountId: 'sample-ca-1', mode: 'surface' },
    isActive: true,
    version: 2,
    updatedAt: new Date(Date.now() - 86400_000 * 20).toISOString(),
    updatedBy: 'Sameer (Support)',
    matched30d: 18,
  },
];

const ruleStore = () => (rules.length ? rules : (rules = initialRules()));

export function resetSampleAllocation(): void {
  rules = [];
  allocationLog.clear();
  stock = null;
  channelRules.clear();
}

export const sampleRules = (): AllocationRule[] =>
  ruleStore()
    .filter((r) => r.isActive)
    .sort((a, b) => a.priority - b.priority)
    .map((r) => ({ ...r }));

export function sampleSaveRule(id: string | null, input: RuleInput): AllocationRule {
  const list = ruleStore();
  const now = new Date().toISOString();
  if (id) {
    const rule = list.find((r) => r.id === id);
    if (!rule) throw new Error('Rule not found');
    Object.assign(rule, input, { version: rule.version + 1, updatedAt: now, updatedBy: 'You' });
    return { ...rule };
  }
  const rule: AllocationRule = {
    ...input,
    id: `sample-rule-${Date.now()}`,
    priority: Math.max(0, ...list.map((r) => r.priority)) + 1,
    version: 1,
    updatedAt: now,
    updatedBy: 'You',
    matched30d: 0,
  };
  list.push(rule);
  return { ...rule };
}

export function sampleDeleteRule(id: string): void {
  const rule = ruleStore().find((r) => r.id === id);
  if (rule) rule.isActive = false;
}

export function sampleReorderRules(ids: string[]): void {
  ids.forEach((id, i) => {
    const rule = ruleStore().find((r) => r.id === id);
    if (rule) rule.priority = i + 1;
  });
}

export function sampleSimulation(draft?: RuleInput[]): SimulationResult {
  const set = draft ?? sampleRules();
  const orders = 180;
  const changed = 22 + set.length * 9;
  const current = 1_642_000;
  const simulated = current - set.length * 21_500 + 8_000;
  const rows = Array.from({ length: Math.min(changed, 40) }, (_, i) => {
    const from = SAMPLE_COURIERS[i % 4];
    const to = SAMPLE_COURIERS[(i + 1) % 4];
    const c = from.base + (i % 3) * 500;
    return {
      orderId: `sample-${i + 1}`,
      orderNo: `SO-${10400 + i}`,
      currentCourierAccountId: from.id,
      currentCourierName: from.name,
      currentCostPaise: c,
      simulatedCourierAccountId: to.id,
      simulatedCourierName: to.name,
      simulatedCostPaise: to.base + (i % 3) * 500,
      ruleName: set[i % Math.max(1, set.length)]?.name ?? null,
      changed: true,
    };
  });
  return {
    summary: {
      orders,
      changed,
      currentCostPaise: current,
      simulatedCostPaise: simulated,
      deltaPaise: simulated - current,
      byCourier: SAMPLE_COURIERS.map((c, i) => ({
        courierAccountId: c.id,
        name: c.name,
        current: [70, 30, 52, 28][i],
        simulated: [82, 34, 40, 24][i],
      })),
    },
    rows,
  };
}

// ---- Courier performance ----

export function samplePerformance(groupBy: PerformanceGroupBy): CourierPerformanceRow[] {
  const lanes = ['Bhiwandi → 110', 'Bhiwandi → 560', 'Gurugram → 400', 'Bengaluru → 781'];
  const base = SAMPLE_COURIERS.map((c) => {
    const delivered = Math.round(c.n * c.delivered);
    const rto = Math.round(c.n * c.rto);
    return {
      courierAccountId: c.id,
      courierName: c.name,
      shipments: c.n,
      delivered,
      rto,
      deliveredRate: delivered / c.n,
      rtoRate: rto / c.n,
      avgTatDays: c.tat - 0.4,
      onTimeRate: c.delivered - 0.05,
      ndrRate: 0.04 + c.rto / 2,
      ndrToDeliveredRate: 0.55 + c.delivered / 4,
      pickupAdherenceRate: 0.97 - c.rto / 2,
      weightDisputeRate: 0.01 + c.rto / 5,
      expectedFreightPerShipmentPaise: c.base + 1200,
    };
  });
  if (groupBy === 'courier') return base;
  if (groupBy === 'mode') return base.map((row, i) => ({ ...row, mode: SAMPLE_COURIERS[i].mode }));
  return base.flatMap((row, i) =>
    lanes.map((lane, j) => {
      const shipments = Math.max(4, Math.round(row.shipments / (3 + ((i + j) % 3))));
      const delivered = Math.round(shipments * (row.deliveredRate - j * 0.01));
      const rto = Math.max(0, Math.round(shipments * (row.rtoRate + j * 0.005)));
      return {
        ...row,
        lane,
        shipments,
        delivered,
        rto,
        deliveredRate: delivered / shipments,
        rtoRate: rto / shipments,
        avgTatDays: (row.avgTatDays ?? 3) + j * 0.3,
      };
    }),
  );
}

// ---- WMS stand-in ----

let stock: StockStubRow[] | null = null;
export function sampleStockStub(): StockStubRow[] {
  stock ??= SAMPLE_LOCATIONS.flatMap((loc, li) =>
    SAMPLE_SKUS.map((sku, si) => {
      const onHand = stockFor(li, si);
      const reserved = onHand ? (li + si) % 3 : 0;
      return {
        locationId: loc.id,
        locationName: loc.name,
        skuId: sku.id,
        skuCode: sku.sku,
        onHand,
        reserved,
        available: onHand - reserved,
      };
    }),
  );
  return stock.map((r) => ({ ...r }));
}

export function sampleSaveStockStub(
  changes: { locationId: string; skuId: string; onHand: number }[],
): StockStubRow[] {
  const rows = sampleStockStub();
  for (const c of changes) {
    const row = rows.find((r) => r.locationId === c.locationId && r.skuId === c.skuId);
    if (row) {
      row.onHand = c.onHand;
      row.available = c.onHand - row.reserved;
    }
  }
  stock = rows;
  return sampleStockStub();
}

const channelRules = new Map<string, ChannelRule[]>();
export const sampleChannelRules = (locationId: string): ChannelRule[] =>
  channelRules.get(locationId) ??
  (locationId === 'sample-loc-1'
    ? [
        { channel: 'amazon', priority: 1 },
        { channel: 'shopify', priority: 2 },
      ]
    : []);
export function sampleSaveChannelRules(locationId: string, rows: ChannelRule[]): ChannelRule[] {
  channelRules.set(locationId, rows);
  return rows;
}

export const SAMPLE_COURIER_OPTIONS = SAMPLE_COURIERS.map((c) => ({
  id: c.id,
  label: c.name,
  modes: c.id === 'sample-ca-2' ? ['air', 'surface'] : [c.mode],
}));
