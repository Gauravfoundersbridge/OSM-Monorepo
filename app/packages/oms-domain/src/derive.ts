import type { OrderStatus } from './order-machine';
import type { ShipmentStatus } from './shipment-machine';

/** Order line statuses (Build Spec 1 §4), derived from the line's quantities. */
export const LINE_STATUSES = [
  'open',
  'allocated',
  'packed',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];

export interface LineQuantities {
  qtyOrdered: number;
  qtyCancelled: number;
  qtyAllocated: number;
  qtyPacked: number;
  qtyShipped: number;
  qtyDelivered: number;
  qtyReturned: number;
}

/**
 * A line reaches a status only when its whole effective quantity (ordered − cancelled) has.
 * Returned units were delivered first, so they count toward delivered.
 */
export function deriveLineStatus(q: LineQuantities): LineStatus {
  const effective = q.qtyOrdered - q.qtyCancelled;
  if (effective <= 0) return 'cancelled';
  if (q.qtyReturned >= effective) return 'returned';
  if (q.qtyDelivered + q.qtyReturned >= effective) return 'delivered';
  if (q.qtyShipped >= effective) return 'shipped';
  if (q.qtyPacked >= effective) return 'packed';
  if (q.qtyAllocated >= effective) return 'allocated';
  return 'open';
}

/** Progress rank of the line statuses that move an order forward. */
const LINE_RANK: Record<Exclude<LineStatus, 'cancelled'>, number> = {
  open: 0,
  allocated: 1,
  packed: 2,
  shipped: 3,
  delivered: 4,
  returned: 5,
};

/** Statuses driven by explicit actions, never by line progress. */
const ACTION_DRIVEN: readonly OrderStatus[] = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
];

const FINAL: readonly OrderStatus[] = ['completed', 'cancelled', 'rto', 'returned'];

export interface OrderSnapshot {
  current: OrderStatus;
  lines: readonly LineStatus[];
  /** Statuses of the order's shipments, excluding cancelled ones is not required. */
  shipments?: readonly ShipmentStatus[];
}

/**
 * The order status computed from its lines and shipments (§4): once shipped, the order follows its
 * shipments; an order with two shipments is Delivered only when both are; a partial return keeps
 * the order Delivered. Before allocation the status is whatever the last action set.
 */
export function deriveOrderStatus({ current, lines, shipments = [] }: OrderSnapshot): OrderStatus {
  if (FINAL.includes(current)) return current;

  const active = lines.filter((l): l is Exclude<LineStatus, 'cancelled'> => l !== 'cancelled');
  if (lines.length > 0 && active.length === 0) return 'cancelled';

  const live = shipments.filter((s) => s !== 'cancelled');
  if (live.length > 0 && live.every((s) => s === 'rto_delivered')) return 'rto';

  if (active.length === 0) return current;
  const lowest = Math.min(...active.map((l) => LINE_RANK[l]));
  const allReturned = active.every((l) => l === 'returned');

  if (allReturned) return 'returned';
  if (lowest >= LINE_RANK.delivered) return 'delivered';
  if (lowest >= LINE_RANK.shipped) return 'shipped';
  if (lowest >= LINE_RANK.packed) return 'packed';
  if (lowest >= LINE_RANK.allocated) return 'allocated';

  // Some lines still open: the status the last action set stands (partial progress never
  // moves an order backwards).
  return current;
}

/** True when `status` is set only by an explicit action (confirm, hold, release). */
export const isActionDriven = (status: OrderStatus): boolean => ACTION_DRIVEN.includes(status);
