import { BadRequestException } from '@nestjs/common';

/**
 * Report periods (Build Spec 1 §15 "period presets, comparison with previous period or last
 * year"). Dates are IST calendar dates (YYYY-MM-DD), inclusive on both ends.
 */

export const PERIOD_PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'this_month',
  'last_month',
  'this_quarter',
  'this_fy',
  'last_fy',
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export type CompareMode = 'previous' | 'last_year';

export interface DateRange {
  from: string;
  to: string;
}

const DAY = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in India (UTC+05:30), as a UTC-midnight Date for date arithmetic. */
export function istToday(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

export const iso = (d: Date) => d.toISOString().slice(0, 10);
const parse = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const ymd = (y: number, m: number, day: number) => new Date(Date.UTC(y, m, day));

export function presetRange(preset: PeriodPreset, now = new Date()): DateRange {
  const t = istToday(now);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const fyStart = m >= 3 ? y : y - 1;
  switch (preset) {
    case 'today':
      return { from: iso(t), to: iso(t) };
    case 'yesterday':
      return { from: iso(addDays(t, -1)), to: iso(addDays(t, -1)) };
    case 'last_7_days':
      return { from: iso(addDays(t, -6)), to: iso(t) };
    case 'last_30_days':
      return { from: iso(addDays(t, -29)), to: iso(t) };
    case 'last_90_days':
      return { from: iso(addDays(t, -89)), to: iso(t) };
    case 'this_month':
      return { from: iso(ymd(y, m, 1)), to: iso(t) };
    case 'last_month':
      return { from: iso(ymd(y, m - 1, 1)), to: iso(ymd(y, m, 0)) };
    case 'this_quarter': {
      // Indian financial quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar.
      const q = Math.floor(((m + 9) % 12) / 3);
      const startMonth = (q * 3 + 3) % 12;
      const startYear = startMonth > m ? y - 1 : y;
      return { from: iso(ymd(startYear, startMonth, 1)), to: iso(t) };
    }
    case 'this_fy':
      return { from: iso(ymd(fyStart, 3, 1)), to: iso(t) };
    case 'last_fy':
      return { from: iso(ymd(fyStart - 1, 3, 1)), to: iso(ymd(fyStart, 2, 31)) };
  }
}

/**
 * `preset` wins over `from`/`to`; with neither, the last 30 days. Ranges longer than 3 years or
 * reversed are refused.
 */
export function resolvePeriod(
  input: { preset?: string; from?: string; to?: string },
  now = new Date(),
): DateRange {
  if (input.preset) {
    if (!(PERIOD_PRESETS as readonly string[]).includes(input.preset))
      throw new BadRequestException(`preset must be one of ${PERIOD_PRESETS.join(', ')}.`);
    return presetRange(input.preset as PeriodPreset, now);
  }
  const fallback = presetRange('last_30_days', now);
  const from = input.from ?? (input.to ? input.to : fallback.from);
  const to = input.to ?? (input.from ? iso(istToday(now)) : fallback.to);
  for (const [k, v] of [
    ['from', from],
    ['to', to],
  ])
    if (!DATE_RE.test(v) || Number.isNaN(parse(v).getTime()))
      throw new BadRequestException(`${k} must be a date (YYYY-MM-DD).`);
  if (from > to) throw new BadRequestException('from must not be after to.');
  if (parse(to).getTime() - parse(from).getTime() > 3 * 366 * DAY)
    throw new BadRequestException('The period can be at most 3 years.');
  return { from, to };
}

/**
 * Comparison period: `previous` = the same number of days just before; `last_year` = the same
 * dates one year earlier (29 Feb maps to 28 Feb).
 */
export function compareRange(range: DateRange, mode: CompareMode): DateRange {
  const from = parse(range.from);
  const to = parse(range.to);
  if (mode === 'previous') {
    const days = Math.round((to.getTime() - from.getTime()) / DAY) + 1;
    return { from: iso(addDays(from, -days)), to: iso(addDays(from, -1)) };
  }
  const back = (d: Date) => {
    const y = d.getUTCFullYear() - 1;
    const m = d.getUTCMonth();
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return iso(ymd(y, m, Math.min(d.getUTCDate(), lastDay)));
  };
  return { from: back(from), to: back(to) };
}
