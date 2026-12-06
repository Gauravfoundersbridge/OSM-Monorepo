import { computeOrderTotals } from './order-totals';

describe('computeOrderTotals', () => {
  it('computes line tax on the discounted value and sums the order', () => {
    const totals = computeOrderTotals(
      [
        {
          sku: 'TSHIRT',
          name: 'T-shirt',
          quantity: 2,
          unitPrice: 499.5,
          discountAmount: 99,
          taxRate: 12,
        },
        { sku: 'CAP', name: 'Cap', quantity: 1, unitPrice: 250, taxRate: 18 },
      ],
      60,
      10,
    );
    // T-shirt: 999.00 − 99.00 = 900.00, tax 108.00; Cap: 250.00, tax 45.00
    expect(totals.lines).toEqual([
      { discountAmount: '99.00', taxAmount: '108.00', lineTotal: '1008.00' },
      { discountAmount: '0.00', taxAmount: '45.00', lineTotal: '295.00' },
    ]);
    expect(totals).toMatchObject({
      subtotalAmount: '1249.00',
      discountAmount: '109.00',
      taxAmount: '153.00',
      shippingAmount: '60.00',
      totalAmount: '1353.00',
    });
  });

  it('rounds tax to the paisa without floating point drift', () => {
    const totals = computeOrderTotals([
      { sku: 'A', name: 'A', quantity: 3, unitPrice: 0.1, taxRate: 5 },
    ]);
    expect(totals.subtotalAmount).toBe('0.30');
    expect(totals.taxAmount).toBe('0.02');
    expect(totals.totalAmount).toBe('0.32');
  });

  it('rejects a discount larger than the line or order value', () => {
    expect(() =>
      computeOrderTotals([{ sku: 'A', name: 'A', quantity: 1, unitPrice: 10, discountAmount: 11 }]),
    ).toThrow(/discount on A/);
    expect(() =>
      computeOrderTotals([{ sku: 'A', name: 'A', quantity: 1, unitPrice: 10 }], 0, 11),
    ).toThrow(/order discount/);
  });
});
