import { Frequency, nextRun, occurrence } from './recurrence';

describe('recurrence', () => {
  it('repeats monthly from the start date without drifting after short months', () => {
    const dates = [0, 1, 2, 3].map((n) => occurrence('2026-01-31', Frequency.Monthly, 1, n));
    expect(dates).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(occurrence('2027-12-31', Frequency.Monthly, 2, 1)).toBe('2028-02-29');
  });

  it('handles days, weeks, quarters, half-years and years', () => {
    expect(occurrence('2026-12-30', Frequency.Daily, 3, 1)).toBe('2027-01-02');
    expect(occurrence('2026-04-01', Frequency.Weekly, 2, 3)).toBe('2026-05-13');
    expect(occurrence('2026-04-30', Frequency.Quarterly, 1, 3)).toBe('2027-01-30');
    expect(occurrence('2026-08-31', Frequency.HalfYearly, 1, 1)).toBe('2027-02-28');
    expect(occurrence('2028-02-29', Frequency.Yearly, 1, 1)).toBe('2029-02-28');
  });

  it('ends after the end date', () => {
    expect(nextRun('2026-04-01', Frequency.Monthly, 1, 2, '2026-06-01')).toBe('2026-06-01');
    expect(nextRun('2026-04-01', Frequency.Monthly, 1, 3, '2026-06-01')).toBeNull();
    expect(nextRun('2026-04-01', Frequency.Monthly, 1, 3, null)).toBe('2026-07-01');
  });

  it('rejects bad input', () => {
    expect(() => occurrence('2026-02-30', Frequency.Monthly, 1, 0)).toThrow();
    expect(() => occurrence('2026-02-01', Frequency.Monthly, 0, 0)).toThrow();
  });
});
