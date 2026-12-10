import { defineMachine, Guard } from './machine';

/** Order statuses (Build Spec 1 §4). */
export const ORDER_STATUSES = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
  'shipped',
  'delivered',
  'rto',
  'returned',
  'completed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_ACTIONS = [
  'evaluate',
  'auto_confirm',
  'confirm',
  'hold',
  'release',
  'allocate',
  'deallocate',
  'packed',
  'shipped',
  'delivered',
  'rto',
  'returned',
  'complete',
  'cancel',
] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

/** Facts the guards need. Callers fill only what the action at hand uses. */
export interface OrderContext {
  /** Risk rules say the order needs customer or desk confirmation (§10). */
  riskRequiresConfirmation?: boolean;
  /** Channel setting `auto_confirm` (prepaid orders default to on). */
  autoConfirmEnabled?: boolean;
  /** Every open line has a stock reservation at the chosen location. */
  allLinesReserved?: boolean;
  /** Every open line is packed or its short pick is resolved. */
  allLinesPacked?: boolean;
  hasLabel?: boolean;
  hasInvoice?: boolean;
  hasManifest?: boolean;
  podRecorded?: boolean;
  /** WMS confirmed the unpack task (cancellation after Packed). */
  unpackConfirmed?: boolean;
  returnWindowClosed?: boolean;
}

const need =
  (check: (c: OrderContext) => boolean | undefined, refusal: string): Guard<OrderContext> =>
  (c) =>
    check(c) ? null : refusal;

export const PRE_SHIPMENT_CANCELLABLE: readonly OrderStatus[] = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
];

export const orderMachine = defineMachine<OrderStatus, OrderAction, OrderContext>({
  name: 'order',
  states: ORDER_STATUSES,
  terminal: ['returned', 'completed', 'cancelled', 'rto'],
  transitions: [
    {
      action: 'evaluate',
      label: 'Ask for confirmation',
      from: ['received'],
      to: 'pending_confirmation',
      guards: [need((c) => c.riskRequiresConfirmation, 'Risk rules do not ask for confirmation.')],
    },
    {
      action: 'auto_confirm',
      label: 'Auto-confirm',
      from: ['received'],
      to: 'confirmed',
      guards: [
        need((c) => !c.riskRequiresConfirmation, 'Risk rules ask for confirmation first.'),
        need((c) => c.autoConfirmEnabled, 'Auto-confirm is off for this channel.'),
      ],
    },
    {
      action: 'confirm',
      label: 'Confirm',
      from: ['received', 'pending_confirmation'],
      to: 'confirmed',
    },
    {
      action: 'hold',
      label: 'Hold',
      from: ['received', 'pending_confirmation', 'confirmed'],
      to: 'on_hold',
      requiresReason: true,
    },
    { action: 'release', label: 'Release', from: ['on_hold'], to: 'confirmed' },
    {
      action: 'allocate',
      label: 'Allocate',
      from: ['confirmed'],
      to: 'allocated',
      guards: [need((c) => c.allLinesReserved, 'Stock is not reserved for every line.')],
    },
    { action: 'deallocate', label: 'Deallocate', from: ['allocated'], to: 'confirmed' },
    {
      action: 'packed',
      label: 'Mark packed',
      from: ['allocated'],
      to: 'packed',
      guards: [need((c) => c.allLinesPacked, 'Not every line is packed yet.')],
    },
    {
      action: 'shipped',
      label: 'Mark shipped',
      from: ['packed'],
      to: 'shipped',
      guards: [
        need((c) => c.hasLabel, 'Generate the label first.'),
        need((c) => c.hasInvoice, 'Generate the invoice first.'),
        need((c) => c.hasManifest, 'Add the shipment to a manifest first.'),
      ],
    },
    {
      action: 'delivered',
      label: 'Mark delivered',
      from: ['shipped'],
      to: 'delivered',
      guards: [need((c) => c.podRecorded, 'Proof of delivery is not recorded.')],
    },
    { action: 'rto', label: 'Mark RTO', from: ['shipped'], to: 'rto' },
    { action: 'returned', label: 'Mark returned', from: ['delivered'], to: 'returned' },
    {
      action: 'complete',
      label: 'Complete',
      from: ['delivered'],
      to: 'completed',
      guards: [need((c) => c.returnWindowClosed, 'The return window is still open.')],
    },
    {
      action: 'cancel',
      label: 'Cancel',
      from: PRE_SHIPMENT_CANCELLABLE,
      to: 'cancelled',
      requiresReason: true,
      guards: [
        (c, from) =>
          from === 'packed' && !c.unpackConfirmed
            ? 'The order is packed: the warehouse must unpack it before it can be cancelled.'
            : null,
      ],
    },
  ],
});

/** Human labels for status chips and tabs. */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  received: 'Received',
  pending_confirmation: 'Pending confirmation',
  confirmed: 'Confirmed',
  on_hold: 'On hold',
  allocated: 'Allocated',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  rto: 'RTO',
  returned: 'Returned',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
