import {
  WmsAllocationMethod,
  WmsPickStrategyConditions,
  WmsPickStrategyOutcome,
  WmsPicklistKind,
  WmsWaveCriteria,
} from '@oms/shared-types';
import { allocate, Candidate, isAllocatable } from '../inventory/allocation/fefo';

/**
 * Pure outbound planning (task.md §7.3, §7.7; P7-BE-02/03): which ready orders join a wave,
 * FEFO / FIFO allocation of their lines to bins, grouping into single / batch / cluster pick
 * lists, pick-path order, next-bin and alternative-bin suggestions. No I/O: the services
 * load rows, call these and write the result.
 */

export const DEFAULT_CLUSTER_SIZE = 6;
export const DEFAULT_BATCH_MAX_ORDERS = 50;
const EPS = 1e-9;

// ---------------------------------------------------------------- order selection

export interface ReadyOrder {
  id: string;
  orderId: string;
  cutoffAt: Date | null;
  priority: number;
  shipBy: Date | null;
  allocatedAt: Date;
  courierAccountId: string | null;
  channelId: string | null;
  lineCount: number;
}

const time = (d: Date | null): number => (d ? d.getTime() : Number.MAX_SAFE_INTEGER);

/** Wave order: earliest cut-off, then priority, then ship-by, then first allocated. */
export function compareReady(a: ReadyOrder, b: ReadyOrder): number {
  return (
    time(a.cutoffAt) - time(b.cutoffAt) ||
    b.priority - a.priority ||
    time(a.shipBy) - time(b.shipBy) ||
    a.allocatedAt.getTime() - b.allocatedAt.getTime() ||
    a.orderId.localeCompare(b.orderId)
  );
}

export function matchesCriteria(o: ReadyOrder, c: WmsWaveCriteria, now: Date): boolean {
  if (c.cutoffWithinHours != null) {
    if (!o.cutoffAt) return false;
    if (o.cutoffAt.getTime() > now.getTime() + c.cutoffWithinHours * 3_600_000) return false;
  }
  if (c.courierAccountIds?.length && !c.courierAccountIds.includes(o.courierAccountId ?? ''))
    return false;
  if (c.channelIds?.length && !c.channelIds.includes(o.channelId ?? '')) return false;
  if (c.priorityOnly && o.priority <= 0) return false;
  if (c.lineMode === 'single' && o.lineCount !== 1) return false;
  if (c.lineMode === 'multi' && o.lineCount < 2) return false;
  return true;
}

/**
 * Orders for one wave: those matching the criteria, in wave order, up to the order and line
 * caps. Selection stops at the first order that would break a cap, so a later (less urgent)
 * order never jumps an earlier one.
 */
export function selectWaveOrders<T extends ReadyOrder>(
  orders: T[],
  c: WmsWaveCriteria,
  now: Date,
): { selected: T[]; matched: number; cappedOut: number } {
  const matching = orders.filter((o) => matchesCriteria(o, c, now)).sort(compareReady);
  const selected: T[] = [];
  let lines = 0;
  for (const o of matching) {
    if (c.maxOrders != null && selected.length >= c.maxOrders) break;
    if (c.maxLines != null && lines + o.lineCount > c.maxLines) break;
    selected.push(o);
    lines += o.lineCount;
  }
  return { selected, matched: matching.length, cappedOut: matching.length - selected.length };
}

// ---------------------------------------------------------------- allocation

export interface StrategyRule {
  priority: number;
  conditions: WmsPickStrategyConditions;
  outcome: WmsPickStrategyOutcome;
}

export interface SkuFacts {
  id: string;
  itemClass: string;
  category: string | null;
  isExpiryTracked: boolean;
  minShelfLifeDays: number | null;
}

/** First active pick strategy (by priority) that matches; else FEFO for expiry-tracked SKUs. */
export function allocationMethod(sku: SkuFacts, rules: StrategyRule[]): WmsAllocationMethod {
  const rule = [...rules]
    .sort((a, b) => a.priority - b.priority)
    .find(({ conditions: c }) => {
      if (c.skuId && c.skuId !== sku.id) return false;
      if (c.itemClass && c.itemClass !== sku.itemClass) return false;
      if (c.category && c.category !== sku.category) return false;
      if (c.expiryTracked != null && c.expiryTracked !== sku.isExpiryTracked) return false;
      return true;
    });
  return rule?.outcome.allocation ?? (sku.isExpiryTracked ? 'fefo' : 'fifo');
}

export interface PinnedPart {
  binId: string;
  batchId: string | null;
  qty: number;
  reservationId: string;
}

export interface LineToAllocate {
  orderLineId: string;
  skuId: string;
  qty: number;
  /** The open unpinned reservation to pin; null when the reservation is already pinned. */
  reservationId: string | null;
  /** Reservations already pinned to a bin and batch (strict FEFO warehouses). */
  pinned: PinnedPart[];
}

export interface OrderToAllocate {
  key: string;
  minShelfLifeDays: number | null;
  lines: LineToAllocate[];
}

export interface AllocatedPart {
  binId: string;
  batchId: string | null;
  qty: number;
  /** Set when the part comes from an already pinned reservation. */
  pinnedReservationId?: string;
}

export interface AllocatedLine {
  orderLineId: string;
  skuId: string;
  reservationId: string | null;
  parts: AllocatedPart[];
}

export interface AllocationResult {
  allocated: { key: string; lines: AllocatedLine[] }[];
  excluded: { key: string; reason: 'stock_short'; skuId: string; shortQty: number }[];
}

const positionKey = (c: { binId: string; batchId: string | null }): string =>
  `${c.binId}|${c.batchId ?? ''}`;

/**
 * Allocates whole orders in the given order (wave order). Each order sees the stock left by
 * the orders before it; an order with any line short is left out entirely (it stays on the
 * ready list) and consumes nothing.
 */
export function allocateWave(
  orders: OrderToAllocate[],
  candidatesBySku: Map<string, Candidate[]>,
  skus: Map<string, { method: WmsAllocationMethod; minShelfLifeDays: number | null }>,
  today: Date,
): AllocationResult {
  const used = new Map<string, number>(); // sku|bin|batch → qty already taken in this wave
  const result: AllocationResult = { allocated: [], excluded: [] };
  for (const order of orders) {
    const taken = new Map<string, number>();
    const lines: AllocatedLine[] = [];
    let short: AllocationResult['excluded'][number] | null = null;
    for (const line of order.lines) {
      const pinnedQty = line.pinned.reduce((s, p) => s + p.qty, 0);
      const parts: AllocatedPart[] = line.pinned.map((p) => ({
        binId: p.binId,
        batchId: p.batchId,
        qty: p.qty,
        pinnedReservationId: p.reservationId,
      }));
      const need = line.qty - pinnedQty;
      if (need > EPS) {
        const sku = skus.get(line.skuId);
        const minShelf = Math.max(sku?.minShelfLifeDays ?? 0, order.minShelfLifeDays ?? 0);
        const pool = (candidatesBySku.get(line.skuId) ?? []).map((c) => {
          const k = `${line.skuId}|${positionKey(c)}`;
          return { ...c, qty: c.qty - (used.get(k) ?? 0) - (taken.get(k) ?? 0) };
        });
        const plan = allocate(pool, need, {
          fefo: sku?.method === 'fefo',
          minShelfLifeDays: minShelf > 0 ? minShelf : null,
          today,
        });
        if (plan.shortQty > EPS) {
          short = {
            key: order.key,
            reason: 'stock_short',
            skuId: line.skuId,
            shortQty: plan.shortQty,
          };
          break;
        }
        for (const p of plan.lines) {
          const k = `${line.skuId}|${positionKey(p)}`;
          taken.set(k, (taken.get(k) ?? 0) + p.qty);
          parts.push({ binId: p.binId, batchId: p.batchId, qty: p.qty });
        }
      }
      lines.push({
        orderLineId: line.orderLineId,
        skuId: line.skuId,
        reservationId: line.reservationId,
        parts,
      });
    }
    if (short) {
      result.excluded.push(short);
      continue;
    }
    for (const [k, q] of taken) used.set(k, (used.get(k) ?? 0) + q);
    result.allocated.push({ key: order.key, lines });
  }
  return result;
}

// ---------------------------------------------------------------- pick lists

export interface BinFacts {
  code: string;
  pickSequence: number;
  zoneCode: string;
  zoneSequence: number;
}

export interface PlanLine {
  orderKey: string;
  orderLineId: string;
  skuId: string;
  binId: string;
  batchId: string | null;
  qty: number;
  reservationId: string | null;
  pinnedReservationId?: string;
}

export interface PlannedLine extends PlanLine {
  sequence: number;
  toteSlot: number | null;
}

export interface PlannedPicklist {
  kind: WmsPicklistKind;
  orderKeys: string[];
  lines: PlannedLine[];
  units: number;
  bins: number;
}

/** Pick path (§7.7): zone, then bin pick sequence; orders interleave within a bin. */
export function comparePath(
  bins: Map<string, BinFacts>,
  a: { binId: string; skuId: string; toteSlot?: number | null; orderKey?: string },
  b: { binId: string; skuId: string; toteSlot?: number | null; orderKey?: string },
): number {
  const x = bins.get(a.binId);
  const y = bins.get(b.binId);
  return (
    (x?.zoneSequence ?? 0) - (y?.zoneSequence ?? 0) ||
    (x?.zoneCode ?? '').localeCompare(y?.zoneCode ?? '') ||
    (x?.pickSequence ?? 0) - (y?.pickSequence ?? 0) ||
    (x?.code ?? a.binId).localeCompare(y?.code ?? b.binId) ||
    a.skuId.localeCompare(b.skuId) ||
    (a.toteSlot ?? 0) - (b.toteSlot ?? 0) ||
    (a.orderKey ?? '').localeCompare(b.orderKey ?? '')
  );
}

function buildList(
  kind: WmsPicklistKind,
  orderKeys: string[],
  linesByOrder: Map<string, PlanLine[]>,
  bins: Map<string, BinFacts>,
): PlannedPicklist {
  const slots = new Map(orderKeys.map((k, i) => [k, i + 1]));
  const lines = orderKeys
    .flatMap((k) => linesByOrder.get(k) ?? [])
    .map((l) => ({ ...l, toteSlot: kind === 'cluster' ? slots.get(l.orderKey)! : null }))
    .sort((a, b) => comparePath(bins, a, b))
    .map((l, i) => ({ ...l, sequence: i + 1 }));
  return {
    kind,
    orderKeys,
    lines,
    units: lines.reduce((s, l) => s + l.qty, 0),
    bins: new Set(lines.map((l) => l.binId)).size,
  };
}

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/**
 * Groups allocated orders into pick lists (§7.7):
 * - `single`: one order per list (one tote);
 * - `batch`: single-line orders of the same SKU together (sorted at packing); multi-line
 *   orders fall back to single lists;
 * - `cluster`: N orders per list, one tote slot each;
 * - `auto`: same-SKU single-line orders (2+) → batch; everything else → cluster; a lone
 *   leftover order → single.
 * Orders keep their wave order inside every list.
 */
export function planPicklists(
  orderKeys: string[],
  lines: PlanLine[],
  bins: Map<string, BinFacts>,
  options: Pick<WmsWaveCriteria, 'pickMode' | 'clusterSize' | 'batchMaxOrders'>,
): PlannedPicklist[] {
  const mode = options.pickMode ?? 'auto';
  const clusterSize = Math.max(1, options.clusterSize ?? DEFAULT_CLUSTER_SIZE);
  const batchMax = Math.max(1, options.batchMaxOrders ?? DEFAULT_BATCH_MAX_ORDERS);
  const byOrder = new Map<string, PlanLine[]>();
  for (const l of lines) byOrder.set(l.orderKey, [...(byOrder.get(l.orderKey) ?? []), l]);
  const keys = orderKeys.filter((k) => byOrder.has(k));
  const singleSku = (k: string): string | null => {
    const skus = new Set((byOrder.get(k) ?? []).map((l) => l.skuId));
    // "Single-line" = one SKU; it may be split over bins / batches by allocation.
    return skus.size === 1 ? [...skus][0] : null;
  };

  const lists: PlannedPicklist[] = [];
  if (mode === 'single') {
    for (const k of keys) lists.push(buildList('single', [k], byOrder, bins));
    return lists;
  }
  if (mode === 'cluster') {
    for (const group of chunk(keys, clusterSize))
      lists.push(buildList(group.length > 1 ? 'cluster' : 'single', group, byOrder, bins));
    return lists;
  }

  const bySku = new Map<string, string[]>();
  for (const k of keys) {
    const sku = singleSku(k);
    if (sku) bySku.set(sku, [...(bySku.get(sku) ?? []), k]);
  }
  const batched = new Set<string>();
  for (const group of bySku.values()) {
    if (group.length < 2) continue;
    for (const part of chunk(group, batchMax)) {
      if (part.length < 2 && mode === 'auto') continue;
      lists.push(buildList(part.length > 1 ? 'batch' : 'single', part, byOrder, bins));
      part.forEach((k) => batched.add(k));
    }
  }
  const rest = keys.filter((k) => !batched.has(k));
  if (mode === 'batch') {
    for (const k of rest) lists.push(buildList('single', [k], byOrder, bins));
    return lists;
  }
  for (const group of chunk(rest, clusterSize))
    lists.push(buildList(group.length > 1 ? 'cluster' : 'single', group, byOrder, bins));
  return lists;
}

/** Wave kind from the lists it produced. */
export function waveKind(
  lists: { kind: WmsPicklistKind }[],
): 'single' | 'batch' | 'cluster' | 'mixed' {
  const kinds = new Set(lists.map((l) => l.kind));
  if (kinds.size === 1) return [...kinds][0];
  return kinds.size === 0 ? 'single' : 'mixed';
}

// ---------------------------------------------------------------- picking

export interface PickLineState {
  id: string;
  sequence: number;
  binId: string;
  qtyToPick: number;
  qtyPicked: number;
  qtyShort: number;
  status: string;
  skippedAt: Date | null;
}

export const openQty = (l: Pick<PickLineState, 'qtyToPick' | 'qtyPicked' | 'qtyShort'>): number =>
  Math.max(0, l.qtyToPick - l.qtyPicked - l.qtyShort);

/**
 * Next stop on a pick list (§7.7 "never shows two bins at once"): the first open line in path
 * order, skipped lines last (oldest skip first), and every open line in that bin.
 */
export function nextStop<T extends PickLineState>(
  lines: T[],
): { binId: string; lines: T[] } | null {
  const open = lines.filter((l) => l.status === 'open' && openQty(l) > EPS);
  if (open.length === 0) return null;
  const ordered = [...open].sort(
    (a, b) =>
      Number(!!a.skippedAt) - Number(!!b.skippedAt) ||
      (a.skippedAt?.getTime() ?? 0) - (b.skippedAt?.getTime() ?? 0) ||
      a.sequence - b.sequence,
  );
  const binId = ordered[0].binId;
  return { binId, lines: ordered.filter((l) => l.binId === binId) };
}

export interface AlternativeCandidate extends Candidate {
  binCode: string;
  zoneId: string;
}

/**
 * Short-pick offer (§7.7): the same SKU and batch in the nearest other pickable bin. Bins that
 * cover the whole quantity come first, then the same zone, then the smallest walk distance
 * (pick-sequence difference).
 */
export function suggestAlternativeBin(
  from: { binId: string; zoneId: string; pickSequence: number; batchId: string | null },
  candidates: AlternativeCandidate[],
  qty: number,
  options: { fefo: boolean; minShelfLifeDays?: number | null; today?: Date },
): AlternativeCandidate | null {
  const usable = candidates.filter(
    (c) =>
      c.binId !== from.binId &&
      (c.batchId ?? null) === (from.batchId ?? null) &&
      isAllocatable(c, { ...options }),
  );
  if (usable.length === 0) return null;
  return usable.sort(
    (a, b) =>
      Number(b.qty + EPS >= qty) - Number(a.qty + EPS >= qty) ||
      Number(b.zoneId === from.zoneId) - Number(a.zoneId === from.zoneId) ||
      Math.abs(a.pickSequence - from.pickSequence) - Math.abs(b.pickSequence - from.pickSequence) ||
      a.binCode.localeCompare(b.binCode),
  )[0];
}
