import { normaliseState } from '../shipping/pincode';

/**
 * GST split for an OMS invoice (Build Spec 1 §6.6, §10 "Invoicing"). Spec owner is Books'
 * `TaxService.computeGst`; until modules are interlinked (roadmap step 3) the OMS computes with
 * the same rules locally:
 * - place of supply = shipping state; intra-state (CGST + SGST, half each) when it equals the
 *   GSTIN's state, else IGST;
 * - line taxable = qty × unit price − line discount − pro-rated order discount (by line value);
 * - line tax rounded to the paisa; CGST takes the odd paisa so CGST + SGST = line tax;
 * - invoice total rounded to the nearest rupee, the difference in `roundOffPaise`.
 * Charges (shipping, COD, gift wrap) go on one extra line at `chargesTaxRate` (0 by default,
 * matching how order totals are computed today, so invoice and order totals agree).
 */

/** GST state codes (first two digits of a GSTIN). */
export const GST_STATE_CODES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

const STATE_ALIASES: Readonly<Record<string, string>> = {
  'new delhi': 'delhi',
  'nct of delhi': 'delhi',
  orissa: 'odisha',
  pondicherry: 'puducherry',
  'jammu kashmir': 'jammu and kashmir',
};

const CODE_BY_STATE = new Map(
  Object.entries(GST_STATE_CODES).map(([code, state]) => [normaliseState(state), code]),
);

/** "Maharashtra" / "maharashtra" → "27"; null when not an Indian state or UT. */
export function stateCodeFor(state: string | null | undefined): string | null {
  if (!state) return null;
  const key = normaliseState(state);
  return CODE_BY_STATE.get(STATE_ALIASES[key] ?? key) ?? null;
}

const GSTIN_RE = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Format check (state code, PAN, entity, Z, checksum position); no checksum maths. */
export function isValidGstin(gstin: string | null | undefined): boolean {
  const m = GSTIN_RE.exec((gstin ?? '').trim().toUpperCase());
  return !!m && GST_STATE_CODES[m[1]] !== undefined;
}

export function gstinStateCode(gstin: string): string | null {
  const code = gstin.trim().slice(0, 2);
  return GST_STATE_CODES[code] ? code : null;
}

export interface GstLineInput {
  sku: string;
  title: string;
  hsnCode: string | null;
  qty: number;
  unitPricePaise: number;
  discountPaise: number;
  /** Percent, up to 2 decimals. */
  taxRate: number;
}

export interface GstInput {
  sellerGstin: string;
  shippingState: string;
  lines: GstLineInput[];
  orderDiscountPaise?: number;
  chargesPaise?: number;
  chargesTaxRate?: number;
}

export interface GstLine {
  lineNo: number;
  sku: string;
  title: string;
  hsnCode: string | null;
  qty: number;
  unitPricePaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxRate: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface GstResult {
  placeOfSupplyState: string;
  placeOfSupplyCode: string | null;
  sellerStateCode: string | null;
  supplyType: 'intra' | 'inter';
  lines: GstLine[];
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

const taxOn = (taxable: number, rate: number) =>
  Math.round((taxable * Math.round(rate * 100)) / 10000);

/** Splits `amount` over `weights` in proportion; the remainder goes to the largest weight. */
export function prorateByWeight(amount: number, weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  if (amount === 0 || total === 0) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((amount * w) / total));
  const rest = amount - parts.reduce((s, p) => s + p, 0);
  const largest = weights.indexOf(Math.max(...weights));
  parts[largest] += rest;
  return parts;
}

export function computeGst(input: GstInput): GstResult {
  const sellerStateCode = gstinStateCode(input.sellerGstin);
  const posCode = stateCodeFor(input.shippingState);
  const supplyType: 'intra' | 'inter' =
    sellerStateCode && posCode && sellerStateCode === posCode ? 'intra' : 'inter';

  const grossByLine = input.lines.map((l) => l.qty * l.unitPricePaise - l.discountPaise);
  if (grossByLine.some((g) => g < 0)) throw new RangeError('line discount exceeds line value');
  const orderDiscounts = prorateByWeight(input.orderDiscountPaise ?? 0, grossByLine);

  const lines: GstLine[] = input.lines.map((l, i) => {
    const discount = l.discountPaise + orderDiscounts[i];
    const taxable = Math.max(0, l.qty * l.unitPricePaise - discount);
    return splitLine(i + 1, l, discount, taxable, supplyType);
  });

  const charges = input.chargesPaise ?? 0;
  if (charges > 0)
    lines.push(
      splitLine(
        lines.length + 1,
        {
          sku: 'CHARGES',
          title: 'Shipping and other charges',
          hsnCode: '996812',
          qty: 1,
          unitPricePaise: charges,
          discountPaise: 0,
          taxRate: input.chargesTaxRate ?? 0,
        },
        0,
        charges,
        supplyType,
      ),
    );

  const sum = (k: keyof GstLine) => lines.reduce((s, l) => s + (l[k] as number), 0);
  const exact = sum('totalPaise');
  const total = Math.round(exact / 100) * 100;
  return {
    placeOfSupplyState: input.shippingState,
    placeOfSupplyCode: posCode,
    sellerStateCode,
    supplyType,
    lines,
    subtotalPaise: lines.reduce((s, l) => s + l.qty * l.unitPricePaise, 0),
    discountPaise: sum('discountPaise'),
    taxablePaise: sum('taxablePaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    igstPaise: sum('igstPaise'),
    cessPaise: 0,
    roundOffPaise: total - exact,
    totalPaise: total,
  };
}

function splitLine(
  lineNo: number,
  l: GstLineInput,
  discount: number,
  taxable: number,
  supplyType: 'intra' | 'inter',
): GstLine {
  const tax = taxOn(taxable, l.taxRate);
  const sgst = supplyType === 'intra' ? Math.floor(tax / 2) : 0;
  const cgst = supplyType === 'intra' ? tax - sgst : 0;
  return {
    lineNo,
    sku: l.sku,
    title: l.title,
    hsnCode: l.hsnCode,
    qty: l.qty,
    unitPricePaise: l.unitPricePaise,
    discountPaise: discount,
    taxablePaise: taxable,
    taxRate: l.taxRate,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: supplyType === 'inter' ? tax : 0,
    totalPaise: taxable + tax,
  };
}

/** Indian financial year label for a date: 1 Apr 2026 – 31 Mar 2027 → "2026-27". */
export function financialYear(date: Date): string {
  const y = date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

/** "INV/2026-27/000042" style number; GST allows up to 16 characters, so prefix is kept short. */
export function formatInvoiceNo(prefix: string, fy: string, seq: number): string {
  return `${prefix}/${fy.slice(2)}/${String(seq).padStart(5, '0')}`;
}
