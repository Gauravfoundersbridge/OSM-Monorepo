import { availableActions, transition } from './machine';
import {
  ORDER_ACTIONS,
  ORDER_STATUSES,
  OrderAction,
  OrderContext,
  OrderStatus,
  orderMachine,
} from './order-machine';

/** Spec §4 transition table, written out independently of the machine definition. */
const ALLOWED: Record<OrderAction, Partial<Record<OrderStatus, OrderStatus>>> = {
  evaluate: { received: 'pending_confirmation' },
  auto_confirm: { received: 'confirmed' },
  confirm: { received: 'confirmed', pending_confirmation: 'confirmed' },
  hold: { received: 'on_hold', pending_confirmation: 'on_hold', confirmed: 'on_hold' },
  release: { on_hold: 'confirmed' },
  allocate: { confirmed: 'allocated' },
  deallocate: { allocated: 'confirmed' },
  packed: { allocated: 'packed' },
  shipped: { packed: 'shipped' },
  delivered: { shipped: 'delivered' },
  rto: { shipped: 'rto' },
  returned: { delivered: 'returned' },
  complete: { delivered: 'completed' },
  cancel: {
    received: 'cancelled',
    pending_confirmation: 'cancelled',
    confirmed: 'cancelled',
    on_hold: 'cancelled',
    allocated: 'cancelled',
    packed: 'cancelled',
  },
};

/** A context in which every guard passes. */
const ALL_PASS: OrderContext = {
  riskRequiresConfirmation: false,
  autoConfirmEnabled: true,
  allLinesReserved: true,
  allLinesPacked: true,
  hasLabel: true,
  hasInvoice: true,
  hasManifest: true,
  podRecorded: true,
  unpackConfirmed: true,
  returnWindowClosed: true,
};

describe('order machine: every status × action', () => {
  const cases = ORDER_STATUSES.flatMap((from) =>
    ORDER_ACTIONS.map((action) => [from, action] as const),
  );

  it.each(cases)('%s + %s', (from, action) => {
    const context =
      action === 'evaluate' ? { ...ALL_PASS, riskRequiresConfirmation: true } : ALL_PASS;
    const result = transition(orderMachine, from, action, context, 'reason given');
    const expected = ALLOWED[action][from];
    if (expected) {
      expect(result).toEqual({ ok: true, from, to: expected });
    } else {
      expect(result.ok).toBe(false);
    }
  });

  it('covers 168 pairs', () => expect(cases).toHaveLength(12 * 14));
});

describe('order machine: guards and reasons', () => {
  const refuse = (
    from: OrderStatus,
    action: OrderAction,
    context: OrderContext,
    reason?: string,
  ) => {
    const result = transition(orderMachine, from, action, context, reason);
    if (result.ok) throw new Error(`expected refusal for ${from} + ${action}`);
    return result.reason;
  };

  it('needs a reason to hold and to cancel', () => {
    expect(refuse('confirmed', 'hold', ALL_PASS)).toBe('Hold needs a reason.');
    expect(refuse('confirmed', 'cancel', ALL_PASS, '  ')).toBe('Cancel needs a reason.');
  });

  it('sends risky orders to confirmation, never auto-confirms them', () => {
    const risky = { ...ALL_PASS, riskRequiresConfirmation: true };
    expect(transition(orderMachine, 'received', 'evaluate', risky).ok).toBe(true);
    expect(refuse('received', 'auto_confirm', risky)).toBe(
      'Risk rules ask for confirmation first.',
    );
    expect(refuse('received', 'evaluate', ALL_PASS)).toBe(
      'Risk rules do not ask for confirmation.',
    );
  });

  it('auto-confirms only when the channel allows it', () => {
    expect(refuse('received', 'auto_confirm', { ...ALL_PASS, autoConfirmEnabled: false })).toBe(
      'Auto-confirm is off for this channel.',
    );
  });

  it('allocates only with every line reserved', () => {
    expect(refuse('confirmed', 'allocate', { allLinesReserved: false })).toBe(
      'Stock is not reserved for every line.',
    );
  });

  it('ships only with label, invoice and manifest, reporting the first missing one', () => {
    expect(
      refuse('packed', 'shipped', { hasLabel: true, hasInvoice: false, hasManifest: false }),
    ).toBe('Generate the invoice first.');
  });

  it('cancels a packed order only after the warehouse unpacks it', () => {
    expect(refuse('packed', 'cancel', { unpackConfirmed: false }, 'customer asked')).toMatch(
      /unpack/,
    );
    expect(
      transition(orderMachine, 'packed', 'cancel', { unpackConfirmed: true }, 'customer asked').ok,
    ).toBe(true);
    // Before packing no unpack is needed.
    expect(transition(orderMachine, 'allocated', 'cancel', {}, 'customer asked').ok).toBe(true);
  });

  it('refuses cancelling a shipped order (that is an RTO request)', () => {
    expect(refuse('shipped', 'cancel', ALL_PASS, 'x')).toBe(
      'Cancel is not possible when the order is shipped.',
    );
  });

  it('refuses unknown actions', () => {
    expect(refuse('received', 'teleport' as OrderAction, ALL_PASS)).toBe(
      'Unknown action "teleport".',
    );
  });
});

describe('availableActions (order record action bar)', () => {
  it('lists every action from a status with the reason when disabled', () => {
    const actions = availableActions(orderMachine, 'confirmed', { allLinesReserved: false });
    expect(actions.map((a) => a.action)).toEqual(['hold', 'allocate', 'cancel']);
    expect(actions.find((a) => a.action === 'allocate')).toEqual({
      action: 'allocate',
      label: 'Allocate',
      enabled: false,
      reason: 'Stock is not reserved for every line.',
    });
    expect(actions.find((a) => a.action === 'hold')?.enabled).toBe(true);
  });

  it('offers nothing from a terminal status', () => {
    for (const status of ['cancelled', 'completed', 'returned', 'rto'] as const) {
      expect(availableActions(orderMachine, status, ALL_PASS)).toEqual([]);
    }
  });
});
