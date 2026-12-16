import { effectiveOn, percentOf, roundToRupee, Versioned } from './rules/effective';
import { gstTcsRate } from './rules/gst-rules';
import { SupplyType } from './gst-calculator';

/**
 * TCS — pure (Spec 3 §11).
 *  - s.206C(1H): the seller collects on receipts from a buyer above ₹50 lakh in a year,
 *    when the seller's turnover was above ₹10 crore; not when the buyer deducts 194Q.
 *    Omitted by Finance Act 2025 from 1 Apr 2025 — kept so older years still compute.
 *  - GST TCS (CGST s.52): what a marketplace collects from the brand on net taxable sales;
 *    the brand records it as "GST TCS receivable" and matches it to GSTR-8 (Recon).
 */

export const TCS_206C1H: readonly (Versioned & {
  rateBp: number;
  noPanRateBp: number;
  limitPaise: number;
})[] = [
  { from: '2020-10-01', to: '2021-03-31', rateBp: 7.5, noPanRateBp: 100, limitPaise: 50_00_000_00 },
  { from: '2021-04-01', to: '2025-03-31', rateBp: 10, noPanRateBp: 100, limitPaise: 50_00_000_00 },
];

export interface Tcs206C1HInput {
  date: string;
  receiptPaise: number;
  /** Receipts already counted from this buyer this financial year. */
  yearReceiptsPaise: number;
  sellerTurnoverAbove10Cr: boolean;
  buyerDeducts194Q: boolean;
  buyerHasPan: boolean;
}

export interface TcsResult {
  applicable: boolean;
  basePaise: number;
  rateBp: number;
  tcsPaise: number;
  notes: string[];
}

export function computeTcs206C1H(input: Tcs206C1HInput): TcsResult {
  const none = (note: string): TcsResult => ({
    applicable: false,
    basePaise: 0,
    rateBp: 0,
    tcsPaise: 0,
    notes: [note],
  });
  const rule = effectiveOn(TCS_206C1H, input.date);
  if (!rule) return none('s.206C(1H) is not in force on this date (omitted from 1 Apr 2025)');
  if (!input.sellerTurnoverAbove10Cr) return none('Seller turnover not above ₹10 crore');
  if (input.buyerDeducts194Q) return none('Buyer deducts TDS under 194Q, so no TCS');
  const base = Math.max(
    0,
    input.yearReceiptsPaise +
      input.receiptPaise -
      Math.max(rule.limitPaise, input.yearReceiptsPaise),
  );
  if (base === 0) return none('Receipts from this buyer are within ₹50 lakh this year');
  const rateBp = input.buyerHasPan ? rule.rateBp : rule.noPanRateBp;
  return {
    applicable: true,
    basePaise: base,
    rateBp,
    tcsPaise: roundToRupee(percentOf(base, rateBp)),
    notes: input.buyerHasPan ? [] : ['Buyer without PAN: 1%'],
  };
}

export interface GstTcsResult {
  rateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

/** Marketplace GST TCS on net taxable value: CGST + SGST halves within a state, else IGST. */
export function computeGstTcs(
  date: string,
  netTaxablePaise: number,
  supplyType: SupplyType,
): GstTcsResult {
  const rateBp = gstTcsRate(date);
  if (supplyType === 'intra') {
    const half = percentOf(netTaxablePaise, rateBp / 2);
    return { rateBp, cgstPaise: half, sgstPaise: half, igstPaise: 0, totalPaise: half * 2 };
  }
  const igst = percentOf(netTaxablePaise, rateBp);
  return { rateBp, cgstPaise: 0, sgstPaise: 0, igstPaise: igst, totalPaise: igst };
}
