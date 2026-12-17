import { assertIsoDate, daysInMonth, dayBefore, fiscalYearFor } from '../ledger/fiscal-calendar';

/**
 * Report periods (Spec 3 §16 "period presets"): a preset or a custom range resolved
 * against today, the comparison periods and the column split. Pure, so it can be tested
 * and reused by scheduled reports ("last month" means the month before each run).
 */

export const PERIOD_PRESETS = [
  'today',
  'this_week',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_fy',
  'last_fy',
  'custom',
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export const COMPARISONS = ['none', 'previous_period', 'previous_year'] as const;
export type Comparison = (typeof COMPARISONS)[number];

export const COLUMN_SPLITS = ['total', 'month', 'quarter'] as const;
export type ColumnSplit = (typeof COLUMN_SPLITS)[number];

export interface DateRange {
  from: string;
  to: string;
}

export interface ReportColumnPeriod extends DateRange {
  key: string;
  label: string;
}

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const parts = (date: string) => date.split('-').map(Number) as [number, number, number];

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Same day `months` months later, kept inside the month (31 Mar − 1 month = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = parts(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return iso(year, month, Math.min(d, daysInMonth(year, month)));
}

const monthStart = (date: string) => `${date.slice(0, 8)}01`;
const monthEnd = (date: string) => {
  const [y, m] = parts(date);
  return iso(y, m, daysInMonth(y, m));
};
const isMonthStart = (date: string) => date.endsWith('-01');
const isMonthEnd = (date: string) => date === monthEnd(date);

/** The fiscal quarter that holds `date` (quarters start with the fiscal year). */
function quarterOf(date: string, fyStartMonth: number): DateRange {
  const fy = fiscalYearFor(date, fyStartMonth);
  const index = fy.periods.findIndex((p) => p.start <= date && date <= p.end);
  const q = Math.floor(index / 3);
  return { from: fy.periods[q * 3].start, to: fy.periods[q * 3 + 2].end };
}

/** Turns a preset (or custom dates) into a date range, as of `today`. */
export function resolvePeriod(
  preset: PeriodPreset,
  today: string,
  fyStartMonth: number,
  custom?: Partial<DateRange>,
): DateRange {
  assertIsoDate(today, 'today');
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'this_week': {
      // Monday to Sunday, as Indian businesses and Zoho count weeks.
      const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
      const from = addDays(today, -weekday);
      return { from, to: addDays(from, 6) };
    }
    case 'this_month':
      return { from: monthStart(today), to: monthEnd(today) };
    case 'last_month': {
      const last = dayBefore(monthStart(today));
      return { from: monthStart(last), to: last };
    }
    case 'this_quarter':
      return quarterOf(today, fyStartMonth);
    case 'last_quarter':
      return quarterOf(dayBefore(quarterOf(today, fyStartMonth).from), fyStartMonth);
    case 'this_fy': {
      const fy = fiscalYearFor(today, fyStartMonth);
      return { from: fy.start, to: fy.end };
    }
    case 'last_fy': {
      const fy = fiscalYearFor(dayBefore(fiscalYearFor(today, fyStartMonth).start), fyStartMonth);
      return { from: fy.start, to: fy.end };
    }
    case 'custom': {
      if (!custom?.from || !custom?.to) throw new RangeError('A custom period needs from and to');
      assertIsoDate(custom.from, 'from');
      assertIsoDate(custom.to, 'to');
      if (custom.from > custom.to) throw new RangeError('from is after to');
      return { from: custom.from, to: custom.to };
    }
  }
}

/** Number of whole months in a range that starts on a 1st and ends on a month end, else null. */
function wholeMonths(range: DateRange): number | null {
  if (!isMonthStart(range.from) || !isMonthEnd(range.to)) return null;
  const [fy, fm] = parts(range.from);
  const [ty, tm] = parts(range.to);
  return ty * 12 + tm - (fy * 12 + fm) + 1;
}

/**
 * The period compared with: the one just before (same length; whole months stay whole
 * months, so November compares with October) or the same dates a year earlier.
 */
export function comparisonPeriod(range: DateRange, comparison: Comparison): DateRange | null {
  if (comparison === 'none') return null;
  if (comparison === 'previous_year')
    return {
      from: addMonths(range.from, -12),
      to: isMonthEnd(range.to) ? monthEnd(addMonths(range.to, -12)) : addMonths(range.to, -12),
    };
  const months = wholeMonths(range);
  if (months) {
    const from = addMonths(range.from, -months);
    return { from, to: dayBefore(range.from) };
  }
  const days =
    (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000 + 1;
  return { from: addDays(range.from, -days), to: dayBefore(range.from) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function shortDate(date: string): string {
  const [y, m, d] = parts(date);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Nov 2026", "1 Nov – 15 Nov 2026", "Apr 2026 – Mar 2027"… */
export function rangeLabel(range: DateRange): string {
  const [fy, fm] = parts(range.from);
  const [ty, tm] = parts(range.to);
  if (isMonthStart(range.from) && isMonthEnd(range.to)) {
    if (fy === ty && fm === tm) return `${MONTHS[fm - 1]} ${fy}`;
    return `${MONTHS[fm - 1]} ${fy} – ${MONTHS[tm - 1]} ${ty}`;
  }
  if (range.from === range.to) return shortDate(range.from);
  return `${shortDate(range.from)} – ${shortDate(range.to)}`;
}

export const MAX_COLUMNS = 13;

/** Splits a range into month or quarter columns (cut at the range's own ends). */
export function splitRange(
  range: DateRange,
  split: ColumnSplit,
  fyStartMonth: number,
): ReportColumnPeriod[] {
  if (split === 'total') return [{ key: 'c0', label: rangeLabel(range), ...range }];
  const out: ReportColumnPeriod[] = [];
  let cursor = range.from;
  while (cursor <= range.to) {
    const natural =
      split === 'month'
        ? { from: monthStart(cursor), to: monthEnd(cursor) }
        : quarterOf(cursor, fyStartMonth);
    const piece = { from: cursor, to: natural.to < range.to ? natural.to : range.to };
    out.push({ key: `c${out.length}`, label: rangeLabel(piece), ...piece });
    if (out.length > MAX_COLUMNS)
      throw new RangeError(
        `At most ${MAX_COLUMNS} columns: choose a shorter period or a larger split`,
      );
    cursor = addDays(piece.to, 1);
  }
  return out;
}

/** Month-end (or quarter-end) dates inside a range, for balance sheet columns, plus the end. */
export function asOfDates(range: DateRange, split: ColumnSplit, fyStartMonth: number): string[] {
  if (split === 'total') return [range.to];
  return splitRange(range, split, fyStartMonth).map((p) => p.to);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
