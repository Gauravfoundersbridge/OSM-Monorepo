import {
  addMonths,
  comparisonPeriod,
  rangeLabel,
  resolvePeriod,
  splitRange,
} from './report-period';

describe('report periods', () => {
  const today = '2026-12-17'; // a Thursday

  it('resolves presets against today and an April fiscal year', () => {
    expect(resolvePeriod('today', today, 4)).toEqual({ from: today, to: today });
    expect(resolvePeriod('this_week', today, 4)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(resolvePeriod('this_month', today, 4)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(resolvePeriod('last_month', today, 4)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(resolvePeriod('this_quarter', today, 4)).toEqual({
      from: '2026-10-01',
      to: '2026-12-31',
    });
    expect(resolvePeriod('last_quarter', today, 4)).toEqual({
      from: '2026-07-01',
      to: '2026-09-30',
    });
    expect(resolvePeriod('this_fy', today, 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(resolvePeriod('last_fy', today, 4)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(resolvePeriod('last_month', '2027-01-05', 4)).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(resolvePeriod('this_fy', today, 1)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('checks custom dates', () => {
    expect(resolvePeriod('custom', today, 4, { from: '2026-04-01', to: '2026-04-15' })).toEqual({
      from: '2026-04-01',
      to: '2026-04-15',
    });
    expect(() =>
      resolvePeriod('custom', today, 4, { from: '2026-05-01', to: '2026-04-01' }),
    ).toThrow('from is after to');
    expect(() => resolvePeriod('custom', today, 4, {})).toThrow('needs from and to');
  });

  it('compares months with months and days with days', () => {
    expect(comparisonPeriod({ from: '2026-11-01', to: '2026-11-30' }, 'previous_period')).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(comparisonPeriod({ from: '2026-03-01', to: '2026-03-31' }, 'previous_period')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(comparisonPeriod({ from: '2026-04-01', to: '2026-06-30' }, 'previous_period')).toEqual({
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(comparisonPeriod({ from: '2026-11-10', to: '2026-11-19' }, 'previous_period')).toEqual({
      from: '2026-10-31',
      to: '2026-11-09',
    });
    expect(comparisonPeriod({ from: '2028-02-01', to: '2028-02-29' }, 'previous_year')).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    });
    expect(comparisonPeriod({ from: '2026-11-01', to: '2026-11-30' }, 'none')).toBeNull();
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });

  it('splits into months or quarters with labels', () => {
    const months = splitRange({ from: '2026-04-01', to: '2026-06-30' }, 'month', 4);
    expect(months.map((m) => m.label)).toEqual(['Apr 2026', 'May 2026', 'Jun 2026']);
    expect(months[2]).toMatchObject({ from: '2026-06-01', to: '2026-06-30', key: 'c2' });
    const quarters = splitRange({ from: '2026-04-01', to: '2027-03-31' }, 'quarter', 4);
    expect(quarters.map((q) => q.label)).toEqual([
      'Apr 2026 – Jun 2026',
      'Jul 2026 – Sep 2026',
      'Oct 2026 – Dec 2026',
      'Jan 2027 – Mar 2027',
    ]);
    const cut = splitRange({ from: '2026-04-15', to: '2026-05-10' }, 'month', 4);
    expect(cut.map((c) => c.label)).toEqual([
      '15 Apr 2026 – 30 Apr 2026',
      '1 May 2026 – 10 May 2026',
    ]);
    expect(() => splitRange({ from: '2025-01-01', to: '2026-12-31' }, 'month', 4)).toThrow(
      'At most 13 columns',
    );
    expect(rangeLabel({ from: '2026-11-30', to: '2026-11-30' })).toBe('30 Nov 2026');
  });
});
