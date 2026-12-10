import { defineMachine } from './machine';

/** Return statuses (Build Spec 1 §4). A marketplace return enters at `approved`. */
export const RETURN_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'pickup_scheduled',
  'picked_up',
  'in_transit',
  'received',
  'qc_passed',
  'qc_failed',
  'refund_pending',
  'refunded',
  'closed',
] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];

export type ReturnAction =
  | 'approve'
  | 'reject'
  | 'schedule_pickup'
  | 'cancel_pickup'
  | 'pick_up'
  | 'in_transit'
  | 'receive'
  | 'qc_pass'
  | 'qc_fail'
  | 'request_refund'
  | 'refund'
  | 'close';

export const returnMachine = defineMachine<ReturnStatus, ReturnAction, unknown>({
  name: 'return',
  states: RETURN_STATUSES,
  terminal: ['rejected', 'closed'],
  transitions: [
    { action: 'approve', label: 'Approve', from: ['requested'], to: 'approved' },
    {
      action: 'reject',
      label: 'Reject',
      from: ['requested'],
      to: 'rejected',
      requiresReason: true,
    },
    {
      action: 'schedule_pickup',
      label: 'Schedule pickup',
      from: ['approved'],
      to: 'pickup_scheduled',
    },
    { action: 'cancel_pickup', label: 'Cancel pickup', from: ['pickup_scheduled'], to: 'approved' },
    { action: 'pick_up', label: 'Picked up', from: ['pickup_scheduled'], to: 'picked_up' },
    { action: 'in_transit', label: 'In transit', from: ['picked_up'], to: 'in_transit' },
    // Self-shipped or marketplace returns can arrive without our pickup.
    {
      action: 'receive',
      label: 'Mark received',
      from: ['approved', 'picked_up', 'in_transit'],
      to: 'received',
    },
    { action: 'qc_pass', label: 'QC passed', from: ['received'], to: 'qc_passed' },
    { action: 'qc_fail', label: 'QC failed', from: ['received'], to: 'qc_failed' },
    {
      action: 'request_refund',
      label: 'Start refund',
      from: ['qc_passed', 'qc_failed', 'received'],
      to: 'refund_pending',
    },
    { action: 'refund', label: 'Refunded', from: ['refund_pending'], to: 'refunded' },
    { action: 'close', label: 'Close', from: ['refunded', 'qc_failed', 'qc_passed'], to: 'closed' },
  ],
});
