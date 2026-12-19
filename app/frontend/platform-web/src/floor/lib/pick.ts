import type { PickLine, PickListDetail } from './types';

/**
 * Pick-list state on the device (P7-FL-01). The handheld caches the pick list when it opens
 * it, then walks the path offline: every action is written to the outbox and applied to this
 * copy the same way the server will apply it (PickingService), so the next bin is right
 * without a round trip. Keep `nextStop` in step with the server's `wave-planner.nextStop`.
 */

const EPS = 1e-9;

export const pickCacheKey = (picklistId: string): string => `pick:${picklistId}`;

export const openQty = (l: Pick<PickLine, 'qtyToPick' | 'qtyPicked' | 'qtyShort'>): number =>
  Math.max(0, +(l.qtyToPick - l.qtyPicked - l.qtyShort).toFixed(3));

const isOpen = (l: PickLine): boolean => l.status === 'open' && openQty(l) > EPS;

export interface Stop {
  binId: string;
  binCode: string;
  zoneCode: string;
  lines: PickLine[];
  remaining: number;
}

/**
 * The next bin to visit (§7.7: one bin at a time): the first open line in path order, skipped
 * lines last (oldest skip first), with every open line in that bin.
 */
export function nextStop(lines: PickLine[]): Stop | null {
  const open = lines.filter(isOpen);
  if (!open.length) return null;
  const skipped = (l: PickLine) => (l.skippedAt ? Date.parse(l.skippedAt) : 0);
  const ordered = [...open].sort(
    (a, b) =>
      Number(!!a.skippedAt) - Number(!!b.skippedAt) ||
      skipped(a) - skipped(b) ||
      a.sequence - b.sequence,
  );
  const first = ordered[0];
  const here = ordered.filter((l) => l.binId === first.binId);
  return {
    binId: first.binId,
    binCode: first.binCode,
    zoneCode: first.zoneCode,
    lines: here,
    remaining: +here.reduce((s, l) => s + openQty(l), 0).toFixed(3),
  };
}

/** Tote slots a list takes: one per order on a cluster cart, otherwise one tote. */
export const slotCount = (d: PickListDetail): number => (d.kind === 'cluster' ? d.orderCount : 1);

export const unitsLeft = (d: PickListDetail): number =>
  +d.lines
    .filter(isOpen)
    .reduce((s, l) => s + openQty(l), 0)
    .toFixed(3);

const settle = (l: PickLine): PickLine => {
  const remaining = openQty(l);
  const status =
    l.status === 'open' && remaining <= EPS ? (l.qtyShort > EPS ? 'short' : 'picked') : l.status;
  return { ...l, remaining, status };
};

/**
 * Splits a picked quantity over the open lines (path order), like the server does for a
 * confirm without `lineId` (batch pick lists).
 */
export function portions(lines: PickLine[], qty: number): { lineId: string; qty: number }[] {
  const out: { lineId: string; qty: number }[] = [];
  let left = qty;
  for (const l of [...lines].filter(isOpen).sort((a, b) => a.sequence - b.sequence)) {
    if (left <= EPS) break;
    const take = Math.min(openQty(l), left);
    out.push({ lineId: l.id, qty: +take.toFixed(3) });
    left = +(left - take).toFixed(3);
  }
  return out;
}

export function applyPick(
  d: PickListDetail,
  picked: { lineId: string; qty: number }[],
): PickListDetail {
  const by = new Map(picked.map((p) => [p.lineId, p.qty]));
  return {
    ...d,
    status: d.status === 'completed' ? d.status : 'in_progress',
    lines: d.lines.map((l) =>
      by.has(l.id)
        ? settle({ ...l, qtyPicked: +(l.qtyPicked + by.get(l.id)!).toFixed(3), skippedAt: null })
        : l,
    ),
  };
}

export function applyShort(
  d: PickListDetail,
  lineId: string,
  qty: number,
  reasonCode: string,
): PickListDetail {
  return {
    ...d,
    status: d.status === 'completed' ? d.status : 'in_progress',
    lines: d.lines.map((l) =>
      l.id === lineId
        ? settle({ ...l, qtyShort: +(l.qtyShort + qty).toFixed(3), shortReason: reasonCode })
        : l,
    ),
  };
}

/** A whole, untouched line moved to the offered bin (the server keeps the line id). */
export function applyRelocate(
  d: PickListDetail,
  lineId: string,
  bin: { binId: string; binCode: string; zoneCode?: string },
): PickListDetail {
  return {
    ...d,
    lines: d.lines.map((l) =>
      l.id === lineId
        ? {
            ...l,
            binId: bin.binId,
            binCode: bin.binCode,
            zoneCode: bin.zoneCode ?? l.zoneCode,
            skippedAt: null,
          }
        : l,
    ),
  };
}

export function applySkip(d: PickListDetail, lineIds: string[], at: string): PickListDetail {
  const ids = new Set(lineIds);
  return { ...d, lines: d.lines.map((l) => (ids.has(l.id) ? { ...l, skippedAt: at } : l)) };
}

export function applyTotes(d: PickListDetail, toteCodes: string[]): PickListDetail {
  return {
    ...d,
    toteCodes,
    lines: d.lines.map((l) => ({
      ...l,
      toteCode:
        d.kind === 'cluster' ? (toteCodes[(l.toteSlot ?? 1) - 1] ?? null) : (toteCodes[0] ?? null),
    })),
  };
}
