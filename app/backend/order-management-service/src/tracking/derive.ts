import { ShipmentAction, ShipmentStatus, shipmentMachine } from '@oms/oms-domain';

/**
 * Pure tracking rules (Build Spec 1 §6.5): which machine actions reach a courier-reported status
 * (couriers skip scans, so we forward-fill), and the derived `is_delayed` / `is_stuck` flags.
 */

const TERMINAL = new Set<ShipmentStatus>(shipmentMachine.terminal);
/** Statuses where the parcel is with the courier and should keep producing scans. */
export const MOVING_STATUSES: readonly ShipmentStatus[] = [
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'ndr',
  'rto_initiated',
  'rto_in_transit',
];

export function isTerminal(status: ShipmentStatus): boolean {
  return TERMINAL.has(status);
}

/**
 * Shortest list of actions from `from` to `to` (breadth-first over the shipment machine), or
 * null when the machine has no route (e.g. a late "cancelled" scan after pickup).
 * Same status → [] (scan only updates the last event).
 */
export function pathTo(from: ShipmentStatus, to: ShipmentStatus): ShipmentAction[] | null {
  if (from === to) return [];
  const queue: { state: ShipmentStatus; path: ShipmentAction[] }[] = [{ state: from, path: [] }];
  const seen = new Set<ShipmentStatus>([from]);
  while (queue.length) {
    const { state, path } = queue.shift()!;
    if (path.length >= 5) continue;
    for (const t of shipmentMachine.transitions) {
      if (!t.from.includes(state) || seen.has(t.to)) continue;
      // never forward-fill through a cancellation or a terminal exception
      if (t.to !== to && (t.action === 'cancel' || isTerminal(t.to))) continue;
      const next = [...path, t.action];
      if (t.to === to) return next;
      seen.add(t.to);
      queue.push({ state: t.to, path: next });
    }
  }
  return null;
}

/** IST calendar date (YYYY-MM-DD) for a moment. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Delayed: not finished and today (IST) is past the expected delivery date. */
export function computeDelayed(
  status: ShipmentStatus,
  expectedDeliveryDate: string | null,
  now: Date,
): boolean {
  if (!expectedDeliveryDate || isTerminal(status)) return false;
  if (status.startsWith('rto')) return false;
  return istDate(now) > expectedDeliveryDate;
}

/** Stuck: moving and no scan for `stuckAfterHours` (§6.2 filter "no scan for N hours"). */
export function computeStuck(
  status: ShipmentStatus,
  lastEventAt: Date | null,
  stuckAfterHours: number,
  now: Date,
): boolean {
  if (!MOVING_STATUSES.includes(status) || !lastEventAt) return false;
  return now.getTime() - lastEventAt.getTime() > stuckAfterHours * 3_600_000;
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
