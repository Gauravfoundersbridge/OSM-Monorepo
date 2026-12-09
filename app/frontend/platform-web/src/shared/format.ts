/**
 * Money and date helpers shared by every module. Money travels as whole paise (Spec 0);
 * screens show rupees in Indian grouping and accept what people type ("1,250.50").
 */
const rupees = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

/** 12345678 → "1,23,456.78" */
export function formatAmount(paise: number): string {
  return rupees.format(paise / 100);
}

/** 12345678 → "₹1,23,456.78" */
export function formatInr(paise: number): string {
  return currency.format(paise / 100);
}

/** Blank for zero, so ledgers read like Zoho's (debit or credit column, not both). */
export function formatAmountOrBlank(paise: number): string {
  return paise === 0 ? '' : formatAmount(paise);
}

/**
 * Parses a typed rupee amount into paise. Empty text is 0. Returns null for anything
 * that is not a non-negative amount with at most two decimals.
 */
export function parseRupees(text: string): number | null {
  const cleaned = text.replace(/[,\s₹]/g, '');
  if (cleaned === '') return 0;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Paise to an editable rupee string: 125050 → "1250.50"; 0 → "". */
export function paiseToInput(paise: number): string {
  if (!paise) return '';
  const whole = Math.trunc(paise / 100);
  const fraction = paise % 100;
  return fraction ? `${whole}.${String(fraction).padStart(2, '0')}` : String(whole);
}

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "2026-12-09" → "09 Dec 2026". Accepts full ISO timestamps too. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = value.length === 10 ? new Date(`${value}T00:00:00Z`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

/** Today in India as YYYY-MM-DD. */
export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** Fiscal year (April–March) containing a date: start and end as YYYY-MM-DD. */
export function fiscalYearOf(date: string, startMonth = 4): { from: string; to: string } {
  const [y, m] = date.split('-').map(Number);
  const start = m >= startMonth ? y : y - 1;
  const endMonth = startMonth === 1 ? 12 : startMonth - 1;
  const endYear = startMonth === 1 ? start : start + 1;
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  return {
    from: `${start}-${String(startMonth).padStart(2, '0')}-01`,
    to: `${endYear}-${String(endMonth).padStart(2, '0')}-${lastDay}`,
  };
}

/** First and last day of the month containing a date. */
export function monthOf(date: string): { from: string; to: string } {
  const [y, m] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${last}` };
}
