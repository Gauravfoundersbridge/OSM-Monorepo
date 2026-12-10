/** Order totals in whole paise (Build Spec 1 §9), so sums never drift. */

export interface LineInput {
  sku: string;
  qty: number;
  unitPricePaise: number;
  discountPaise?: number;
  /** Percent, e.g. 18 or 12.5. */
  taxRate?: number;
}

export interface LineTotals {
  discountPaise: number;
  taxPaise: number;
  lineTotalPaise: number;
}

export interface OrderCharges {
  shippingChargedPaise?: number;
  codChargePaise?: number;
  giftwrapPaise?: number;
  /** Order-level discount on top of line discounts. */
  discountPaise?: number;
}

export interface OrderTotals {
  lines: LineTotals[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  shippingChargedPaise: number;
  codChargePaise: number;
  giftwrapPaise: number;
  totalPaise: number;
}

/**
 * subtotal = Σ qty × unit price
 * line tax = (qty × unit price − line discount) × tax rate, rounded to the paisa
 * total    = subtotal − (line discounts + order discount) + tax + shipping + COD charge + gift wrap
 */
export function computeOrderTotals(lines: LineInput[], charges: OrderCharges = {}): OrderTotals {
  let subtotal = 0;
  let lineDiscounts = 0;
  let tax = 0;
  const lineTotals = lines.map((line) => {
    const gross = line.unitPricePaise * line.qty;
    const discount = line.discountPaise ?? 0;
    if (discount > gross) throw new RangeError(`discount on ${line.sku} exceeds its value`);
    const taxable = gross - discount;
    // taxRate has at most 2 decimals: work in hundredths of a percent to stay in integers.
    const lineTax = Math.round((taxable * Math.round((line.taxRate ?? 0) * 100)) / 10000);
    subtotal += gross;
    lineDiscounts += discount;
    tax += lineTax;
    return { discountPaise: discount, taxPaise: lineTax, lineTotalPaise: taxable + lineTax };
  });
  const discount = lineDiscounts + (charges.discountPaise ?? 0);
  const shipping = charges.shippingChargedPaise ?? 0;
  const codCharge = charges.codChargePaise ?? 0;
  const giftwrap = charges.giftwrapPaise ?? 0;
  const total = subtotal - discount + tax + shipping + codCharge + giftwrap;
  if (total < 0) throw new RangeError('order discount exceeds the order value');
  return {
    lines: lineTotals,
    subtotalPaise: subtotal,
    discountPaise: discount,
    taxPaise: tax,
    shippingChargedPaise: shipping,
    codChargePaise: codCharge,
    giftwrapPaise: giftwrap,
    totalPaise: total,
  };
}

/** "499.00" or 499 (rupees, from a CSV cell) → 49900 paise; NaN when not a number. */
export const rupeesToPaise = (rupees: number | string): number => {
  const value = typeof rupees === 'number' ? rupees : Number(rupees);
  return Number.isFinite(value) ? Math.round(value * 100) : NaN;
};
