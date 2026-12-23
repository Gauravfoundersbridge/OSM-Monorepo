import { allocate, Candidate } from '../inventory/allocation/fefo';

/**
 * Pure kitting rules (task.md §7.8, P9-BE-04): component requirements, FEFO consumption,
 * output expiry and cost roll-up for a build; cost split for a break. No I/O.
 */

export interface ComponentSpec {
  skuId: string;
  perKit: number;
  isExpiryTracked: boolean;
}

export interface PlannedLine {
  skuId: string;
  binId: string;
  batchId: string | null;
  qty: number;
}

/** Allocates every component FEFO (FIFO for non-expiry SKUs); reports what is short. */
export function planBuild(
  components: ComponentSpec[],
  kits: number,
  candidates: Map<string, Candidate[]>,
  today = new Date(),
): { lines: PlannedLine[]; short: { skuId: string; qty: number }[] } {
  const lines: PlannedLine[] = [];
  const short: { skuId: string; qty: number }[] = [];
  for (const c of components) {
    const need = c.perKit * kits;
    const result = allocate(candidates.get(c.skuId) ?? [], need, {
      fefo: c.isExpiryTracked,
      today,
    });
    for (const l of result.lines) lines.push({ skuId: c.skuId, ...l });
    if (result.shortQty > 1e-9) short.push({ skuId: c.skuId, qty: result.shortQty });
  }
  return { lines, short };
}

/** The kit's batch expires with its earliest-expiring component (null if none expire). */
export function earliestExpiry(expiries: (string | null)[]): string | null {
  const dated = expiries.filter((e): e is string => !!e).sort();
  return dated[0] ?? null;
}

/** Cost per kit = Σ component FIFO cost ÷ kits + labour per kit (whole paise). */
export function rollUpCost(
  consumed: { qty: number; unitCostPaise: number }[],
  kits: number,
  labourPerKitPaise: number,
): { unitCostPaise: number; totalCostPaise: number; componentCostPaise: number } {
  const componentCostPaise = Math.round(consumed.reduce((s, l) => s + l.qty * l.unitCostPaise, 0));
  const totalCostPaise = componentCostPaise + Math.round(labourPerKitPaise * kits);
  return {
    unitCostPaise: kits > 0 ? Math.round(totalCostPaise / kits) : 0,
    totalCostPaise,
    componentCostPaise,
  };
}

/**
 * Break: the bundle's cost goes back to its components in proportion to their standard cost
 * (labour is not recovered). Returns the unit cost per component SKU.
 */
export function splitBreakCost(
  bundleUnitCostPaise: number,
  components: { skuId: string; perKit: number; standardCostPaise: number }[],
): Map<string, number> {
  const base = components.reduce((s, c) => s + c.perKit * c.standardCostPaise, 0);
  const out = new Map<string, number>();
  for (const c of components) {
    const share =
      base > 0 ? (c.perKit * c.standardCostPaise) / base : 1 / Math.max(components.length, 1);
    out.set(c.skuId, Math.round((bundleUnitCostPaise * share) / c.perKit));
  }
  return out;
}

/** Most kits that the given available quantities can build. */
export function buildableKits(
  components: { skuId: string; perKit: number }[],
  available: Map<string, number>,
): number {
  if (components.length === 0) return 0;
  return Math.max(
    0,
    Math.min(...components.map((c) => Math.floor((available.get(c.skuId) ?? 0) / c.perKit))),
  );
}
