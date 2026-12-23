import { WMS_TRANSFER_ALERT_GRACE_DAYS, WmsTransferStatus } from '@oms/shared-types';

/**
 * Pure transfer rules (task.md §7.8, P9-BE-03): approval threshold, e-way bill need, the
 * in-transit alert, discrepancy and status after receipt. No I/O.
 */

/** E-way bills are needed for consignments above ₹50,000 (Books stub follows the GST rule). */
export const EWAY_BILL_THRESHOLD_PAISE = 5_000_000;

export function approvalNeeded(valuePaise: number, thresholdPaise: number): boolean {
  return valuePaise > thresholdPaise;
}

export function ewayBillNeeded(valuePaise: number): boolean {
  return valuePaise > EWAY_BILL_THRESHOLD_PAISE;
}

export function expectedArrival(dispatchedAt: Date, expectedDays: number): string {
  const d = new Date(dispatchedAt.getTime() + expectedDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** In transit beyond expected days + 3 raises an alert (§7.8). */
export function isOverdue(
  dispatchedAt: Date | null,
  expectedDays: number,
  now = new Date(),
): boolean {
  if (!dispatchedAt) return false;
  const limit =
    dispatchedAt.getTime() + (expectedDays + WMS_TRANSFER_ALERT_GRACE_DAYS) * 86_400_000;
  return now.getTime() > limit;
}

/** After a receipt: exactly what was dispatched closes the STN, anything else waits. */
export function statusAfterReceipt(dispatched: number, received: number): WmsTransferStatus {
  return Math.abs(dispatched - received) < 1e-9 ? 'closed' : 'received';
}

/**
 * Splits a received quantity for one SKU over its dispatched batches (same batch first,
 * then the others in dispatch order). Returns per-pick quantities and any excess.
 */
export function spreadReceipt(
  picks: { id: string; batchId: string | null; open: number }[],
  batchId: string | null,
  qty: number,
): { take: { id: string; qty: number }[]; excess: number } {
  const ordered = [
    ...picks.filter((p) => p.batchId === batchId),
    ...picks.filter((p) => p.batchId !== batchId),
  ];
  const take: { id: string; qty: number }[] = [];
  let left = qty;
  for (const p of ordered) {
    if (left <= 1e-9) break;
    const q = Math.min(p.open, left);
    if (q <= 1e-9) continue;
    take.push({ id: p.id, qty: Math.round(q * 1000) / 1000 });
    left -= q;
  }
  return { take, excess: Math.max(0, Math.round(left * 1000) / 1000) };
}

/** Stub numbers from Books until it issues real ones (P5 / P7 stub style). */
export function challanNo(n: number, fromCode: string): string {
  return `DC-${fromCode}-${n}`;
}
