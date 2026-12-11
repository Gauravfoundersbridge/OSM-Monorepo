import type { ShipmentStatus } from '@oms/oms-domain';
import type { ShipmentTab } from './dto/shipment.dto';

/** Shipments list tabs (Build Spec 1 §6.2) → statuses. `all` has no filter. */
export const TAB_STATUSES: Record<Exclude<ShipmentTab, 'all'>, ShipmentStatus[]> = {
  label_pending: ['created'],
  pickup_pending: ['label_generated'],
  manifested: ['manifested'],
  in_transit: ['picked_up', 'in_transit'],
  out_for_delivery: ['out_for_delivery'],
  delivered: ['delivered'],
  ndr: ['ndr'],
  rto_in_transit: ['rto_initiated', 'rto_in_transit'],
  rto_delivered: ['rto_delivered'],
  lost_damaged: ['lost', 'damaged'],
  cancelled: ['cancelled'],
};

/** Per-status counts → per-tab counts (`all` = every shipment). */
export function tabCounts(byStatus: Record<string, number>): Record<ShipmentTab, number> {
  const out = { all: Object.values(byStatus).reduce((a, b) => a + b, 0) } as Record<
    ShipmentTab,
    number
  >;
  for (const [tab, statuses] of Object.entries(TAB_STATUSES))
    out[tab as ShipmentTab] = statuses.reduce((sum, s) => sum + (byStatus[s] ?? 0), 0);
  return out;
}

/** Statuses before the courier has the parcel (cancel, change courier, edit packages). */
export const PRE_PICKUP: ShipmentStatus[] = ['created', 'label_generated', 'manifested'];
/** Statuses where no more movement is expected. */
export const TERMINAL: ShipmentStatus[] = [
  'delivered',
  'rto_delivered',
  'lost',
  'damaged',
  'cancelled',
];
