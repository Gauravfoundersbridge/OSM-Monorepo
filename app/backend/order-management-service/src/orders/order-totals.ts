import { CreateOrderLineDto } from './dto/create-order.dto';

/** Work in paise (integers) so totals never drift; return rupee strings for numeric columns. */
const toPaise = (rupees: number | undefined): number => Math.round((rupees ?? 0) * 100);
const toRupees = (paise: number): string => (paise / 100).toFixed(2);

export interface LineTotals {
  discountAmount: string;
  taxAmount: string;
  lineTotal: string;
}

export interface OrderTotals {
  lines: LineTotals[];
  subtotalAmount: string;
  discountAmount: string;
  taxAmount: string;
  shippingAmount: string;
  totalAmount: string;
}

/**
 * subtotal = Σ quantity × unit price
 * line tax = (quantity × unit price − line discount) × tax rate, rounded to the paisa
 * total    = subtotal − (line discounts + order discount) + tax + shipping
 */
export function computeOrderTotals(
  lines: CreateOrderLineDto[],
  shippingAmount?: number,
  orderDiscount?: number,
): OrderTotals {
  let subtotal = 0;
  let lineDiscounts = 0;
  let tax = 0;
  const lineTotals = lines.map((line) => {
    const gross = toPaise(line.unitPrice) * line.quantity;
    const discount = toPaise(line.discountAmount);
    if (discount > gross) throw new RangeError(`discount on ${line.sku} exceeds its value`);
    const taxable = gross - discount;
    const lineTax = Math.round((taxable * toPaise(line.taxRate)) / 10000);
    subtotal += gross;
    lineDiscounts += discount;
    tax += lineTax;
    return {
      discountAmount: toRupees(discount),
      taxAmount: toRupees(lineTax),
      lineTotal: toRupees(taxable + lineTax),
    };
  });
  const discount = lineDiscounts + toPaise(orderDiscount);
  const shipping = toPaise(shippingAmount);
  const total = subtotal - discount + tax + shipping;
  if (total < 0) throw new RangeError('order discount exceeds the order value');
  return {
    lines: lineTotals,
    subtotalAmount: toRupees(subtotal),
    discountAmount: toRupees(discount),
    taxAmount: toRupees(tax),
    shippingAmount: toRupees(shipping),
    totalAmount: toRupees(total),
  };
}
