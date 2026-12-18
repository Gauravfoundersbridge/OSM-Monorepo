import {
  checkReturnPolicy,
  orderDiscountShare,
  PolicyOrder,
  RETURN_REASONS,
  ReturnPolicySettings,
  windowDaysFor,
} from './policy';

const DAY = 86_400_000;
const delivered = new Date('2026-12-10T10:00:00Z');
const now = new Date('2026-12-14T10:00:00Z');

function order(overrides: Partial<PolicyOrder> = {}): PolicyOrder {
  return {
    channel: 'shopify',
    orderDiscountPaise: 0,
    refundableCapPaise: 1_000_000,
    lines: [
      {
        id: 'l1',
        sku: 'TEE-M',
        qtyOrdered: 2,
        qtyDelivered: 2,
        qtyInReturns: 0,
        lineTotalPaise: 200_000, // ₹2,000 for 2 units, tax included
        deliveredAt: delivered,
      },
      {
        id: 'l2',
        sku: 'CAP',
        qtyOrdered: 1,
        qtyDelivered: 1,
        qtyInReturns: 0,
        lineTotalPaise: 50_000,
        deliveredAt: delivered,
      },
    ],
    ...overrides,
  };
}

const settings: ReturnPolicySettings = { returnWindowDays: 7 };

describe('checkReturnPolicy', () => {
  it('refunds the paid value of the returned units', () => {
    const result = checkReturnPolicy(
      order(),
      [{ orderLineId: 'l1', qty: 1 }],
      'damaged',
      settings,
      now,
    );
    expect(result.eligible).toBe(true);
    expect(result.lines[0]).toMatchObject({ eligible: true, returnableQty: 2, paidPaise: 100_000 });
    expect(result.proposal.refundPaise).toBe(100_000);
  });

  it('deducts reverse shipping once, only for customer-side reasons', () => {
    const s = { ...settings, reverseShippingDeductionPaise: 8_000 };
    const lines = [
      { orderLineId: 'l1', qty: 1 },
      { orderLineId: 'l2', qty: 1 },
    ];
    expect(checkReturnPolicy(order(), lines, 'size', s, now).proposal).toMatchObject({
      reverseShippingDeductionPaise: 8_000,
      refundPaise: 142_000,
    });
    expect(checkReturnPolicy(order(), lines, 'changed_mind', s, now).proposal.refundPaise).toBe(
      142_000,
    );
    for (const reason of ['damaged', 'wrong_item', 'not_as_described', 'quality', 'other'] as const)
      expect(checkReturnPolicy(order(), lines, reason, s, now).proposal.refundPaise).toBe(150_000);
  });

  it('never deducts more reverse shipping than the refund', () => {
    const s = { ...settings, reverseShippingDeductionPaise: 999_999 };
    const r = checkReturnPolicy(order(), [{ orderLineId: 'l2', qty: 1 }], 'size', s, now);
    expect(r.proposal.refundPaise).toBe(0);
  });

  it('takes the restocking fee as a percent of the paid value', () => {
    const s = { ...settings, restockingFeePercent: 12.5 };
    const r = checkReturnPolicy(order(), [{ orderLineId: 'l1', qty: 1 }], 'damaged', s, now);
    expect(r.lines[0].restockingPaise).toBe(12_500);
    expect(r.proposal.refundPaise).toBe(87_500);
  });

  it('pro-rates the order-level discount by line value', () => {
    const o = order({ orderDiscountPaise: 25_000 }); // lines 200,000 + 50,000
    expect(orderDiscountShare(o, o.lines[0])).toBe(20_000);
    expect(orderDiscountShare(o, o.lines[1])).toBe(5_000);
    const r = checkReturnPolicy(o, [{ orderLineId: 'l1', qty: 1 }], 'damaged', settings, now);
    expect(r.proposal).toMatchObject({ paidPaise: 100_000, orderDiscountSharePaise: 10_000 });
    expect(r.proposal.refundPaise).toBe(90_000);
  });

  it('never proposes more than is still refundable', () => {
    const o = order({ refundableCapPaise: 60_000 });
    const r = checkReturnPolicy(o, [{ orderLineId: 'l1', qty: 2 }], 'damaged', settings, now);
    expect(r.proposal).toMatchObject({ refundPaise: 60_000, cappedByPaise: 140_000 });
    expect(
      checkReturnPolicy(
        order({ refundableCapPaise: -5 }),
        [{ orderLineId: 'l2', qty: 1 }],
        'damaged',
        settings,
        now,
      ).proposal.refundPaise,
    ).toBe(0);
  });

  it('refuses after the window, using the per-channel window when set', () => {
    const late = new Date(delivered.getTime() + 8 * DAY);
    const r = checkReturnPolicy(order(), [{ orderLineId: 'l1', qty: 1 }], 'size', settings, late);
    expect(r.eligible).toBe(false);
    expect(r.lines[0].refusals).toEqual(['outside_window']);
    const longer = { ...settings, windowByChannel: { shopify: 15 } };
    expect(windowDaysFor(longer, 'shopify')).toBe(15);
    expect(windowDaysFor(longer, 'manual')).toBe(7);
    expect(
      checkReturnPolicy(order(), [{ orderLineId: 'l1', qty: 1 }], 'size', longer, late).eligible,
    ).toBe(true);
  });

  it('is still inside the window on the last moment of the last day', () => {
    const edge = new Date(delivered.getTime() + 7 * DAY);
    expect(
      checkReturnPolicy(order(), [{ orderLineId: 'l1', qty: 1 }], 'size', settings, edge).eligible,
    ).toBe(true);
  });

  it('refuses non-returnable SKUs, undelivered lines, unknown lines and too many units', () => {
    const base = order();
    const o = order({
      lines: [
        { ...base.lines[0], qtyInReturns: 1 },
        { ...base.lines[1], qtyDelivered: 0, deliveredAt: null },
      ],
    });
    const r = checkReturnPolicy(
      o,
      [
        { orderLineId: 'l1', qty: 2 },
        { orderLineId: 'l2', qty: 1 },
        { orderLineId: 'nope', qty: 1 },
      ],
      'quality',
      { ...settings, nonReturnableSkus: ['TEE-M'] },
      now,
    );
    expect(r.eligible).toBe(false);
    expect(r.lines.map((l) => l.refusals)).toEqual([
      ['qty_exceeds_returnable', 'sku_not_returnable'],
      ['not_delivered'],
      ['unknown_line'],
    ]);
    expect(r.lines[0].returnableQty).toBe(1);
  });

  it('refuses a reason the brand does not allow', () => {
    const r = checkReturnPolicy(
      order(),
      [{ orderLineId: 'l1', qty: 1 }],
      'changed_mind',
      { ...settings, allowedReasons: ['damaged', 'wrong_item'] },
      now,
    );
    expect(r).toMatchObject({ eligible: false, reasonAllowed: false });
    expect(r.lines[0].eligible).toBe(true);
  });

  it('is not eligible with no lines', () => {
    expect(checkReturnPolicy(order(), [], 'size', settings, now).eligible).toBe(false);
  });

  it('knows every spec reason', () => {
    expect(RETURN_REASONS).toEqual([
      'size',
      'damaged',
      'wrong_item',
      'not_as_described',
      'changed_mind',
      'quality',
      'other',
    ]);
  });
});
