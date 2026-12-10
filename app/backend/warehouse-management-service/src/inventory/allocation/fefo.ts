/**
 * Allocation order (task.md §7.3, P3-BE-04).
 * FEFO (expiry-tracked SKUs): earliest expiry, then lowest pick sequence.
 * FIFO (others): earliest received date, then pick faces before bulk, then lowest pick sequence.
 * Expired / recalled / blocked batches, blocked or non-pickable bins, and batches inside the
 * minimum shelf life are never offered.
 */
export interface Candidate {
  binId: string;
  batchId: string | null;
  qty: number;
  expiresOn: string | null;
  receivedOn: string | null;
  batchStatus: string | null;
  pickSequence: number;
  zoneKind: string;
  binStatus: string;
  isPickable: boolean;
}

export interface AllocationOptions {
  fefo: boolean;
  minShelfLifeDays?: number | null;
  today?: Date;
}

const DAY = 86_400_000;

export function isAllocatable(c: Candidate, options: AllocationOptions): boolean {
  if (c.qty <= 0 || !c.isPickable || c.binStatus === 'blocked') return false;
  if (c.batchStatus && c.batchStatus !== 'active') return false;
  if (c.expiresOn) {
    const today = options.today ?? new Date();
    const daysLeft = Math.floor(
      (Date.parse(c.expiresOn) -
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) /
        DAY,
    );
    if (daysLeft < 0) return false;
    if (options.minShelfLifeDays && daysLeft < options.minShelfLifeDays) return false;
  }
  return true;
}

export function compareCandidates(a: Candidate, b: Candidate, fefo: boolean): number {
  const date = (v: string | null): number => (v ? Date.parse(v) : Number.MAX_SAFE_INTEGER);
  if (fefo) {
    const byExpiry = date(a.expiresOn) - date(b.expiresOn);
    if (byExpiry !== 0) return byExpiry;
    return a.pickSequence - b.pickSequence;
  }
  const byReceived = date(a.receivedOn) - date(b.receivedOn);
  if (byReceived !== 0) return byReceived;
  const face = (c: Candidate): number => (c.zoneKind === 'pick' ? 0 : 1);
  if (face(a) !== face(b)) return face(a) - face(b);
  return a.pickSequence - b.pickSequence;
}

/** Splits `qty` across candidates in allocation order. Returns what could be allocated. */
export function allocate(
  candidates: Candidate[],
  qty: number,
  options: AllocationOptions,
): { lines: { binId: string; batchId: string | null; qty: number }[]; shortQty: number } {
  const ordered = candidates
    .filter((c) => isAllocatable(c, options))
    .sort((a, b) => compareCandidates(a, b, options.fefo));
  const lines: { binId: string; batchId: string | null; qty: number }[] = [];
  let remaining = qty;
  for (const c of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(c.qty, remaining);
    lines.push({ binId: c.binId, batchId: c.batchId, qty: take });
    remaining -= take;
  }
  return { lines, shortQty: Math.max(0, remaining) };
}
