import { assertIsoDate, daysInMonth } from '../ledger/fiscal-calendar';

/** Zoho Books "Repeat Every" choices. */
export enum Frequency {
  Daily = 'daily',
  Weekly = 'weekly',
  Monthly = 'monthly',
  Quarterly = 'quarterly',
  HalfYearly = 'half_yearly',
  Yearly = 'yearly',
}

const MONTHS: Partial<Record<Frequency, number>> = {
  [Frequency.Monthly]: 1,
  [Frequency.Quarterly]: 3,
  [Frequency.HalfYearly]: 6,
  [Frequency.Yearly]: 12,
};

/**
 * The n-th date of a schedule (n = 0 is the start date). Always computed from the start
 * date, so a schedule anchored on the 31st gives 28/29 Feb and returns to the 31st in
 * March instead of drifting to the 28th for ever.
 */
export function occurrence(start: string, frequency: Frequency, every: number, n: number): string {
  assertIsoDate(start, 'start');
  if (!Number.isInteger(every) || every < 1)
    throw new RangeError('every must be a positive whole number');
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a whole number >= 0');
  const [y, m, d] = start.split('-').map(Number);
  const months = MONTHS[frequency];
  if (months) {
    const total = m - 1 + months * every * n;
    const year = y + Math.floor(total / 12);
    const month = (total % 12) + 1;
    const day = Math.min(d, daysInMonth(year, month));
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const days = (frequency === Frequency.Weekly ? 7 : 1) * every * n;
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Next date to run after `runsDone` runs, or null when the schedule has ended. */
export function nextRun(
  start: string,
  frequency: Frequency,
  every: number,
  runsDone: number,
  end: string | null,
): string | null {
  const next = occurrence(start, frequency, every, runsDone);
  return end && next > end ? null : next;
}
