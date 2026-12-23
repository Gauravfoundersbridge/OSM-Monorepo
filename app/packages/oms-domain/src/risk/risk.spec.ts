import {
  addressQuality,
  bandFor,
  DEFAULT_RISK_RULES,
  isValidIndianMobile,
  pincodeRtoRate,
  pincodeTier,
  RiskFeatures,
  scoreRisk,
} from './risk';

const clean: RiskFeatures = {
  paymentMode: 'prepaid',
  orderValuePaise: 99_900,
  pincodeRtoRatePercent: 8,
  pincodeRtoSource: 'tier_default',
  customerDeliveredOrders: 3,
  customerRecentRtos: 0,
  addressQuality: 0.9,
  phoneValid: true,
  phoneBlocklisted: false,
  duplicateOrders: 0,
  billingState: 'Maharashtra',
  shippingState: 'Maharashtra',
};

describe('scoreRisk', () => {
  it('scores a clean prepaid order 0 / low', () => {
    expect(scoreRisk(clean)).toMatchObject({ score: 0, band: 'low', rulesFired: [] });
  });

  it('fires every rule on the worst COD order and caps at 100', () => {
    const r = scoreRisk({
      ...clean,
      paymentMode: 'cod',
      orderValuePaise: 900_000,
      pincodeRtoRatePercent: 40,
      customerDeliveredOrders: 0,
      customerRecentRtos: 3,
      addressQuality: 0.3,
      phoneValid: false,
      duplicateOrders: 1,
      billingState: 'Delhi',
    });
    expect(r.rulesFired.map((h) => h.code).sort()).toEqual(Object.keys(DEFAULT_RISK_RULES).sort());
    expect(r.score).toBe(100);
    expect(r.band).toBe('high');
  });

  it('COD-only rules skip prepaid', () => {
    const r = scoreRisk({ ...clean, orderValuePaise: 900_000, customerDeliveredOrders: 0 });
    expect(r.rulesFired.map((h) => h.code)).not.toContain('codHighValue');
    expect(r.rulesFired.map((h) => h.code)).not.toContain('newCustomerCod');
  });

  it('new customer COD with a weak address lands medium (15 + 15 + 20)', () => {
    const r = scoreRisk({
      ...clean,
      paymentMode: 'cod',
      customerDeliveredOrders: 0,
      addressQuality: 0.5,
      pincodeRtoRatePercent: 30,
    });
    expect(r.score).toBe(50);
    expect(r.band).toBe('medium');
  });

  it('respects disabled rules and zero weights', () => {
    const rules = {
      ...DEFAULT_RISK_RULES,
      phoneInvalid: { enabled: false, weight: 25 },
      repeatRto: { ...DEFAULT_RISK_RULES.repeatRto, weight: 0 },
    };
    const r = scoreRisk({ ...clean, phoneValid: false, customerRecentRtos: 5 }, rules);
    expect(r.score).toBe(0);
  });

  it('thresholds are strict: exactly at the threshold does not fire', () => {
    const r = scoreRisk({
      ...clean,
      paymentMode: 'cod',
      orderValuePaise: DEFAULT_RISK_RULES.codHighValue.thresholdPaise,
      pincodeRtoRatePercent: 25,
      addressQuality: 0.6,
    });
    expect(r.rulesFired.map((h) => h.code)).toEqual([]);
  });

  it('state mismatch only on high value, and ignores missing billing state', () => {
    expect(scoreRisk({ ...clean, billingState: 'Delhi' }).score).toBe(0);
    expect(scoreRisk({ ...clean, billingState: null, orderValuePaise: 900_000 }).score).toBe(0);
    expect(
      scoreRisk({
        ...clean,
        billingState: 'delhi ',
        shippingState: 'Delhi',
        orderValuePaise: 900_000,
      }).score,
    ).toBe(0);
  });

  it('labels a blocklisted phone distinctly', () => {
    const r = scoreRisk({ ...clean, phoneBlocklisted: true });
    expect(r.rulesFired[0]).toMatchObject({ code: 'phoneInvalid', label: 'Blocklisted phone' });
  });
});

describe('bandFor', () => {
  it.each([
    [0, 'low'],
    [39, 'low'],
    [40, 'medium'],
    [69, 'medium'],
    [70, 'high'],
    [100, 'high'],
  ])('%i → %s', (score, band) => expect(bandFor(score)).toBe(band));

  it('uses custom bands', () => expect(bandFor(30, { medium: 20, high: 50 })).toBe('medium'));
});

describe('isValidIndianMobile', () => {
  it.each(['9876543210', '+919876543210', '09876543210', '98765 43210', '6000000001'])(
    'accepts %s',
    (p) => expect(isValidIndianMobile(p)).toBe(true),
  );
  it.each(['1234567890', '98765', '9999999999', '', null, 'abcdefghij', '5876543210'])(
    'rejects %s',
    (p) => expect(isValidIndianMobile(p)).toBe(false),
  );
});

describe('addressQuality', () => {
  const pin = { city: 'Mumbai', state: 'Maharashtra' };
  it('full address in the master scores 1', () => {
    expect(
      addressQuality(
        {
          line1: 'Flat 12, Sunshine Apartments',
          line2: 'Andheri West',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400053',
        },
        pin,
      ),
    ).toBe(1);
  });
  it('landmark only, no number, short line drops below 0.6', () => {
    expect(
      addressQuality(
        { line1: 'Near temple', city: 'Mumbai', state: 'Maharashtra', pincode: '400053' },
        pin,
      ),
    ).toBeLessThan(0.6);
  });
  it('pincode / state mismatch is penalised', () => {
    const ok = addressQuality(
      {
        line1: 'Flat 12, Sunshine Apartments',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400053',
      },
      pin,
    );
    const bad = addressQuality(
      {
        line1: 'Flat 12, Sunshine Apartments',
        city: 'Mumbai',
        state: 'Gujarat',
        pincode: '400053',
      },
      pin,
    );
    expect(bad).toBeLessThan(ok);
  });
  it('invalid pincode and no city / state', () => {
    expect(addressQuality({ line1: 'x', pincode: '12' }, null)).toBeLessThan(0.1);
  });
  it('unknown pincode costs less than an invalid one', () => {
    const a = { line1: 'Flat 12, Sunshine Apartments', city: 'Mumbai', state: 'Maharashtra' };
    expect(addressQuality({ ...a, pincode: '400053' }, null)).toBeGreaterThan(
      addressQuality({ ...a, pincode: '000000' }, null),
    );
  });
});

describe('pincodeRtoRate and tiers', () => {
  it('uses own history at 20+ shipments', () => {
    expect(pincodeRtoRate({ shipments: 40, rtos: 10 }, 'metro')).toEqual({
      percent: 25,
      source: 'history',
    });
  });
  it('falls back to the tier default', () => {
    expect(pincodeRtoRate({ shipments: 5, rtos: 5 }, 'rest')).toEqual({
      percent: 22,
      source: 'tier_default',
    });
  });
  it.each([
    ['400053', 'metro'],
    ['560001', 'metro'],
    ['781001', 'rest'],
    ['302001', 'tier2'],
    ['000000', 'rest'],
  ])('%s → %s', (pin, tier) => expect(pincodeTier(pin)).toBe(tier));
});
