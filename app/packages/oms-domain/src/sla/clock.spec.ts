import {
  addBusinessHours,
  computeOrderSla,
  cutoffsForCourier,
  DEFAULT_CALENDAR,
  LocationCalendar,
  localDate,
  nextCutoff,
  pickSlaDefinition,
  SlaDefinitionLike,
  zonedTime,
} from './clock';

/** IST wall time → instant (IST is UTC+05:30, no DST). */
const ist = (s: string) => new Date(`${s}+05:30`);

// 2026-12-14 is a Monday; 2026-12-19 Saturday; 2026-12-20 Sunday; 2026-12-25 Friday (holiday).
const calendar: LocationCalendar = { ...DEFAULT_CALENDAR, holidays: ['2026-12-25', '2026-12-16'] };
const cutoffs = [{ cutoffTime: '14:00', days: [1, 2, 3, 4, 5, 6] }];

describe('timezone helpers', () => {
  it('reads and builds IST wall times', () => {
    expect(zonedTime('2026-12-14', 9 * 60, 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-14T03:30:00.000Z',
    );
    expect(localDate(new Date('2026-12-14T19:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-15');
  });

  it('handles a DST timezone', () => {
    // New York: 2026-03-08 springs forward (EST -5 → EDT -4).
    expect(zonedTime('2026-03-09', 9 * 60, 'America/New_York').toISOString()).toBe(
      '2026-03-09T13:00:00.000Z',
    );
    expect(zonedTime('2026-03-06', 9 * 60, 'America/New_York').toISOString()).toBe(
      '2026-03-06T14:00:00.000Z',
    );
  });
});

describe('addBusinessHours', () => {
  it('adds within the same day', () => {
    expect(addBusinessHours(ist('2026-12-14T10:00:00'), 3, calendar)).toEqual(
      ist('2026-12-14T13:00:00'),
    );
  });

  it('carries over the night', () => {
    // 2 h left Monday (17–19), 3 h more from Tuesday 09:00.
    expect(addBusinessHours(ist('2026-12-14T17:00:00'), 5, calendar)).toEqual(
      ist('2026-12-15T12:00:00'),
    );
  });

  it('starts at opening when created at night', () => {
    expect(addBusinessHours(ist('2026-12-14T23:30:00'), 1, calendar)).toEqual(
      ist('2026-12-15T10:00:00'),
    );
  });

  it('skips Sunday', () => {
    expect(addBusinessHours(ist('2026-12-19T18:00:00'), 2, calendar)).toEqual(
      ist('2026-12-21T10:00:00'),
    );
  });

  it('skips holidays', () => {
    // Tuesday 18:00 + 2 h: 1 h Tuesday, Wednesday 16th is a holiday, 1 h Thursday.
    expect(addBusinessHours(ist('2026-12-15T18:00:00'), 2, calendar)).toEqual(
      ist('2026-12-17T10:00:00'),
    );
  });

  it('counts 24 business hours as 2.4 working days', () => {
    expect(addBusinessHours(ist('2026-12-17T09:00:00'), 24, calendar)).toEqual(
      ist('2026-12-19T13:00:00'),
    );
  });

  it('round the clock calendar is plain addition', () => {
    const open = { ...calendar, businessHours: null, holidays: [] };
    expect(addBusinessHours(ist('2026-12-19T18:00:00'), 30, open)).toEqual(
      ist('2026-12-21T00:00:00'),
    );
  });
});

describe('nextCutoff', () => {
  it('same day before the cut-off', () => {
    expect(nextCutoff(ist('2026-12-14T11:00:00'), cutoffs, calendar)).toEqual(
      ist('2026-12-14T14:00:00'),
    );
  });

  it('next day after the cut-off', () => {
    expect(nextCutoff(ist('2026-12-14T14:00:00'), cutoffs, calendar)).toEqual(
      ist('2026-12-15T14:00:00'),
    );
  });

  it('skips a holiday', () => {
    expect(nextCutoff(ist('2026-12-15T15:00:00'), cutoffs, calendar)).toEqual(
      ist('2026-12-17T14:00:00'),
    );
  });

  it('skips Sunday', () => {
    expect(nextCutoff(ist('2026-12-19T16:00:00'), cutoffs, calendar)).toEqual(
      ist('2026-12-21T14:00:00'),
    );
  });

  it('picks the earliest of several cut-offs on a day', () => {
    const two = [...cutoffs, { cutoffTime: '16:00', days: [1, 2, 3, 4, 5] }];
    expect(nextCutoff(ist('2026-12-14T15:00:00'), two, calendar)).toEqual(
      ist('2026-12-14T16:00:00'),
    );
  });

  it('null without cut-offs', () => {
    expect(nextCutoff(ist('2026-12-14T11:00:00'), [], calendar)).toBeNull();
  });
});

describe('computeOrderSla', () => {
  it('process_by only until confirmed', () => {
    const sla = computeOrderSla({
      orderDate: ist('2026-12-14T18:00:00'),
      confirmedAt: null,
      confirmHours: 24,
      calendar,
      cutoffs,
      tatDays: 3,
    });
    // 1 h Monday, Tuesday 10 h, Wednesday holiday, Thursday 10 h, Friday 3 h.
    expect(sla.processBy).toEqual(ist('2026-12-18T12:00:00'));
    expect(sla.shipBy).toBeNull();
    expect(sla.promisedDeliveryDate).toBeNull();
  });

  it('ship_by is the next cut-off after confirmation and the promise adds TAT', () => {
    const sla = computeOrderSla({
      orderDate: ist('2026-12-14T08:00:00'),
      confirmedAt: ist('2026-12-14T10:00:00'),
      confirmHours: 24,
      calendar,
      cutoffs,
      tatDays: 3,
    });
    expect(sla.shipBy).toEqual(ist('2026-12-14T14:00:00'));
    expect(sla.promisedDeliveryDate).toBe('2026-12-17');
  });

  it('ship_by is the latest cut-off within the ship SLA', () => {
    const sla = computeOrderSla({
      orderDate: ist('2026-12-14T08:00:00'),
      confirmedAt: ist('2026-12-14T10:00:00'),
      confirmHours: 24,
      shipHours: 24,
      calendar,
      cutoffs,
      tatDays: 2,
      promiseBufferDays: 1,
    });
    // Deadline: Monday 10:00 + 24 business h = Thursday 14:00 (Wednesday holiday) → that cut-off.
    expect(sla.shipBy).toEqual(ist('2026-12-17T14:00:00'));
    expect(sla.promisedDeliveryDate).toBe('2026-12-20');
  });

  it('confirmed after the last cut-off of the SLA window rolls to the next cut-off', () => {
    const sla = computeOrderSla({
      orderDate: ist('2026-12-19T15:00:00'),
      confirmedAt: ist('2026-12-19T15:00:00'),
      confirmHours: 1,
      shipHours: 1,
      calendar,
      cutoffs,
      tatDays: null,
    });
    expect(sla.shipBy).toEqual(ist('2026-12-21T14:00:00'));
    expect(sla.promisedDeliveryDate).toBeNull();
  });

  it('without cut-offs ship_by is confirmation + ship SLA', () => {
    const sla = computeOrderSla({
      orderDate: ist('2026-12-14T08:00:00'),
      confirmedAt: ist('2026-12-14T10:00:00'),
      confirmHours: 24,
      confirmBusinessHoursOnly: false,
      shipHours: 48,
      shipBusinessHoursOnly: false,
      calendar,
      cutoffs: [],
      tatDays: 4,
    });
    expect(sla.processBy).toEqual(ist('2026-12-15T08:00:00'));
    expect(sla.shipBy).toEqual(ist('2026-12-16T10:00:00'));
    expect(sla.promisedDeliveryDate).toBe('2026-12-20');
  });
});

describe('pickSlaDefinition', () => {
  const def = (channel: string | null, locationId: string | null, hours: number) =>
    ({ channel, locationId, kind: 'ship', hours, businessHoursOnly: true }) as SlaDefinitionLike;
  const defs = [
    def(null, null, 72),
    def(null, 'L1', 60),
    def('amazon', null, 24),
    def('amazon', 'L1', 12),
  ];

  it('most specific wins', () => {
    expect(
      pickSlaDefinition(defs, { kind: 'ship', channel: 'amazon', locationId: 'L1' })?.hours,
    ).toBe(12);
    expect(
      pickSlaDefinition(defs, { kind: 'ship', channel: 'amazon', locationId: 'L2' })?.hours,
    ).toBe(24);
    expect(
      pickSlaDefinition(defs, { kind: 'ship', channel: 'manual', locationId: 'L1' })?.hours,
    ).toBe(60);
    expect(
      pickSlaDefinition(defs, { kind: 'ship', channel: 'manual', locationId: null })?.hours,
    ).toBe(72);
  });

  it('null when nothing matches the kind', () => {
    expect(
      pickSlaDefinition(defs, { kind: 'confirm', channel: 'amazon', locationId: 'L1' }),
    ).toBeNull();
  });
});

describe('cutoffsForCourier', () => {
  const rows = [
    { courierAccountId: null, cutoffTime: '14:00', days: [1] },
    { courierAccountId: 'dlv', cutoffTime: '16:00', days: [1] },
  ];
  it("uses the courier's own cut-offs, else the generic ones", () => {
    expect(cutoffsForCourier(rows, 'dlv').map((c) => c.cutoffTime)).toEqual(['16:00']);
    expect(cutoffsForCourier(rows, 'other').map((c) => c.cutoffTime)).toEqual(['14:00']);
    expect(cutoffsForCourier(rows, null).map((c) => c.cutoffTime)).toEqual(['14:00']);
  });
});
