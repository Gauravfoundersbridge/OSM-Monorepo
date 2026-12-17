import { daysInMonth } from '../ledger/fiscal-calendar';
import { addDays } from './report-period';

/**
 * When a scheduled report goes out (pure). Weekly on a weekday (1 = Monday … 7 = Sunday)
 * or monthly on a day 1–28 (every month has it). The period comes from the schedule's
 * preset, resolved on the run day, so "last month" on the 1st is always the month just
 * closed. Custom dates are refused: the same dates every time is not a schedule.
 */

export interface ScheduleWhen {
  frequency: 'weekly' | 'monthly';
  dayOfWeek: number | null;
  dayOfMonth: number | null;
}

/** The first run day on or after `from`. */
export function nextRunOn(from: string, when: ScheduleWhen): string {
  if (when.frequency === 'weekly') {
    const weekday = ((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    return addDays(from, ((when.dayOfWeek ?? 1) - weekday + 7) % 7);
  }
  const day = when.dayOfMonth ?? 1;
  const [y, m, d] = from.split('-').map(Number);
  if (d <= day) return `${from.slice(0, 8)}${String(day).padStart(2, '0')}`;
  const year = m === 12 ? y + 1 : y;
  const month = m === 12 ? 1 : m + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, daysInMonth(year, month))).padStart(2, '0')}`;
}

export function scheduleProblems(input: {
  frequency: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  recipients: string[];
  params: Record<string, string>;
}): string[] {
  const problems: string[] = [];
  if (
    input.frequency === 'weekly' &&
    !(Number(input.dayOfWeek) >= 1 && Number(input.dayOfWeek) <= 7)
  )
    problems.push('Choose the weekday it goes out');
  if (
    input.frequency === 'monthly' &&
    !(Number(input.dayOfMonth) >= 1 && Number(input.dayOfMonth) <= 28)
  )
    problems.push('Choose a day of the month from 1 to 28');
  const emails = input.recipients.map((r) => r.trim()).filter(Boolean);
  if (!emails.length) problems.push('Add at least one email address');
  if (emails.length > 10) problems.push('At most 10 email addresses');
  for (const e of emails)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) problems.push(`"${e}" is not an email address`);
  if (
    input.params.preset === 'custom' ||
    (!input.params.preset && (input.params.from || input.params.to))
  )
    problems.push(
      'A scheduled report needs a moving period (for example last month or this quarter), not fixed dates',
    );
  return problems;
}
