/**
 * Due dates of returns and payments — pure (Spec 3 §8.1 "Filing status", §8.2).
 * Dates are the statutory defaults; the government often extends them by notification, so
 * the screen shows them as "due" and the CA files by the actual date.
 */

/** States filing quarterly GSTR-3B by the 22nd (category X); the rest file by the 24th. */
const QRMP_22ND = [
  '22',
  '23',
  '24',
  '25',
  '26',
  '27',
  '29',
  '30',
  '31',
  '32',
  '33',
  '34',
  '35',
  '36',
  '37',
  '38',
];

const ymd = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toISOString().slice(0, 10);
};
/** The month after "2026-11" → [2026, 12]. */
const next = (period: string): [number, number] => {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? [y + 1, 1] : [y, m + 1];
};

export function gstr1Due(period: string, frequency: 'monthly' | 'quarterly'): string {
  const [y, m] = next(period);
  return ymd(y, m, frequency === 'monthly' ? 11 : 13);
}

export function gstr3bDue(
  period: string,
  frequency: 'monthly' | 'quarterly',
  stateCode: string,
): string {
  const [y, m] = next(period);
  if (frequency === 'monthly') return ymd(y, m, 20);
  return ymd(y, m, QRMP_22ND.includes(stateCode) ? 22 : 24);
}

/** TDS deducted in a month is paid by the 7th of the next; March's by 30 April. */
export function tdsPaymentDue(period: string): string {
  const [y, m] = next(period);
  return m === 4 ? ymd(y, 4, 30) : ymd(y, m, 7);
}

/** Form 26Q: Q1 by 31 July, Q2 31 October, Q3 31 January, Q4 31 May. */
export function form26qDue(fy: string, quarter: 1 | 2 | 3 | 4): string {
  const start = Number(fy.slice(0, 4));
  return [ymd(start, 7, 31), ymd(start, 10, 31), ymd(start + 1, 1, 31), ymd(start + 1, 5, 31)][
    quarter - 1
  ];
}

export function daysLate(due: string, filedOn: string | null, today: string): number {
  const end = filedOn ?? today;
  const ms = Date.parse(end) - Date.parse(due);
  return ms > 0 ? Math.round(ms / 86400000) : 0;
}

/**
 * GSTR-3B late fee estimate: ₹50 a day (₹25 CGST + ₹25 SGST), ₹20 for a nil return, capped
 * (Notification 19/2021-CT): nil returns ₹500; otherwise ₹10,000 above ₹5 crore turnover and
 * ₹5,000 below it (₹2,000 below ₹1.5 crore, which Books does not know). The CA enters the
 * actual amount on filing.
 */
export function lateFeeEstimate(
  days: number,
  nil: boolean,
  aatoAbove5Cr = false,
): { cgstPaise: number; sgstPaise: number } {
  const capPerHead = nil ? 250_00 : aatoAbove5Cr ? 5_000_00 : 2_500_00;
  const perHead = Math.min((nil ? 10_00 : 25_00) * days, capPerHead);
  return { cgstPaise: perHead, sgstPaise: perHead };
}

/** Months of the financial year of `period` up to and including it. */
export function monthsUpTo(period: string): string[] {
  const [y, m] = period.split('-').map(Number);
  const startYear = m >= 4 ? y : y - 1;
  const out: string[] = [];
  for (let yy = startYear, mm = 4; ;) {
    const p = `${yy}-${String(mm).padStart(2, '0')}`;
    out.push(p);
    if (p === period) return out;
    mm += 1;
    if (mm === 13) {
      mm = 1;
      yy += 1;
    }
  }
}
