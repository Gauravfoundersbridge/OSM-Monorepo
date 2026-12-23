import { WMS_MIN_WEIGHT_TOLERANCE_G, WmsWeightStatus } from '@oms/shared-types';

/**
 * Pure P8 packing rules (task.md §7.7), kept apart from the services so they are unit tested
 * without a database: expected weight and tolerance, which picked units a scan packs, whole
 * bundles per package, and the stub courier AWB.
 */

const EPS = 1e-9;

export interface WeightWindow {
  expected: number;
  min: number;
  max: number;
}

/**
 * Expected = Σ(SKU weight × qty) + box tare; tolerance = max(pct × expected, 20 g). Returns
 * null when an item has no SKU weight: there is nothing to compare against (`unchecked`).
 */
export function expectedWeight(
  items: { qty: number; unitWeightG: number | null }[],
  tareG: number,
  tolerancePct: number,
): WeightWindow | null {
  if (items.some((i) => i.unitWeightG == null)) return null;
  const expected = Math.round(
    items.reduce((s, i) => s + i.qty * (i.unitWeightG ?? 0), 0) + (tareG || 0),
  );
  const tolerance = Math.max(
    Math.round((expected * tolerancePct) / 100),
    WMS_MIN_WEIGHT_TOLERANCE_G,
  );
  return { expected, min: Math.max(expected - tolerance, 0), max: expected + tolerance };
}

export function weightStatus(weightG: number | null, window: WeightWindow | null): WmsWeightStatus {
  if (weightG == null) return 'pending';
  if (!window) return 'unchecked';
  return weightG >= window.min && weightG <= window.max ? 'ok' : 'out_of_tolerance';
}

/** Statuses that let the label print (an out-of-tolerance weight needs an override first). */
export const PRINTABLE_WEIGHT: WmsWeightStatus[] = ['ok', 'overridden', 'unchecked'];

/** Picked units of an order still to pack, per order line, SKU, batch and source bin. */
export interface PackPoolRow {
  orderLineId: string;
  skuId: string;
  batchId: string | null;
  binId: string;
  bundleSkuId: string | null;
  /** Picked minus already in a (non-unpacked) package. */
  remaining: number;
}

export interface ScanPortion {
  row: PackPoolRow;
  qty: number;
}

export type ScanOutcome =
  | { ok: true; portions: ScanPortion[] }
  | { ok: false; code: 'WRONG_SKU' | 'WRONG_BATCH' | 'OVER_PACK'; detail: string };

/**
 * Which picked units a scan packs: the SKU must still be open on the order (WRONG_SKU), a
 * batch-tracked SKU's scanned batch must be one that was picked (WRONG_BATCH), and a scan
 * can't pack more than is left (OVER_PACK). Fills rows in pool order (order line, then bin).
 */
export function allocateScan(
  pool: PackPoolRow[],
  scan: {
    skuId: string;
    skuCode: string;
    qty: number;
    batchTracked: boolean;
    batchId?: string | null;
    orderLineId?: string | null;
  },
): ScanOutcome {
  const forSku = pool.filter(
    (r) => r.skuId === scan.skuId && (!scan.orderLineId || r.orderLineId === scan.orderLineId),
  );
  const open = forSku.filter((r) => r.remaining > EPS);
  if (forSku.length === 0)
    return { ok: false, code: 'WRONG_SKU', detail: `${scan.skuCode} is not on this order` };
  if (open.length === 0)
    return { ok: false, code: 'OVER_PACK', detail: `${scan.skuCode} is already fully packed` };
  let rows = open;
  if (scan.batchTracked) {
    if (!scan.batchId)
      return {
        ok: false,
        code: 'WRONG_BATCH',
        detail: `${scan.skuCode} is batch-tracked: scan the batch (GS1) or pick it from the list`,
      };
    rows = open.filter((r) => r.batchId === scan.batchId);
    if (rows.length === 0)
      return {
        ok: false,
        code: 'WRONG_BATCH',
        detail: `That batch of ${scan.skuCode} was not picked for this order`,
      };
  }
  const left = rows.reduce((s, r) => s + r.remaining, 0);
  if (scan.qty > left + EPS)
    return {
      ok: false,
      code: 'OVER_PACK',
      detail: `Only ${left} of ${scan.skuCode} left to pack${scan.batchTracked ? ' in that batch' : ''}`,
    };
  const portions: ScanPortion[] = [];
  let need = scan.qty;
  for (const row of rows) {
    if (need <= EPS) break;
    const take = Math.min(row.remaining, need);
    portions.push({ row, qty: take });
    need -= take;
  }
  return { ok: true, portions };
}

export interface BundleLine {
  orderLineId: string;
  bundleSkuId: string;
  bundleCode: string;
  components: { skuId: string; perUnit: number }[];
}

/**
 * A package holds whole bundles (§7.7 "bundles need every component scanned"): for each bundle
 * line in it, every component's qty is the same whole number of bundle units. Returns what is
 * missing, or [] when complete.
 */
export function incompleteBundles(
  items: { orderLineId: string; skuId: string; qty: number }[],
  bundles: BundleLine[],
): string[] {
  const problems: string[] = [];
  for (const b of bundles) {
    const units = b.components.map(
      (c) =>
        items
          .filter((i) => i.orderLineId === b.orderLineId && i.skuId === c.skuId)
          .reduce((s, i) => s + i.qty, 0) / c.perUnit,
    );
    if (units.every((u) => u <= EPS)) continue;
    const whole = Math.max(...units.map((u) => Math.ceil(u - EPS)));
    if (units.some((u) => Math.abs(u - whole) > EPS))
      problems.push(
        `${b.bundleCode}: scan every component (${whole} set${whole === 1 ? '' : 's'} started)`,
      );
  }
  return problems;
}

/** Stub AWB until OMS sends one: courier prefix (3 letters) + 9-digit number. */
export function stubAwb(courierAccountId: string | null, n: number): string {
  const prefix =
    (courierAccountId ?? 'AWB')
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'AWB';
  return `${prefix.padEnd(3, 'X')}${String(n).padStart(9, '0')}`;
}
