import { computeExpectedValues, ExpectedInput, pickFeeRule } from './expected';

const base: ExpectedInput = {
  lines: [
    {
      lineId: 'a',
      lineNo: 1,
      sku: 'A',
      qty: 1,
      unitPricePaise: 60_000,
      discountPaise: 0,
      taxPaise: 7_200,
      category: 'apparel',
      unitCostPaise: 20_000,
    },
    {
      lineId: 'b',
      lineNo: 2,
      sku: 'B',
      qty: 2,
      unitPricePaise: 20_000,
      discountPaise: 0,
      taxPaise: 4_800,
      category: 'accessories',
      unitCostPaise: 5_000,
    },
  ],
  paymentMethod: 'cod',
  isMarketplace: false,
  feeRules: [],
  gatewayMdrPercent: { upi: 0, card: 2 },
  gstOnFeesPercent: 18,
  shippingPaise: 10_000,
  packagingPaise: 2_000,
  returnProbabilityPercent: 10,
  returnCostPerOrderPaise: 15_000,
};

describe('computeExpectedValues', () => {
  it('website COD: no platform or gateway fee; order costs spread by net value', () => {
    const r = computeExpectedValues(base);
    expect(r.netPricePaise).toBe(100_000);
    expect(r.totals).toMatchObject({
      platformFeePaise: 0,
      gatewayFeePaise: 0,
      shippingPaise: 10_000,
      packagingPaise: 2_000,
      returnCostPaise: 1_500,
      cogsPaise: 30_000,
    });
    expect(r.lines[0].shippingPaise).toBe(6_000);
    expect(r.lines[1].shippingPaise).toBe(4_000);
    expect(r.totals.marginPaise).toBe(100_000 - 10_000 - 2_000 - 1_500 - 30_000);
  });

  it('margins add up to the total', () => {
    const r = computeExpectedValues({ ...base, paymentMethod: 'card' });
    expect(r.lines.reduce((s, l) => s + l.marginPaise, 0)).toBe(r.totals.marginPaise);
  });

  it('card gateway fee = MDR on order value incl. tax, plus GST', () => {
    const r = computeExpectedValues({ ...base, paymentMethod: 'card' });
    // 2% of 1,12,000 = 2,240; + 18% = 2,643
    expect(r.totals.gatewayFeePaise).toBe(2_643);
  });

  it('UPI is free', () => {
    expect(computeExpectedValues({ ...base, paymentMethod: 'upi' }).totals.gatewayFeePaise).toBe(0);
  });

  it('marketplace platform fee from the matching rule, plus GST', () => {
    const r = computeExpectedValues({
      ...base,
      isMarketplace: true,
      feeRules: [
        {
          category: 'apparel',
          minPricePaise: 0,
          maxPricePaise: null,
          commissionPercent: 20,
          fixedFeePaise: 1_000,
        },
        {
          category: null,
          minPricePaise: 0,
          maxPricePaise: null,
          commissionPercent: 10,
          fixedFeePaise: 500,
        },
      ],
    });
    // A: 20% of 60,000 + 1,000 = 13,000 → 15,340 ; B: 10% of 40,000 + 2×500 = 5,000 → 5,900
    expect(r.lines.map((l) => l.platformFeePaise)).toEqual([15_340, 5_900]);
  });

  it('no matching fee rule → zero platform fee', () => {
    const r = computeExpectedValues({
      ...base,
      isMarketplace: true,
      feeRules: [
        {
          category: 'shoes',
          minPricePaise: 0,
          maxPricePaise: null,
          commissionPercent: 20,
          fixedFeePaise: 0,
        },
      ],
    });
    expect(r.totals.platformFeePaise).toBe(0);
  });
});

describe('pickFeeRule', () => {
  const rules = [
    {
      category: null,
      minPricePaise: 0,
      maxPricePaise: 30_000,
      commissionPercent: 5,
      fixedFeePaise: 0,
    },
    {
      category: null,
      minPricePaise: 30_001,
      maxPricePaise: null,
      commissionPercent: 8,
      fixedFeePaise: 0,
    },
    {
      category: 'apparel',
      minPricePaise: 0,
      maxPricePaise: null,
      commissionPercent: 15,
      fixedFeePaise: 0,
    },
  ];
  it('category beats catch-all', () =>
    expect(pickFeeRule(rules, 'apparel', 10_000)?.commissionPercent).toBe(15));
  it('price band picks the slab', () => {
    expect(pickFeeRule(rules, 'toys', 30_000)?.commissionPercent).toBe(5);
    expect(pickFeeRule(rules, 'toys', 30_001)?.commissionPercent).toBe(8);
  });
});
