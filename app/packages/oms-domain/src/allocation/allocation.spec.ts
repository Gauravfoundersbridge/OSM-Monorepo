import {
  orderBucket,
  weightedOrder,
  AllocationFacts,
  DecisionCandidate,
  RuleLike,
  applyOutcome,
  matchRule,
  pickRule,
  validateRule,
} from './rules';
import {
  DEFAULT_BALANCED_WEIGHTS,
  blendRate,
  laneStats,
  scoreCouriers,
  AllocationStrategy,
} from './score';
import { distanceClass, LocationCandidateInput, rankLocations } from './locations';
import { chargeableWeightG, declaredWeightG } from './weight';
import { autoSplitGroups, prorate, validateSplit } from './split';

const facts = (over: Partial<AllocationFacts> = {}): AllocationFacts => ({
  channel: 'shopify',
  paymentMode: 'cod',
  orderValuePaise: 250_000,
  weightG: 800,
  destination: { state: 'Assam', zone: 'north_east', pincode: '781001' },
  skuCodes: ['TSHIRT-BLK-M'],
  locationId: 'loc-1',
  priority: false,
  b2b: false,
  ...over,
});

const rule = (over: Partial<RuleLike>): RuleLike => ({
  id: 'r',
  name: 'r',
  priority: 1,
  isActive: true,
  version: 1,
  conditions: {},
  outcome: { kind: 'strategy', strategy: 'balanced' },
  ...over,
});

describe('matchRule', () => {
  it('empty conditions match everything', () => {
    expect(matchRule({}, facts())).toBe(true);
  });

  it('ANDs the present conditions; lists match any value, case-insensitively', () => {
    const conditions = {
      channels: ['Shopify', 'amazon'],
      paymentModes: ['cod' as const],
      orderValuePaise: { min: 200_000 },
      destination: { zones: ['NORTH_EAST'] },
    };
    expect(matchRule(conditions, facts())).toBe(true);
    expect(matchRule(conditions, facts({ paymentMode: 'prepaid' }))).toBe(false);
    expect(matchRule(conditions, facts({ orderValuePaise: 199_999 }))).toBe(false);
    expect(matchRule(conditions, facts({ channel: 'flipkart' }))).toBe(false);
  });

  it('checks ranges inclusively, pincode prefixes, SKUs, location and flags', () => {
    expect(matchRule({ weightG: { min: 500, max: 800 } }, facts())).toBe(true);
    expect(matchRule({ weightG: { max: 799 } }, facts())).toBe(false);
    expect(matchRule({ destination: { pincodePrefixes: ['78'] } }, facts())).toBe(true);
    expect(matchRule({ destination: { pincodes: ['110001'] } }, facts())).toBe(false);
    expect(matchRule({ skuCodes: ['tshirt-blk-m', 'X'] }, facts())).toBe(true);
    expect(matchRule({ skuCodes: ['MUG'] }, facts())).toBe(false);
    expect(matchRule({ locationIds: ['loc-2'] }, facts())).toBe(false);
    expect(matchRule({ locationIds: ['loc-1'] }, facts({ locationId: null }))).toBe(false);
    expect(matchRule({ b2b: true }, facts())).toBe(false);
    expect(matchRule({ b2b: true }, facts({ b2b: true }))).toBe(true);
    expect(matchRule({ priority: false }, facts())).toBe(true);
  });
});

describe('pickRule', () => {
  const rules = [
    rule({ id: 'b2b', priority: 1, conditions: { b2b: true } }),
    rule({ id: 'cod', priority: 3, conditions: { paymentModes: ['cod'] } }),
    rule({ id: 'ne', priority: 2, conditions: { destination: { zones: ['north_east'] } } }),
    rule({ id: 'off', priority: 0, isActive: false }),
    rule({ id: 'deleted', priority: null }),
  ];

  it('first active match by priority wins (top to bottom)', () => {
    expect(pickRule(rules, facts())?.id).toBe('ne');
    expect(pickRule(rules, facts({ b2b: true }))?.id).toBe('b2b');
  });

  it('falls through to the next rule, then to none', () => {
    const south = facts({ destination: { state: 'Karnataka', zone: 'south', pincode: '560001' } });
    expect(pickRule(rules, south)?.id).toBe('cod');
    expect(pickRule(rules, { ...south, paymentMode: 'prepaid' })).toBeNull();
  });
});

describe('validateRule', () => {
  it('accepts the three outcome kinds', () => {
    expect(validateRule({}, { kind: 'courier', courierAccountId: 'a', mode: 'surface' })).toEqual(
      [],
    );
    expect(
      validateRule({}, { kind: 'priority_list', couriers: [{ courierAccountId: 'a' }] }),
    ).toEqual([]);
    expect(validateRule({}, { kind: 'strategy', strategy: 'fastest', block: ['a'] })).toEqual([]);
  });

  it('explains bad conditions and outcomes in plain words', () => {
    expect(
      validateRule(
        { paymentModes: ['upi'], orderValuePaise: { min: 10, max: 5 } },
        { kind: 'strategy', strategy: 'random' },
      ),
    ).toEqual([
      'conditions.paymentModes can hold cod and prepaid only.',
      'conditions.orderValuePaise.min is above conditions.orderValuePaise.max.',
      'outcome.strategy must be one of cheapest, fastest, best_performance, balanced.',
    ]);
    expect(validateRule({}, { kind: 'priority_list', couriers: [] })).toEqual([
      'outcome.couriers must list at least one courier account.',
    ]);
    expect(validateRule({}, null)).toEqual(['outcome is required.']);
  });
});

describe('lane stats and blending', () => {
  it('blends own rates with the prior below 30 shipments', () => {
    expect(blendRate(1, 0, 0.9)).toBeCloseTo(0.9);
    expect(blendRate(0.5, 10, 0.9)).toBeCloseTo((10 * 0.5 + 30 * 0.9) / 40);
    expect(blendRate(0.5, 30, 0.9)).toBe(0.5);
  });

  it('uses the prior when the lane has no history', () => {
    expect(laneStats(null)).toEqual({
      shipments: 0,
      deliveredRate: 0.9,
      rtoRate: 0.08,
      usedPrior: true,
    });
    expect(laneStats({ shipments: 40, delivered: 30, rto: 4 })).toEqual({
      shipments: 40,
      deliveredRate: 0.75,
      rtoRate: 0.1,
      usedPrior: false,
    });
  });
});

const cand = (
  key: string,
  costPaise: number | null,
  tatDays: number | null,
  deliveredRate = 0.9,
  rtoRate = 0.08,
  eligible = true,
): DecisionCandidate => ({
  key,
  courierAccountId: key.split(':')[0],
  mode: key.split(':')[1] ?? 'surface',
  label: key.split(':')[0],
  eligible,
  costPaise,
  tatDays,
  lane: { shipments: 50, deliveredRate, rtoRate, usedPrior: false },
});

describe('scoreCouriers', () => {
  const list = [
    cand('cheap:surface', 5000, 6, 0.85, 0.1),
    cand('fast:air', 15000, 2, 0.95, 0.02),
    cand('mid:surface', 8000, 4, 0.92, 0.05),
    cand('down:surface', 4000, 3, 0.9, 0.08, false),
  ];

  it('balanced: min-max normalised cost and TAT plus lane terms; ineligible unscored', () => {
    const scored = scoreCouriers(list, DEFAULT_BALANCED_WEIGHTS);
    const by = Object.fromEntries(scored.map((s) => [s.candidate.key, s]));
    // cheap: 0.4·0 + 0.3·1 + 0.2·0.15 + 0.1·0.1 = 0.34
    expect(by['cheap:surface'].score).toBeCloseTo(0.34, 4);
    // fast: 0.4·1 + 0.3·0 + 0.2·0.05 + 0.1·0.02 = 0.412
    expect(by['fast:air'].score).toBeCloseTo(0.412, 4);
    // mid: 0.4·0.3 + 0.3·0.5 + 0.2·0.08 + 0.1·0.05 = 0.291
    expect(by['mid:surface'].score).toBeCloseTo(0.291, 4);
    expect(by['down:surface']).toMatchObject({ score: null, rank: null });
    expect(by['mid:surface'].rank).toBe(1);
    expect(by['cheap:surface'].rank).toBe(2);
    expect(by['fast:air'].rank).toBe(3);
  });

  it.each<[AllocationStrategy, string]>([
    ['cheapest', 'cheap:surface'],
    ['fastest', 'fast:air'],
    ['best_performance', 'fast:air'],
    ['balanced', 'mid:surface'],
  ])('%s ranks %s first', (strategy, first) => {
    const top = scoreCouriers(list, DEFAULT_BALANCED_WEIGHTS, strategy).find((s) => s.rank === 1);
    expect(top?.candidate.key).toBe(first);
  });

  it('breaks single-term ties by the balanced score', () => {
    const tie = [cand('a:surface', 5000, 4, 0.8, 0.2), cand('b:surface', 5000, 4, 0.95, 0.02)];
    const top = scoreCouriers(tie, DEFAULT_BALANCED_WEIGHTS, 'cheapest').find((s) => s.rank === 1);
    expect(top?.candidate.key).toBe('b:surface');
  });

  it('a single eligible candidate normalises to 0 and ranks first', () => {
    const [only] = scoreCouriers([cand('x:surface', 9000, 5)]);
    expect(only.rank).toBe(1);
    expect(only.score).toBeCloseTo(0.2 * 0.1 + 0.1 * 0.08, 4);
  });
});

describe('applyOutcome', () => {
  const list = [
    cand('cheap:surface', 5000, 6, 0.85, 0.1),
    cand('fast:air', 15000, 2, 0.95, 0.02),
    cand('mid:surface', 8000, 4, 0.92, 0.05),
    cand('down:surface', 4000, 3, 0.9, 0.08, false),
  ];
  const rescore = (c: DecisionCandidate[], s: AllocationStrategy) =>
    scoreCouriers(c, DEFAULT_BALANCED_WEIGHTS, s);
  const scored = rescore(list, 'balanced');

  it('no rule → balanced default with the reason', () => {
    const d = applyOutcome(null, scored, rescore);
    expect(d.chosen?.candidate.key).toBe('mid:surface');
    expect(d.ruleApplied).toBe(false);
    expect(d.reasons[0]).toBe('No rule matched.');
    expect(d.reasons[1]).toMatch(/^Best balanced score: mid surface \(₹80, 4 days\)$/);
  });

  it('priority list: first usable courier wins, skipping unserviceable ones (ClickPost)', () => {
    const d = applyOutcome(
      {
        name: 'COD high value',
        outcome: {
          kind: 'priority_list',
          couriers: [{ courierAccountId: 'down' }, { courierAccountId: 'fast' }],
        },
      },
      scored,
      rescore,
    );
    expect(d.chosen?.candidate.key).toBe('fast:air');
    expect(d.strategy).toBe('rule_priority_list');
    expect(d.reasons).toEqual(["Rule 'COD high value' → fast air"]);
  });

  it('courier outcome that cannot serve falls through to the default', () => {
    const d = applyOutcome(
      { name: 'B2B', outcome: { kind: 'courier', courierAccountId: 'down', mode: 'surface' } },
      scored,
      rescore,
    );
    expect(d.ruleApplied).toBe(false);
    expect(d.chosen?.candidate.key).toBe('mid:surface');
    expect(d.reasons[0]).toMatch(/none of its couriers/);
  });

  it('strategy with block list re-ranks the allowed couriers', () => {
    const d = applyOutcome(
      { name: 'NE air', outcome: { kind: 'strategy', strategy: 'fastest', block: ['fast'] } },
      scored,
      rescore,
    );
    expect(d.chosen?.candidate.key).toBe('mid:surface');
    expect([...d.blocked]).toEqual(['fast:air']);
    expect(d.ranked.find((s) => s.candidate.key === 'fast:air')?.rank).toBeNull();
    expect(d.strategy).toBe('fastest');
  });

  it('strategy with allow list keeps only those couriers', () => {
    const d = applyOutcome(
      {
        name: 'Cheap only',
        outcome: { kind: 'strategy', strategy: 'cheapest', allow: ['fast', 'mid'] },
      },
      scored,
      rescore,
    );
    expect(d.chosen?.candidate.key).toBe('mid:surface');
    expect(d.blocked.has('cheap:surface')).toBe(true);
  });
});

describe('rankLocations', () => {
  const loc = (over: Partial<LocationCandidateInput>): LocationCandidateInput => ({
    locationId: 'x',
    fullStock: true,
    anyStock: true,
    channelAllowed: true,
    channelPriority: null,
    locationPriority: 100,
    distanceClass: 'other',
    stockDepth: 10,
    ...over,
  });

  it('full stock first, then channel priority, location priority, distance, depth', () => {
    const ranked = rankLocations([
      loc({ locationId: 'partial', fullStock: false, distanceClass: 'same_prefix' }),
      loc({ locationId: 'far-deep', stockDepth: 99 }),
      loc({ locationId: 'near', distanceClass: 'same_state' }),
      loc({ locationId: 'prio', locationPriority: 10 }),
      loc({ locationId: 'channel', channelPriority: 1 }),
      loc({ locationId: 'blocked', channelAllowed: false, distanceClass: 'same_prefix' }),
    ]);
    expect(ranked.map((r) => r.candidate.locationId)).toEqual([
      'channel',
      'prio',
      'near',
      'far-deep',
      'partial',
      'blocked',
    ]);
    expect(ranked.find((r) => r.candidate.locationId === 'partial')?.eligible).toBe(false);
    expect(ranked.find((r) => r.candidate.locationId === 'blocked')?.eligible).toBe(false);
  });

  it('any-stock locations are eligible when split is allowed', () => {
    const ranked = rankLocations(
      [
        loc({ locationId: 'p', fullStock: false }),
        loc({ locationId: 'none', fullStock: false, anyStock: false }),
      ],
      { splitAllowed: true },
    );
    expect(ranked.map((r) => [r.candidate.locationId, r.eligible])).toEqual([
      ['p', true],
      ['none', false],
    ]);
  });

  it('distance classes', () => {
    const blr = { pincode: '560100', state: 'Karnataka' };
    expect(distanceClass(blr, { pincode: '560025', state: 'Karnataka' })).toBe('same_prefix');
    expect(distanceClass(blr, { pincode: '570001', state: 'karnataka' })).toBe('same_state');
    expect(distanceClass(blr, { pincode: '400053', state: 'Maharashtra' })).toBe('other');
  });
});

describe('weights', () => {
  it('chargeable = max(actual, volumetric) rounded up to the slab', () => {
    expect(chargeableWeightG(720)).toBe(1000);
    expect(chargeableWeightG(400, { lengthCm: 30, widthCm: 20, heightCm: 10 })).toBe(1500);
    expect(chargeableWeightG(400, { lengthCm: 30, widthCm: 20, heightCm: 10 }, 6000, 250)).toBe(
      1000,
    );
    expect(chargeableWeightG(0)).toBe(500);
  });

  it('declared weight sums SKU weights × qty plus tare, unknown units at the fallback', () => {
    expect(
      declaredWeightG(
        [
          { qty: 2, weightG: 220 },
          { qty: 1, weightG: null },
        ],
        50,
      ),
    ).toBe(990);
  });
});

describe('split', () => {
  it('prorates paise with the last part taking the rounding', () => {
    expect(prorate(1000, [1, 1, 1])).toEqual([333, 333, 334]);
    expect(prorate(99_999, [70_000, 30_000])).toEqual([69_999, 30_000]);
    expect(prorate(500, [0, 0])).toEqual([0, 500]);
    expect(prorate(1000, [3, 1]).reduce((a, b) => a + b)).toBe(1000);
  });

  it('validates that groups cover every open unit exactly once', () => {
    const lines = [
      { orderLineId: 'l1', openQty: 2 },
      { orderLineId: 'l2', openQty: 1 },
    ];
    expect(
      validateSplit(lines, [
        { lines: [{ orderLineId: 'l1', qty: 1 }] },
        {
          lines: [
            { orderLineId: 'l1', qty: 1 },
            { orderLineId: 'l2', qty: 1 },
          ],
        },
      ]),
    ).toEqual([]);
    expect(validateSplit(lines, [{ lines: [{ orderLineId: 'l1', qty: 2 }] }])).toEqual([
      'A split needs at least two groups.',
      'Line l2: 1 open unit(s) but 0 placed in groups.',
    ]);
    expect(
      validateSplit(lines, [
        {
          lines: [
            { orderLineId: 'l1', qty: 2 },
            { orderLineId: 'l2', qty: 1 },
          ],
        },
        { lines: [{ orderLineId: 'l2', qty: 1 }] },
      ]),
    ).toEqual(['Line l2: 1 open unit(s) but 2 placed in groups.']);
  });

  it('auto split: what the best location serves, then the remainder', () => {
    const lines = [
      { orderLineId: 'l1', openQty: 3 },
      { orderLineId: 'l2', openQty: 1 },
    ];
    expect(
      autoSplitGroups(
        lines,
        new Map([
          ['l1', 2],
          ['l2', 1],
        ]),
      ),
    ).toEqual([
      {
        lines: [
          { orderLineId: 'l1', qty: 2 },
          { orderLineId: 'l2', qty: 1 },
        ],
      },
      { lines: [{ orderLineId: 'l1', qty: 1 }] },
    ]);
    expect(autoSplitGroups(lines, new Map())).toBeNull();
    expect(
      autoSplitGroups(
        lines,
        new Map([
          ['l1', 5],
          ['l2', 5],
        ]),
      ),
    ).toBeNull();
  });
});

describe('weighted split (ClickPost load balancing)', () => {
  const list = [
    cand('cheap:surface', 5000, 6),
    cand('fast:air', 15000, 2),
    cand('down:surface', 4000, 3, 0.9, 0.08, false),
  ];
  const rescore = (c: DecisionCandidate[], s: AllocationStrategy) =>
    scoreCouriers(c, DEFAULT_BALANCED_WEIGHTS, s);
  const scored = rescore(list, 'balanced');
  const outcome = {
    kind: 'weighted_split' as const,
    couriers: [
      { courierAccountId: 'cheap', percent: 60 },
      { courierAccountId: 'fast', percent: 40 },
    ],
  };

  it('buckets are stable and spread close to the percents', () => {
    expect(orderBucket('order-1')).toBe(orderBucket('order-1'));
    const ids = Array.from(
      { length: 2000 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const cheap = ids.filter(
      (id) => weightedOrder(outcome.couriers, id)[0].courierAccountId === 'cheap',
    ).length;
    expect(cheap / ids.length).toBeGreaterThan(0.5);
    expect(cheap / ids.length).toBeLessThan(0.7);
  });

  it('picks the bucket courier, deterministic by order id', () => {
    const seed = Array.from({ length: 200 }, (_, i) => `o-${i}`).find(
      (id) => orderBucket(id) >= 60,
    )!;
    const d = applyOutcome({ name: 'LB', outcome }, scored, rescore, 'balanced', seed);
    expect(d.chosen?.candidate.key).toBe('fast:air');
    expect(d.strategy).toBe('rule_weighted_split');
    expect(
      applyOutcome({ name: 'LB', outcome }, scored, rescore, 'balanced', seed).chosen?.candidate
        .key,
    ).toBe('fast:air');
  });

  it('falls to the next courier when the bucket one cannot serve, then to the default', () => {
    const blocked = {
      kind: 'weighted_split' as const,
      couriers: [
        { courierAccountId: 'down', percent: 90 },
        { courierAccountId: 'fast', percent: 10 },
      ],
    };
    const seed = Array.from({ length: 200 }, (_, i) => `o-${i}`).find(
      (id) => orderBucket(id) < 90,
    )!;
    expect(
      applyOutcome({ name: 'LB', outcome: blocked }, scored, rescore, 'balanced', seed).chosen
        ?.candidate.key,
    ).toBe('fast:air');
    const none = {
      kind: 'weighted_split' as const,
      couriers: [
        { courierAccountId: 'down', percent: 50 },
        { courierAccountId: 'x', percent: 50 },
      ],
    };
    const d = applyOutcome({ name: 'LB', outcome: none }, scored, rescore, 'balanced', seed);
    expect(d.ruleApplied).toBe(false);
  });

  it('validates percents', () => {
    expect(validateRule({}, outcome)).toEqual([]);
    expect(
      validateRule(
        {},
        {
          kind: 'weighted_split',
          couriers: [
            { courierAccountId: 'a', percent: 50 },
            { courierAccountId: 'b', percent: 40 },
          ],
        },
      ),
    ).toEqual(['outcome.couriers percents must add up to 100.']);
  });
});
