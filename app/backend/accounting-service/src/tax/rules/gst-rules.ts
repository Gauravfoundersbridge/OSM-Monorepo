import { effectiveOn, Versioned } from './effective';

/**
 * GST rules that change with the law. Each table is versioned by date; add a new row
 * (closing the old one with `to`) instead of editing a row that is already in force.
 * Founders Bridge reviews this file before every release (Spec 3 §11).
 */

interface AmountRule extends Versioned {
  paise: number;
  basis: string;
}
interface RateRule extends Versioned {
  basisPoints: number;
  basis: string;
}

/**
 * B2C (large): an inter-state invoice to an unregistered buyer above this value is
 * reported invoice-wise in GSTR-1 table 5A; below it, summarised in table 7.
 */
export const B2C_LARGE_LIMIT: readonly AmountRule[] = [
  { from: '2017-07-01', to: '2024-07-31', paise: 2_50_000_00, basis: 'GSTR-1 table 5A' },
  { from: '2024-08-01', paise: 1_00_000_00, basis: 'Notification 12/2024-CT, from Aug 2024' },
];

/** GST TCS collected by e-commerce operators (CGST Act s.52) on net taxable supplies. */
export const GST_TCS_RATE: readonly RateRule[] = [
  { from: '2018-10-01', to: '2024-07-09', basisPoints: 100, basis: 'CGST s.52: 1%' },
  { from: '2024-07-10', basisPoints: 50, basis: 'Notification 15/2024-CT: 0.5%' },
];

/** E-way bill needed above this consignment value (inter-state; states may set their own). */
export const EWAY_BILL_LIMIT: readonly AmountRule[] = [
  { from: '2018-04-01', paise: 50_000_00, basis: 'CGST rule 138' },
];

/** HSN digits on invoices by aggregate turnover of the previous year (Notification 78/2020). */
export const HSN_DIGITS: readonly (Versioned & { upTo5Cr: number; above5Cr: number })[] = [
  { from: '2021-04-01', upTo5Cr: 4, above5Cr: 6 },
];

export function b2cLargeLimit(date: string): number {
  return (effectiveOn(B2C_LARGE_LIMIT, date) ?? B2C_LARGE_LIMIT[0]).paise;
}

export function gstTcsRate(date: string): number {
  return effectiveOn(GST_TCS_RATE, date)?.basisPoints ?? 0;
}

export function ewayBillLimit(date: string): number {
  return (effectiveOn(EWAY_BILL_LIMIT, date) ?? EWAY_BILL_LIMIT[0]).paise;
}

export function hsnDigitsRequired(date: string, aatoAbove5Cr: boolean): number {
  const rule = effectiveOn(HSN_DIGITS, date) ?? HSN_DIGITS[0];
  return aatoAbove5Cr ? rule.above5Cr : rule.upTo5Cr;
}

/** Tax rates every new entity starts with (Zoho "Taxes"); the user can add or retire rates. */
export const DEFAULT_TAX_RATES: ReadonlyArray<{
  code: string;
  name: string;
  kind: 'gst' | 'exempt' | 'nil_rated' | 'non_gst';
  rateBp: number;
}> = [
  { code: 'GST0', name: 'GST 0%', kind: 'gst', rateBp: 0 },
  { code: 'GST0.25', name: 'GST 0.25%', kind: 'gst', rateBp: 25 },
  { code: 'GST3', name: 'GST 3%', kind: 'gst', rateBp: 300 },
  { code: 'GST5', name: 'GST 5%', kind: 'gst', rateBp: 500 },
  { code: 'GST12', name: 'GST 12%', kind: 'gst', rateBp: 1200 },
  { code: 'GST18', name: 'GST 18%', kind: 'gst', rateBp: 1800 },
  { code: 'GST28', name: 'GST 28%', kind: 'gst', rateBp: 2800 },
  { code: 'GST40', name: 'GST 40%', kind: 'gst', rateBp: 4000 },
  { code: 'EXEMPT', name: 'Exempt', kind: 'exempt', rateBp: 0 },
  { code: 'NIL', name: 'Nil rated', kind: 'nil_rated', rateBp: 0 },
  { code: 'NONGST', name: 'Non-GST supply', kind: 'non_gst', rateBp: 0 },
];
