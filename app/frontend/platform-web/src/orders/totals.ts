import { OrderLineInput } from './types';

/** Mirrors order-management-service `computeOrderTotals` (paise arithmetic) for the live preview. */
const paise = (rupees: number | undefined): number =>
  Number.isFinite(rupees) ? Math.round((rupees ?? 0) * 100) : 0;

export interface TotalsPreview {
  subtotal: number;
  discount: number;
  tax: number;
  shipping: number;
  total: number;
  lineTotals: number[];
}

export function previewTotals(
  lines: OrderLineInput[],
  shippingAmount?: number,
  orderDiscount?: number,
): TotalsPreview {
  let subtotal = 0;
  let discount = paise(orderDiscount);
  let tax = 0;
  const lineTotals = lines.map((line) => {
    const gross = paise(line.unitPrice) * (Number.isFinite(line.quantity) ? line.quantity : 0);
    const lineDiscount = paise(line.discountAmount);
    const taxable = gross - lineDiscount;
    const lineTax = Math.round((taxable * paise(line.taxRate)) / 10000);
    subtotal += gross;
    discount += lineDiscount;
    tax += lineTax;
    return (taxable + lineTax) / 100;
  });
  const shipping = paise(shippingAmount);
  return {
    subtotal: subtotal / 100,
    discount: discount / 100,
    tax: tax / 100,
    shipping: shipping / 100,
    total: (subtotal - discount + tax + shipping) / 100,
    lineTotals,
  };
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatInr = (value: number | string): string => inr.format(Number(value));

/** Whole paise (as the API sends money) → "₹1,234.50". */
export const formatPaise = (paise: number): string => inr.format(paise / 100);
