import { parseRupees } from '../../shared/format';
import { GstLineInput } from './taxTypes';

/** One line of the GST calculator while typing (amounts as rupees text). */
export interface GstRow {
  key: number;
  description: string;
  hsnSac: string;
  isService: boolean;
  quantity: string;
  price: string;
  discount: string;
  taxCode: string;
  itcBlocked: boolean;
}

let nextKey = 1;
export function blankGstRow(taxCode = 'GST18'): GstRow {
  return {
    key: nextKey++,
    description: '',
    hsnSac: '',
    isService: false,
    quantity: '1',
    price: '',
    discount: '',
    taxCode,
    itcBlocked: false,
  };
}

/** Rows → API lines; blank rows are skipped, bad numbers reported by row. */
export function gstLinesFrom(rows: GstRow[]): { lines: GstLineInput[]; problems: string[] } {
  const lines: GstLineInput[] = [];
  const problems: string[] = [];
  rows.forEach((row, i) => {
    const n = i + 1;
    if (!row.price.trim() && !row.description.trim() && !row.hsnSac.trim()) return;
    const quantity = Number(row.quantity.trim() || '1');
    const price = parseRupees(row.price);
    const discount = row.discount.trim() ? parseRupees(row.discount) : 0;
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !/^\d+(\.\d{1,4})?$/.test(row.quantity.trim() || '1')
    )
      problems.push(`Line ${n}: quantity must be a positive number (up to 4 decimals)`);
    if (price === null) problems.push(`Line ${n}: price must be rupees with up to 2 decimals`);
    if (discount === null)
      problems.push(`Line ${n}: discount must be rupees with up to 2 decimals`);
    if (price !== null && discount !== null && discount > Math.round(quantity * price))
      problems.push(`Line ${n}: discount is more than the line value`);
    if (row.hsnSac.trim() && !/^(\d{4}|\d{6}|\d{8})$/.test(row.hsnSac.trim()))
      problems.push(`Line ${n}: HSN/SAC must be 4, 6 or 8 digits`);
    lines.push({
      description: row.description.trim() || undefined,
      hsnSac: row.hsnSac.trim() || undefined,
      isService: row.isService || undefined,
      quantity,
      unitPricePaise: price ?? 0,
      discountPaise: discount || undefined,
      taxCode: row.taxCode,
      itcBlocked: row.itcBlocked || undefined,
    });
  });
  if (lines.length === 0 && problems.length === 0)
    problems.push('Add at least one line with a price');
  return { lines, problems };
}
