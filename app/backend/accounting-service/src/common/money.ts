import { ValueTransformer } from 'typeorm';

/**
 * Money in Books is always an integer number of paise (Spec 0 §7, Spec 3 §10).
 * Postgres stores it as `bigint`; the driver returns bigint as a string, so this
 * transformer converts it back and refuses values JavaScript cannot hold exactly.
 */
export const paiseTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => (value === null || value === undefined ? value : value),
  from: (value: string | number | null) => (value === null ? null : toPaise(value)),
};

export function toPaise(value: string | number | bigint): number {
  const result = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError(`Not a whole paise amount: ${value}`);
  return result;
}

export function isPaise(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Sum of paise amounts that throws instead of losing precision. */
export function sumPaise(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) {
    total += value;
    if (!Number.isSafeInteger(total)) throw new RangeError('Paise total overflow');
  }
  return total;
}

/** 123456789 → "12,34,567.89" (Indian digit grouping), for narrations and PDFs. */
export function formatInr(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100).toString();
  const decimals = (abs % 100).toString().padStart(2, '0');
  const lastThree = rupees.slice(-3);
  const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${rest ? `${rest},` : ''}${lastThree}.${decimals}`;
}
