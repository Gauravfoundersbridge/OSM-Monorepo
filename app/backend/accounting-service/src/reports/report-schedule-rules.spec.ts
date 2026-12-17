import { nextRunOn, scheduleProblems } from './report-schedule-rules';

describe('report schedules', () => {
  it('finds the next weekday or day of the month', () => {
    // 2026-12-17 is a Thursday (4).
    expect(nextRunOn('2026-12-17', { frequency: 'weekly', dayOfWeek: 1, dayOfMonth: null })).toBe(
      '2026-12-21',
    );
    expect(nextRunOn('2026-12-17', { frequency: 'weekly', dayOfWeek: 4, dayOfMonth: null })).toBe(
      '2026-12-17',
    );
    expect(nextRunOn('2026-12-17', { frequency: 'weekly', dayOfWeek: 7, dayOfMonth: null })).toBe(
      '2026-12-20',
    );
    expect(nextRunOn('2026-12-17', { frequency: 'monthly', dayOfWeek: null, dayOfMonth: 1 })).toBe(
      '2027-01-01',
    );
    expect(nextRunOn('2026-12-17', { frequency: 'monthly', dayOfWeek: null, dayOfMonth: 20 })).toBe(
      '2026-12-20',
    );
    expect(nextRunOn('2027-01-29', { frequency: 'monthly', dayOfWeek: null, dayOfMonth: 28 })).toBe(
      '2027-02-28',
    );
  });

  it('refuses fixed dates, bad days and bad addresses', () => {
    expect(
      scheduleProblems({
        frequency: 'monthly',
        dayOfMonth: 1,
        recipients: ['ca@firm.in'],
        params: { preset: 'last_month' },
      }),
    ).toEqual([]);
    expect(
      scheduleProblems({
        frequency: 'weekly',
        dayOfWeek: 9,
        recipients: ['not-an-email', ' '],
        params: { from: '2026-11-01', to: '2026-11-30' },
      }),
    ).toEqual([
      'Choose the weekday it goes out',
      '"not-an-email" is not an email address',
      'A scheduled report needs a moving period (for example last month or this quarter), not fixed dates',
    ]);
    expect(
      scheduleProblems({ frequency: 'monthly', dayOfMonth: 31, recipients: [], params: {} }),
    ).toEqual(['Choose a day of the month from 1 to 28', 'Add at least one email address']);
  });
});
