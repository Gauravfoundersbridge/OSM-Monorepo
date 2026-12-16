/**
 * Pure date helpers for fiscal years and monthly periods. Dates are ISO `YYYY-MM-DD`
 * strings (business dates, no time zone), as Postgres `date` returns them.
 */
export interface PeriodPlan {
  name: string;
  start: string;
  end: string;
}

export interface FiscalYearPlan {
  name: string;
  start: string;
  end: string;
  periods: PeriodPlan[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function assertIsoDate(value: string, field = 'date'): void {
  if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
    throw new RangeError(`${field} must be a YYYY-MM-DD date`);
  const [y, m, d] = value.split('-').map(Number);
  if (d > daysInMonth(y, m)) throw new RangeError(`${field} is not a real date`);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** The fiscal year that contains `date`, for a year starting in `startMonth` (April = 4). */
export function fiscalYearFor(date: string, startMonth = 4): FiscalYearPlan {
  assertIsoDate(date);
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12)
    throw new RangeError('startMonth must be 1-12');
  const [y, m] = date.split('-').map(Number);
  const startYear = m >= startMonth ? y : y - 1;
  const periods: PeriodPlan[] = [];
  for (let i = 0; i < 12; i++) {
    const month = ((startMonth - 1 + i) % 12) + 1;
    const year = startYear + Math.floor((startMonth - 1 + i) / 12);
    periods.push({
      name: `${year}-${String(month).padStart(2, '0')}`,
      start: iso(year, month, 1),
      end: iso(year, month, daysInMonth(year, month)),
    });
  }
  return {
    name: fiscalYearName(startYear, startMonth),
    start: periods[0].start,
    end: periods[11].end,
    periods,
  };
}

/** "FY 2026-27" for April years; "FY 2026" when the year is the calendar year. */
export function fiscalYearName(startYear: number, startMonth: number): string {
  if (startMonth === 1) return `FY ${startYear}`;
  return `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** Numbering reset key: "26-27" for FY 2026-27, "2026" for calendar years. */
export function fiscalYearKey(date: string, startMonth = 4): string {
  const fy = fiscalYearFor(date, startMonth);
  const startYear = Number(fy.start.slice(0, 4));
  if (startMonth === 1) return String(startYear);
  return `${String(startYear % 100).padStart(2, '0')}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** Day before an ISO date. */
export function dayBefore(date: string): string {
  assertIsoDate(date);
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
