import {
  RateCardTerms,
  RateSlab,
  calculateRate,
  percentOf,
  validateSlabs,
  volumetricWeightG,
} from './rate';

/**
 * Hand-computed charges (Build Spec 1 §16 #12). Card used below, surface mode:
 *   Zone  first 0–500 g   each extra 500 g   TAT
 *   A     ₹30  (3000)     ₹25 (2500)         1
 *   B     ₹40  (4000)     ₹30 (3000)         2
 *   C     ₹50  (5000)     ₹40 (4000)         3
 *   D     ₹60  (6000), 500–1000 g ₹110 (11000), then ₹50 (5000) per 500 g   5
 *   E     ₹80  (8000)     ₹70 (7000)         7
 * Fuel 10 %, GST 18 %, COD ₹35 fixed or 2 % (higher), RTO same as forward, reverse ₹60.
 */
const slab = (
  zone: string,
  from: number,
  to: number,
  charge: number,
  add: number | null,
  tat: number,
): RateSlab => ({
  mode: 'surface',
  zone,
  slabFromG: from,
  slabToG: to,
  chargePaise: charge,
  additionalPerG: add === null ? null : 500,
  additionalChargePaise: add,
  tatDays: tat,
});

const SLABS: RateSlab[] = [
  slab('A', 0, 500, 3000, 2500, 1),
  slab('B', 0, 500, 4000, 3000, 2),
  slab('C', 0, 500, 5000, 4000, 3),
  slab('D', 0, 500, 6000, null, 5),
  slab('D', 500, 1000, 11000, 5000, 5),
  slab('E', 0, 500, 8000, 7000, 7),
];

const TERMS: RateCardTerms = {
  volumetricDivisor: 5000,
  minChargeableG: 0,
  fuelSurchargePct: 10,
  codFeeFixedPaise: 3500,
  codFeePct: 2,
  codFeeRule: 'higher',
  rtoRule: 'same',
  rtoFixedPaise: 0,
  reversePickupPaise: 6000,
  gstPct: 18,
  slabs: SLABS,
};

const ok = (q: ReturnType<typeof calculateRate>) => {
  if (!q.ok) throw new Error(`expected a quote, got: ${q.reason}`);
  return q;
};

describe('volumetricWeightG', () => {
  it('is ceil(L×W×H ÷ divisor × 1000) grams', () => {
    expect(volumetricWeightG(30, 20, 15, 5000)).toBe(1800); // 9000 ÷ 5000 = 1.8 kg
    expect(volumetricWeightG(11, 11, 11, 5000)).toBe(267); // 1331 ÷ 5000 = 0.2662 kg → 267 g
    expect(volumetricWeightG(30, 20, 15, 4000)).toBe(2250); // courier divisor 4000
    expect(volumetricWeightG(30, 20, 15, 0)).toBe(1800); // bad divisor → 5000
    expect(volumetricWeightG(0, 20, 15, 5000)).toBe(0);
  });
});

describe('percentOf', () => {
  it('rounds half up to the paisa', () => {
    expect(percentOf(123425, 2)).toBe(2469); // 2468.5 → 2469
    expect(percentOf(14569, 18)).toBe(2622); // 2622.42 → 2622
    expect(percentOf(1, 50)).toBe(1); // 0.5 → 1
  });
});

describe('calculateRate — hand-computed cases', () => {
  it('zone A, prepaid, 400 g → first slab', () => {
    // chargeable 400 → step 500 → 500 g; freight 3000; fuel 10 % = 300
    // GST 18 % × (3000 + 300) = 594; total 3894
    // RTO same = 3300 + 594 = 3894; reverse 6000 + 18 % (1080) = 7080
    const q = ok(
      calculateRate(TERMS, {
        zone: 'A',
        mode: 'surface',
        deadWeightG: 400,
        paymentMode: 'prepaid',
      }),
    );
    expect(q).toMatchObject({
      chargeableWeightG: 500,
      volumetricWeightG: 0,
      freightPaise: 3000,
      fuelPaise: 300,
      codFeePaise: 0,
      gstPaise: 594,
      totalPaise: 3894,
      rtoPaise: 3894,
      reversePaise: 7080,
      tatDays: 1,
    });
    expect(q.lines).toEqual([
      { label: 'Freight (Zone A, 0.5 kg)', paise: 3000 },
      { label: 'Fuel surcharge (10%)', paise: 300 },
      { label: 'GST (18%)', paise: 594 },
    ]);
  });

  it('zone B, COD higher (fixed wins), 1200 g → above last slab', () => {
    // 1200 > 500: steps = ceil(700 ÷ 500) = 2 → chargeable 500 + 1000 = 1500 g
    // freight 4000 + 2 × 3000 = 10000; fuel 1000
    // COD: 2 % × 100000 = 2000 vs fixed 3500 → 3500
    // GST 18 % × (10000 + 1000 + 3500 = 14500) = 2610; total 17110
    // RTO same (no COD fee) = 11000 + 1980 = 12980
    const q = ok(
      calculateRate(TERMS, {
        zone: 'B',
        mode: 'surface',
        deadWeightG: 1200,
        paymentMode: 'cod',
        codAmountPaise: 100000,
      }),
    );
    expect(q).toMatchObject({
      chargeableWeightG: 1500,
      freightPaise: 10000,
      fuelPaise: 1000,
      codFeePaise: 3500,
      gstPaise: 2610,
      totalPaise: 17110,
      rtoPaise: 12980,
      tatDays: 2,
    });
    expect(q.lines.map((l) => l.label)).toEqual([
      'Freight (Zone B, 1.5 kg)',
      'Fuel surcharge (10%)',
      'COD fee',
      'GST (18%)',
    ]);
    expect(q.lines.reduce((s, l) => s + l.paise, 0)).toBe(q.totalPaise);
  });

  it('zone C, COD higher (percentage wins), 500 g', () => {
    // freight 5000; fuel 500; COD 2 % × 250000 = 5000 > 3500 → 5000
    // GST 18 % × (5000 + 500 + 5000 = 10500) = 1890; total 12390
    const q = ok(
      calculateRate(TERMS, {
        zone: 'C',
        mode: 'surface',
        deadWeightG: 500,
        paymentMode: 'COD',
        codAmountPaise: 250000,
      }),
    );
    expect(q).toMatchObject({
      chargeableWeightG: 500,
      freightPaise: 5000,
      codFeePaise: 5000,
      gstPaise: 1890,
      totalPaise: 12390,
    });
  });

  it('zone E, COD fixed rule, 300 g', () => {
    // freight 8000; fuel 800; COD fixed 3500 (2 % of 250000 = 5000 ignored)
    // GST 18 % × (8000 + 800 + 3500 = 12300) = 2214; total 14514
    const q = ok(
      calculateRate(
        { ...TERMS, codFeeRule: 'fixed' },
        {
          zone: 'E',
          mode: 'surface',
          deadWeightG: 300,
          paymentMode: 'cod',
          codAmountPaise: 250000,
        },
      ),
    );
    expect(q).toMatchObject({
      freightPaise: 8000,
      fuelPaise: 800,
      codFeePaise: 3500,
      gstPaise: 2214,
      totalPaise: 14514,
      tatDays: 7,
    });
  });

  it('zone D, COD pct rule with half-up rounding, 800 g in the second slab', () => {
    // 800 g sits in 500–1000 → chargeable ceil(800 ÷ 500) × 500 = 1000 g; freight 11000; fuel 1100
    // COD 2 % × 123425 = 2468.5 → 2469
    // GST 18 % × (11000 + 1100 + 2469 = 14569) = 2622.42 → 2622; total 17191
    const q = ok(
      calculateRate(
        { ...TERMS, codFeeRule: 'pct' },
        {
          zone: 'D',
          mode: 'surface',
          deadWeightG: 800,
          paymentMode: 'cod',
          codAmountPaise: 123425,
        },
      ),
    );
    expect(q).toMatchObject({
      chargeableWeightG: 1000,
      freightPaise: 11000,
      fuelPaise: 1100,
      codFeePaise: 2469,
      gstPaise: 2622,
      totalPaise: 17191,
      tatDays: 5,
    });
  });

  it('zone D above the last of two slabs', () => {
    // 2100 g > 1000: steps = ceil(1100 ÷ 500) = 3 → 2500 g; freight 11000 + 3 × 5000 = 26000
    // fuel 2600; GST 18 % × 28600 = 5148; total 33748
    const q = ok(
      calculateRate(TERMS, {
        zone: 'D',
        mode: 'surface',
        deadWeightG: 2100,
        paymentMode: 'prepaid',
      }),
    );
    expect(q).toMatchObject({
      chargeableWeightG: 2500,
      freightPaise: 26000,
      fuelPaise: 2600,
      gstPaise: 5148,
      totalPaise: 33748,
    });
  });

  it('volumetric weight beats dead weight (zone C)', () => {
    // volumetric 30 × 20 × 15 ÷ 5000 = 1.8 kg = 1800 g > dead 1000 g
    // steps = ceil(1300 ÷ 500) = 3 → 2000 g; freight 5000 + 3 × 4000 = 17000; fuel 1700
    // GST 18 % × 18700 = 3366; total 22066
    const q = ok(
      calculateRate(TERMS, {
        zone: 'C',
        mode: 'surface',
        deadWeightG: 1000,
        lengthCm: 30,
        widthCm: 20,
        heightCm: 15,
        paymentMode: 'prepaid',
      }),
    );
    expect(q).toMatchObject({
      volumetricWeightG: 1800,
      chargeableWeightG: 2000,
      freightPaise: 17000,
      fuelPaise: 1700,
      gstPaise: 3366,
      totalPaise: 22066,
    });
    expect(q.lines[0]!.label).toBe('Freight (Zone C, 2 kg)');
  });

  it('minimum chargeable weight lifts a light parcel (zone A, min 1 kg)', () => {
    // max(200, 0, 1000) = 1000 > 500: steps = 1 → 1000 g; freight 3000 + 2500 = 5500
    // fuel 550; GST 18 % × 6050 = 1089; total 7139
    const q = ok(
      calculateRate(
        { ...TERMS, minChargeableG: 1000 },
        { zone: 'A', mode: 'surface', deadWeightG: 200, paymentMode: 'prepaid' },
      ),
    );
    expect(q).toMatchObject({
      chargeableWeightG: 1000,
      freightPaise: 5500,
      fuelPaise: 550,
      gstPaise: 1089,
      totalPaise: 7139,
    });
  });

  it('RTO half: half of (freight + fuel + GST), COD fee excluded', () => {
    // zone A 500 g COD ₹1000: freight 3000, fuel 300, RTO same = 3300 + 594 = 3894 → half 1947
    const q = ok(
      calculateRate(
        { ...TERMS, rtoRule: 'half' },
        {
          zone: 'A',
          mode: 'surface',
          deadWeightG: 500,
          paymentMode: 'cod',
          codAmountPaise: 100000,
        },
      ),
    );
    expect(q.rtoPaise).toBe(1947);
  });

  it('RTO fixed: fixed + GST', () => {
    // 5000 + 18 % (900) = 5900
    const q = ok(
      calculateRate(
        { ...TERMS, rtoRule: 'fixed', rtoFixedPaise: 5000 },
        { zone: 'B', mode: 'surface', deadWeightG: 500, paymentMode: 'prepaid' },
      ),
    );
    expect(q.rtoPaise).toBe(5900);
  });

  it('no reverse charge when the card has none; no fuel/GST lines at 0 %', () => {
    const q = ok(
      calculateRate(
        { ...TERMS, reversePickupPaise: 0, fuelSurchargePct: 0, gstPct: 0 },
        { zone: 'A', mode: 'surface', deadWeightG: 100, paymentMode: 'prepaid' },
      ),
    );
    expect(q.reversePaise).toBe(0);
    expect(q.totalPaise).toBe(3000);
    expect(q.lines).toEqual([{ label: 'Freight (Zone A, 0.5 kg)', paise: 3000 }]);
  });

  it('mode and zone match case-insensitively', () => {
    const q = calculateRate(TERMS, {
      zone: 'a',
      mode: 'Surface',
      deadWeightG: 100,
      paymentMode: 'prepaid',
    });
    expect(q.ok).toBe(true);
  });
});

describe('calculateRate — refusals in plain words', () => {
  it('no slab for the zone/mode', () => {
    expect(
      calculateRate(TERMS, { zone: 'C', mode: 'air', deadWeightG: 500, paymentMode: 'prepaid' }),
    ).toEqual({
      ok: false,
      reason: 'This rate card has no rates for zone C by air.',
    });
  });

  it('invalid weight', () => {
    const neg = calculateRate(TERMS, {
      zone: 'A',
      mode: 'surface',
      deadWeightG: -1,
      paymentMode: 'prepaid',
    });
    expect(neg.ok).toBe(false);
    const zero = calculateRate(TERMS, {
      zone: 'A',
      mode: 'surface',
      deadWeightG: 0,
      paymentMode: 'prepaid',
    });
    expect(zero).toEqual({ ok: false, reason: 'Weight must be more than 0 g.' });
    const nan = calculateRate(TERMS, {
      zone: 'A',
      mode: 'surface',
      deadWeightG: Number.NaN,
      paymentMode: 'prepaid',
    });
    expect(nan.ok).toBe(false);
  });

  it('partial dimensions', () => {
    const q = calculateRate(TERMS, {
      zone: 'A',
      mode: 'surface',
      deadWeightG: 500,
      lengthCm: 10,
      paymentMode: 'prepaid',
    });
    expect(q).toEqual({
      ok: false,
      reason: 'Give length, width and height together, or none of them.',
    });
  });

  it('above the last slab with no additional charge', () => {
    const terms = {
      ...TERMS,
      slabs: [{ ...SLABS[0]!, additionalPerG: null, additionalChargePaise: null }],
    };
    const q = calculateRate(terms, {
      zone: 'A',
      mode: 'surface',
      deadWeightG: 900,
      paymentMode: 'prepaid',
    });
    expect(q.ok).toBe(false);
    if (!q.ok) expect(q.reason).toContain('above the last slab');
  });

  it('weight falling in a gap', () => {
    const terms = {
      ...TERMS,
      slabs: [slab('A', 0, 500, 3000, null, 1), slab('A', 1001, 2000, 6000, 2500, 1)],
    };
    const q = calculateRate(terms, {
      zone: 'A',
      mode: 'surface',
      deadWeightG: 700,
      paymentMode: 'prepaid',
    });
    expect(q.ok).toBe(false);
  });
});

describe('validateSlabs', () => {
  it('accepts a clean grid (shared and inclusive boundaries)', () => {
    expect(validateSlabs(SLABS)).toEqual([]);
    expect(
      validateSlabs([slab('A', 0, 500, 3000, null, 1), slab('A', 501, 1000, 5000, 2000, 1)]),
    ).toEqual([]);
  });

  it('reports overlaps', () => {
    const out = validateSlabs([
      slab('A', 0, 500, 3000, null, 1),
      slab('A', 400, 1000, 5000, 2000, 1),
    ]);
    expect(out).toEqual(['surface zone A: slabs 0–500 g and 400–1000 g overlap.']);
  });

  it('reports gaps', () => {
    const out = validateSlabs([
      slab('A', 0, 500, 3000, null, 1),
      slab('A', 1000, 2000, 5000, 2000, 1),
    ]);
    expect(out).toEqual(['surface zone A: gap between 500 g and 1000 g.']);
  });

  it('reports zones missing for a mode', () => {
    const air: RateSlab = { ...slab('A', 0, 500, 6000, 5000, 1), mode: 'air' };
    const out = validateSlabs([...SLABS, air]);
    expect(out).toEqual(['air: no slabs for zones B, C, D, E.']);
  });

  it('reports a last slab with no additional charge and inverted bounds', () => {
    const out = validateSlabs([
      slab('A', 0, 500, 3000, null, 1),
      slab('B', 600, 500, 3000, 2000, 1),
    ]);
    expect(out).toContain(
      'surface zone A: no additional-weight charge after 500 g, so heavier parcels cannot be priced.',
    );
    expect(out).toContain('surface zone B: slab 600–500 g must end after it starts.');
  });
});
