import { defineMachine } from './machine';

/** Shipment statuses (Build Spec 1 §4). */
export const SHIPMENT_STATUSES = [
  'created',
  'label_generated',
  'manifested',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'ndr',
  'rto_initiated',
  'rto_in_transit',
  'rto_delivered',
  'lost',
  'damaged',
  'cancelled',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export type ShipmentAction =
  | 'generate_label'
  | 'manifest'
  | 'pick_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'deliver'
  | 'ndr'
  | 'reattempt'
  | 'initiate_rto'
  | 'rto_in_transit'
  | 'rto_deliver'
  | 'mark_lost'
  | 'mark_damaged'
  | 'cancel';

const MOVING: readonly ShipmentStatus[] = ['picked_up', 'in_transit', 'out_for_delivery', 'ndr'];

export const shipmentMachine = defineMachine<ShipmentStatus, ShipmentAction, unknown>({
  name: 'shipment',
  states: SHIPMENT_STATUSES,
  terminal: ['delivered', 'rto_delivered', 'lost', 'damaged', 'cancelled'],
  transitions: [
    {
      action: 'generate_label',
      label: 'Generate label',
      from: ['created', 'label_generated'],
      to: 'label_generated',
    },
    { action: 'manifest', label: 'Add to manifest', from: ['label_generated'], to: 'manifested' },
    {
      action: 'pick_up',
      label: 'Picked up',
      from: ['created', 'label_generated', 'manifested'],
      to: 'picked_up',
    },
    {
      action: 'in_transit',
      label: 'In transit',
      from: ['picked_up', 'in_transit'],
      to: 'in_transit',
    },
    {
      action: 'out_for_delivery',
      label: 'Out for delivery',
      from: ['picked_up', 'in_transit', 'ndr'],
      to: 'out_for_delivery',
    },
    { action: 'deliver', label: 'Delivered', from: MOVING, to: 'delivered' },
    {
      action: 'ndr',
      label: 'Failed delivery',
      from: ['out_for_delivery', 'in_transit'],
      to: 'ndr',
    },
    { action: 'reattempt', label: 'Re-attempt', from: ['ndr'], to: 'in_transit' },
    { action: 'initiate_rto', label: 'Convert to RTO', from: MOVING, to: 'rto_initiated' },
    {
      action: 'rto_in_transit',
      label: 'RTO in transit',
      from: ['rto_initiated', 'rto_in_transit'],
      to: 'rto_in_transit',
    },
    {
      action: 'rto_deliver',
      label: 'RTO delivered',
      from: ['rto_initiated', 'rto_in_transit'],
      to: 'rto_delivered',
    },
    {
      action: 'mark_lost',
      label: 'Mark lost',
      from: [...MOVING, 'rto_initiated', 'rto_in_transit'],
      to: 'lost',
    },
    {
      action: 'mark_damaged',
      label: 'Mark damaged',
      from: [...MOVING, 'rto_initiated', 'rto_in_transit'],
      to: 'damaged',
    },
    {
      action: 'cancel',
      label: 'Cancel shipment',
      from: ['created', 'label_generated', 'manifested'],
      to: 'cancelled',
      requiresReason: true,
    },
  ],
});

/**
 * ClickPost unified status codes for each shipment status, so aggregator and webhook payloads
 * map one to one (P4-04). Several ClickPost codes can land on one status; the first is canonical.
 */
export const CLICKPOST_STATUS_CODES: Record<ShipmentStatus, readonly number[]> = {
  created: [1, 28],
  label_generated: [1],
  manifested: [2, 25],
  picked_up: [4],
  in_transit: [5, 18, 20, 1004, 1005, 1006],
  out_for_delivery: [6],
  delivered: [8],
  ndr: [9],
  rto_initiated: [11, 12],
  rto_in_transit: [21, 13, 27],
  rto_delivered: [14],
  lost: [16],
  damaged: [17],
  cancelled: [10],
};

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  created: 'Created',
  label_generated: 'Label generated',
  manifested: 'Manifested',
  picked_up: 'Picked up',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  ndr: 'NDR',
  rto_initiated: 'RTO initiated',
  rto_in_transit: 'RTO in transit',
  rto_delivered: 'RTO delivered',
  lost: 'Lost',
  damaged: 'Damaged',
  cancelled: 'Cancelled',
};
