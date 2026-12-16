/**
 * Min/max replenishment planner (task.md §7.5, P4-BE-04). Pure: given a pick face's current
 * quantity, its rule and the bulk stock that could feed it, returns the moves to create.
 */
export interface ReplenishmentSource {
  binId: string;
  batchId: string | null;
  qty: number;
  expiresOn: string | null;
  receivedOn: string | null;
  pickSequence: number;
}

export interface ReplenishmentPlan {
  /** Units the pick face needs to reach max; 0 when it is at or above min. */
  need: number;
  lines: { binId: string; batchId: string | null; qty: number }[];
  /** Units that could not be found in bulk. */
  shortQty: number;
}

export function planReplenishment(input: {
  current: number;
  minQty: number;
  maxQty: number;
  sources: ReplenishmentSource[];
  /** FEFO for expiry-tracked SKUs, otherwise FIFO (task.md §7.3). */
  fefo: boolean;
  /** The pick face takes one batch only (mixed_batch_allowed = false). */
  singleBatch: boolean;
  /** Batch already in the pick face, when it takes one batch only. */
  currentBatchId: string | null;
}): ReplenishmentPlan {
  if (input.current >= input.minQty) return { need: 0, lines: [], shortQty: 0 };
  const need = input.maxQty - input.current;
  const key = (d: string | null): string => d ?? '9999-12-31';
  const sorted = input.sources
    .filter((s) => s.qty > 0)
    .sort(
      (a, b) =>
        (input.fefo ? key(a.expiresOn).localeCompare(key(b.expiresOn)) : 0) ||
        key(a.receivedOn).localeCompare(key(b.receivedOn)) ||
        a.pickSequence - b.pickSequence,
    );
  let batch = input.singleBatch ? input.currentBatchId : undefined;
  let remaining = need;
  const lines: ReplenishmentPlan['lines'] = [];
  for (const source of sorted) {
    if (remaining <= 0) break;
    if (batch !== undefined && batch !== null && source.batchId !== batch) continue;
    const take = Math.min(source.qty, remaining);
    lines.push({ binId: source.binId, batchId: source.batchId, qty: take });
    remaining -= take;
    if (input.singleBatch && batch == null) batch = source.batchId;
  }
  return { need, lines, shortQty: Math.max(remaining, 0) };
}
