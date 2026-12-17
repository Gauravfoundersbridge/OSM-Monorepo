import { BadgeTone } from '../../shared/ui';
import { CalendarRow, EDocRow, Gstr2bAction, Gstr2bMatch, Heads, ItcReason } from './gstTypes';

/** Pure helpers of the GST and TDS return screens (B6). */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

/** "2026-11" → "November 2026"; quarterly → "Oct–Dec 2026". */
export function periodLabel(
  period: string,
  frequency: 'monthly' | 'quarterly' = 'monthly',
): string {
  const [y, m] = period.split('-').map(Number);
  if (frequency === 'quarterly') return `${SHORT[(m + 9) % 12]}–${SHORT[m - 1]} ${y}`;
  return `${MONTHS[m - 1]} ${y}`;
}

const shift = (period: string, months: number): string => {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 7);
};

/** The month before today's: the return usually being filed. */
export function lastMonth(today: string): string {
  return shift(today.slice(0, 7), -1);
}

/**
 * Periods to choose from, newest first: months (or quarters ending Mar/Jun/Sep/Dec) from the
 * registration date up to the current month, at most two years back.
 */
export function periodOptions(
  today: string,
  from: string,
  frequency: 'monthly' | 'quarterly' = 'monthly',
): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [];
  const first = from.slice(0, 7);
  for (let p = today.slice(0, 7), i = 0; p >= first && i < 24; p = shift(p, -1), i++) {
    if (frequency === 'quarterly' && ![3, 6, 9, 12].includes(Number(p.slice(5)))) continue;
    out.push({ value: p, label: periodLabel(p, frequency) });
  }
  if (!out.length)
    out.push({ value: today.slice(0, 7), label: periodLabel(today.slice(0, 7), frequency) });
  return out;
}

/** The period a quarterly filer would pick for `month`: the quarter's last month. */
export function quarterEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${y}-${String(Math.ceil(m / 3) * 3).padStart(2, '0')}`;
}

/** Financial year of a date: 2026-12-16 → "2026-27". */
export function fyOf(date: string): string {
  const y = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function fyOptions(today: string, years = 3): string[] {
  const start = Number(fyOf(today).slice(0, 4));
  return Array.from(
    { length: years },
    (_, i) => `${start - i}-${String((start - i + 1) % 100).padStart(2, '0')}`,
  );
}

/** TDS quarter of a date (Apr–Jun = 1). */
export function quarterOf(date: string): number {
  const m = Number(date.slice(5, 7));
  return m >= 4 ? Math.ceil((m - 3) / 3) : 4;
}

export const QUARTER_LABELS: Record<number, string> = {
  1: 'Q1 (Apr–Jun)',
  2: 'Q2 (Jul–Sep)',
  3: 'Q3 (Oct–Dec)',
  4: 'Q4 (Jan–Mar)',
};

export const totalHeads = (h: Heads | null | undefined): number =>
  h ? h.igstPaise + h.cgstPaise + h.sgstPaise + h.cessPaise : 0;

export const ARN = /^[A-Z0-9]{14,15}$/;

export const CALENDAR_STATUS: Record<CalendarRow['status'], { label: string; tone: BadgeTone }> = {
  not_prepared: { label: 'Not prepared', tone: 'neutral' },
  prepared: { label: 'Prepared', tone: 'info' },
  filed: { label: 'Filed', tone: 'success' },
  paid: { label: 'Paid', tone: 'success' },
  partly_paid: { label: 'Partly paid', tone: 'warning' },
  due: { label: 'Due', tone: 'warning' },
  nothing_due: { label: 'Nothing due', tone: 'neutral' },
};

/** A due row past its date and not done shows as overdue. */
export function calendarTone(row: CalendarRow): { label: string; tone: BadgeTone } {
  const s = CALENDAR_STATUS[row.status];
  const open = !['filed', 'paid', 'nothing_due'].includes(row.status);
  return open && row.daysLate > 0
    ? { label: `${s.label} · ${row.daysLate} days late`, tone: 'danger' }
    : s;
}

export const MATCH_LABELS: Record<Gstr2bMatch, { label: string; tone: BadgeTone }> = {
  matched: { label: 'Matched', tone: 'success' },
  mismatch: { label: 'Amounts differ', tone: 'warning' },
  not_in_books: { label: 'Not in books', tone: 'danger' },
};

export const ACTION_LABELS: Record<Gstr2bAction, { label: string; tone: BadgeTone }> = {
  pending: { label: 'To review', tone: 'neutral' },
  accepted: { label: 'Accepted', tone: 'success' },
  disputed: { label: 'Disputed', tone: 'danger' },
};

export const EDOC_STATUS: Record<EDocRow['status'], { label: string; tone: BadgeTone }> = {
  pending: { label: 'IRN pending', tone: 'warning' },
  generated: { label: 'IRN generated', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const ITC_REASONS: Record<ItcReason, string> = {
  rule_37: 'Rule 37: vendor not paid in 180 days',
  section_17_5: 'Section 17(5): blocked credit',
  rule_42_43: 'Rules 42/43: used for exempt supplies',
  gifts_samples: 'Free samples and gifts',
  not_received: 'Goods or services not received',
  other: 'Other',
};

export const CANCEL_REASONS: Record<number, string> = {
  1: 'Duplicate',
  2: 'Data entry mistake',
  3: 'Order cancelled',
  4: 'Other',
};

/** "2 days 5 h left", "5 h left", "Expired", or "Not started" without Part B. */
export function validityText(validUntil: string | null, now: Date): string {
  if (!validUntil) return 'Starts with the vehicle (Part B)';
  const ms = Date.parse(validUntil) - now.getTime();
  if (ms <= 0) return 'Expired';
  const hours = Math.floor(ms / 3600000);
  const days = Math.floor(hours / 24);
  return days ? `${days} day${days === 1 ? '' : 's'} ${hours % 24} h left` : `${hours} h left`;
}

/** Within 24 hours of `from`? (IRN and e-way bill cancellation.) */
export function within24h(from: string | null, now: Date): boolean {
  return !!from && now.getTime() - Date.parse(from) <= 24 * 3600 * 1000;
}

/** A mailto: link for the vendor follow-up. */
export function mailtoLink(to: string | null, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(to ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Heads typed in rupees → paise (blank is 0); null when one is not a number. */
export function headsFromInputs(
  values: Record<'igst' | 'cgst' | 'sgst' | 'cess', string>,
  parse: (s: string) => number | null,
): Heads | null {
  const out = { igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0 };
  for (const k of ['igst', 'cgst', 'sgst', 'cess'] as const) {
    if (!values[k].trim()) continue;
    const v = parse(values[k]);
    if (v === null || v < 0) return null;
    out[`${k}Paise`] = v;
  }
  return out;
}
