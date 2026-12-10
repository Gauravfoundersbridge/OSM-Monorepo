import { computeOrderTotals, rupeesToPaise } from './order-totals';

describe('computeOrderTotals (paise)', () => {
  it('computes line tax on the discounted value and sums the order', () => {
    const totals = computeOrderTotals(
      [
        { sku: 'TSHIRT', qty: 2, unitPricePaise: 49950, discountPaise: 9900, taxRate: 12 },
        { sku: 'CAP', qty: 1, unitPricePaise: 25000, taxRate: 18 },
      ],
      { shippingChargedPaise: 6000, discountPaise: 1000 },
    );
    // T-shirt: 99900 − 9900 = 90000, tax 10800; Cap: 25000, tax 4500
    expect(totals.lines).toEqual([
      { discountPaise: 9900, taxPaise: 10800, lineTotalPaise: 100800 },
      { discountPaise: 0, taxPaise: 4500, lineTotalPaise: 29500 },
    ]);
    expect(totals).toMatchObject({
      subtotalPaise: 124900,
      discountPaise: 10900,
      taxPaise: 15300,
      shippingChargedPaise: 6000,
      totalPaise: 135300,
    });
  });

  it('adds COD charge and gift wrap to the total', () => {
    const totals = computeOrderTotals([{ sku: 'A', qty: 1, unitPricePaise: 10000 }], {
      codChargePaise: 4900,
      giftwrapPaise: 2500,
    });
    expect(totals.totalPaise).toBe(17400);
  });

  it('rounds tax to the paisa, including fractional rates', () => {
    expect(
      computeOrderTotals([{ sku: 'A', qty: 3, unitPricePaise: 10, taxRate: 5 }]),
    ).toMatchObject({ subtotalPaise: 30, taxPaise: 2, totalPaise: 32 });
    expect(
      computeOrderTotals([{ sku: 'A', qty: 1, unitPricePaise: 10000, taxRate: 12.5 }]).taxPaise,
    ).toBe(1250);
  });

  it('rejects a discount larger than the line or order value', () => {
    expect(() =>
      computeOrderTotals([{ sku: 'A', qty: 1, unitPricePaise: 1000, discountPaise: 1100 }]),
    ).toThrow(/discount on A/);
    expect(() =>
      computeOrderTotals([{ sku: 'A', qty: 1, unitPricePaise: 1000 }], { discountPaise: 1100 }),
    ).toThrow(/order discount/);
  });

  it('converts rupees to paise', () => {
    expect(rupeesToPaise('499.99')).toBe(49999);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30);
    expect(rupeesToPaise('abc')).toBeNaN();
  });
});
