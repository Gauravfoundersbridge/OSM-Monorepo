import {
  LINE_STATUSES,
  LineQuantities,
  LineStatus,
  deriveLineStatus,
  deriveOrderStatus,
} from './derive';
import { ORDER_STATUSES, OrderStatus } from './order-machine';

const q = (over: Partial<LineQuantities>): LineQuantities => ({
  qtyOrdered: 2,
  qtyCancelled: 0,
  qtyAllocated: 0,
  qtyPacked: 0,
  qtyShipped: 0,
  qtyDelivered: 0,
  qtyReturned: 0,
  ...over,
});

describe('deriveLineStatus', () => {
  it.each<[Partial<LineQuantities>, LineStatus]>([
    [{}, 'open'],
    [{ qtyAllocated: 1 }, 'open'],
    [{ qtyAllocated: 2 }, 'allocated'],
    [{ qtyAllocated: 2, qtyPacked: 1 }, 'allocated'],
    [{ qtyAllocated: 2, qtyPacked: 2 }, 'packed'],
    [{ qtyAllocated: 2, qtyPacked: 2, qtyShipped: 2 }, 'shipped'],
    [{ qtyShipped: 2, qtyDelivered: 1 }, 'shipped'],
    [{ qtyShipped: 2, qtyDelivered: 2 }, 'delivered'],
    [{ qtyShipped: 2, qtyDelivered: 1, qtyReturned: 1 }, 'delivered'],
    [{ qtyShipped: 2, qtyDelivered: 0, qtyReturned: 2 }, 'returned'],
    [{ qtyCancelled: 2 }, 'cancelled'],
    [{ qtyCancelled: 1, qtyAllocated: 1 }, 'allocated'],
    [{ qtyCancelled: 1, qtyShipped: 1, qtyDelivered: 1 }, 'delivered'],
    [{ qtyOrdered: 0 }, 'cancelled'],
  ])('%o → %s', (over, expected) => {
    expect(deriveLineStatus(q(over))).toBe(expected);
  });

  it('never ranks a line above what its whole quantity reached (every combination up to 3 units)', () => {
    const rank = (s: LineStatus) => LINE_STATUSES.indexOf(s);
    for (let ordered = 1; ordered <= 3; ordered++) {
      for (let cancelled = 0; cancelled <= ordered; cancelled++) {
        for (let progress = 0; progress <= ordered; progress++) {
          const status = deriveLineStatus(
            q({
              qtyOrdered: ordered,
              qtyCancelled: cancelled,
              qtyAllocated: progress,
              qtyPacked: progress,
            }),
          );
          const effective = ordered - cancelled;
          if (effective === 0) expect(status).toBe('cancelled');
          else if (progress >= effective) expect(status).toBe('packed');
          else expect(rank(status)).toBe(rank('open'));
        }
      }
    }
  });
});

describe('deriveOrderStatus', () => {
  it('follows the lines once they all move forward', () => {
    expect(deriveOrderStatus({ current: 'confirmed', lines: ['allocated', 'allocated'] })).toBe(
      'allocated',
    );
    expect(deriveOrderStatus({ current: 'allocated', lines: ['packed', 'packed'] })).toBe('packed');
    expect(deriveOrderStatus({ current: 'packed', lines: ['shipped', 'shipped'] })).toBe('shipped');
  });

  it('is Delivered only when both shipments are delivered', () => {
    expect(
      deriveOrderStatus({
        current: 'shipped',
        lines: ['delivered', 'shipped'],
        shipments: ['delivered', 'in_transit'],
      }),
    ).toBe('shipped');
    expect(
      deriveOrderStatus({
        current: 'shipped',
        lines: ['delivered', 'delivered'],
        shipments: ['delivered', 'delivered'],
      }),
    ).toBe('delivered');
  });

  it('keeps a partly returned order Delivered and a fully returned one Returned', () => {
    expect(deriveOrderStatus({ current: 'delivered', lines: ['returned', 'delivered'] })).toBe(
      'delivered',
    );
    expect(deriveOrderStatus({ current: 'delivered', lines: ['returned', 'returned'] })).toBe(
      'returned',
    );
  });

  it('ignores cancelled lines, and cancels the order when every line is cancelled', () => {
    expect(deriveOrderStatus({ current: 'allocated', lines: ['cancelled', 'packed'] })).toBe(
      'packed',
    );
    expect(deriveOrderStatus({ current: 'confirmed', lines: ['cancelled', 'cancelled'] })).toBe(
      'cancelled',
    );
  });

  it('marks RTO when every live shipment came back', () => {
    expect(
      deriveOrderStatus({
        current: 'shipped',
        lines: ['shipped'],
        shipments: ['rto_delivered', 'cancelled'],
      }),
    ).toBe('rto');
    expect(
      deriveOrderStatus({
        current: 'shipped',
        lines: ['shipped', 'shipped'],
        shipments: ['rto_delivered', 'in_transit'],
      }),
    ).toBe('shipped');
  });

  it('keeps action-driven statuses while lines are still open', () => {
    for (const current of ['received', 'pending_confirmation', 'confirmed', 'on_hold'] as const) {
      expect(deriveOrderStatus({ current, lines: ['open', 'open'] })).toBe(current);
    }
  });

  it('never moves a final status', () => {
    for (const current of ['completed', 'cancelled', 'rto', 'returned'] as const) {
      expect(deriveOrderStatus({ current, lines: ['open'] })).toBe(current);
    }
  });

  it('returns a valid order status for every combination of up to 3 lines and every current status', () => {
    const combos: LineStatus[][] = [[]];
    for (let n = 0; n < 3; n++) {
      for (const combo of [...combos]) {
        if (combo.length === n) for (const s of LINE_STATUSES) combos.push([...combo, s]);
      }
    }
    expect(combos).toHaveLength(1 + 7 + 49 + 343);
    const final: OrderStatus[] = ['completed', 'cancelled', 'rto', 'returned'];
    for (const current of ORDER_STATUSES) {
      for (const lines of combos) {
        const result = deriveOrderStatus({ current, lines });
        expect(ORDER_STATUSES).toContain(result);
        const active = lines.filter((l) => l !== 'cancelled');
        if (final.includes(current) || lines.length === 0) {
          expect(result).toBe(current);
        } else if (active.length === 0) {
          expect(result).toBe('cancelled');
        } else if (active.includes('open')) {
          // While any line is still open, the status the last action set stands.
          expect(result).toBe(current);
        } else {
          // Otherwise the order shows the least advanced line.
          const expected = active.every((l) => l === 'returned')
            ? 'returned'
            : active.every((l) => l === 'delivered' || l === 'returned')
              ? 'delivered'
              : active.every((l) => l !== 'allocated' && l !== 'packed')
                ? 'shipped'
                : active.every((l) => l !== 'allocated')
                  ? 'packed'
                  : 'allocated';
          expect(result).toBe(expected);
        }
      }
    }
  });
});
