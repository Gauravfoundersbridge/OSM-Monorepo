/**
 * Tax law changes by date (rates, thresholds, whole sections). Every rule row says from
 * which day it applies and, once replaced, until which day, so a document is always taxed
 * with the rule of its own date (Spec 3 §11: "history must compute with the rule of its day").
 */
export interface Versioned {
  /** First day the row applies (YYYY-MM-DD, inclusive). */
  from: string;
  /** Last day the row applies (inclusive); absent while still in force. */
  to?: string;
}

/** The row in force on `date`, or undefined when none is. */
export function effectiveOn<T extends Versioned>(rows: readonly T[], date: string): T | undefined {
  return rows.find((row) => row.from <= date && (!row.to || date <= row.to));
}

/** Financial year label for a date with an April start: 2026-12-09 → "2026-27". */
export function financialYearOf(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** First and last day of the April–March year containing `date`. */
export function financialYearRange(date: string): { from: string; to: string } {
  const start = Number(financialYearOf(date).slice(0, 4));
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/** TDS quarter of a date: Apr–Jun 1, Jul–Sep 2, Oct–Dec 3, Jan–Mar 4. */
export function quarterOf(date: string): 1 | 2 | 3 | 4 {
  const month = Number(date.slice(5, 7));
  if (month >= 4 && month <= 6) return 1;
  if (month >= 7 && month <= 9) return 2;
  if (month >= 10) return 3;
  return 4;
}

/** Round half away from zero to whole paise. */
export function roundPaise(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/** Amount × basis points (1 bp = 0.01 %), rounded to paise. */
export function percentOf(paise: number, basisPoints: number): number {
  return roundPaise((paise * basisPoints) / 10000);
}

/** Round to the nearest whole rupee (in paise). */
export function roundToRupee(paise: number): number {
  return roundPaise(paise / 100) * 100;
}
