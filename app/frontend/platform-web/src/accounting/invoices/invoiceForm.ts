import { isRate, shortRate } from '../fx/fxForm';
import { BadgeTone } from '../../shared/ui';
import { paiseToInput, parseRupees } from '../../shared/format';
import { GstTreatment as ContactTreatment, Item } from '../contacts/contactTypes';
import { GstLineInput, GstRegistration, GstTreatment } from '../tax/taxTypes';
import { InvoiceDisplayStatus, InvoiceInput, InvoiceLine, InvoiceView } from './invoiceTypes';

export const STATUS_LABELS: Record<InvoiceDisplayStatus, string> = {
  draft: 'Draft',
  unpaid: 'Unpaid',
  overdue: 'Overdue',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  void: 'Void',
};

export const STATUS_TONES: Record<InvoiceDisplayStatus, BadgeTone> = {
  draft: 'neutral',
  unpaid: 'info',
  overdue: 'danger',
  partially_paid: 'warning',
  paid: 'success',
  void: 'neutral',
};

/** One line of the invoice grid while typing (money as rupees text). */
export interface InvoiceRow {
  key: number;
  itemId: string;
  description: string;
  hsnSac: string;
  isService: boolean;
  quantity: string;
  unit: string;
  price: string;
  discount: string;
  taxCode: string;
  accountId: string;
  /** Sales order or challan line this row invoices (kept when a converted draft is edited). */
  sourceLineId?: string;
}

export interface InvoiceFormState {
  customerId: string;
  gstRegistrationId: string;
  invoiceDate: string;
  dueDate: string;
  /** Due date typed by hand; otherwise it follows the date and terms. */
  dueTouched: boolean;
  termsDays: string;
  referenceNo: string;
  placeOfSupply: string;
  overallDiscount: string;
  customerNotes: string;
  terms: string;
  /** Foreign customers (B7): INR per unit; blank = the saved rate of the day. */
  exchangeRate: string;
  rows: InvoiceRow[];
}

let nextKey = 1;
export function blankRow(): InvoiceRow {
  return {
    key: nextKey++,
    itemId: '',
    description: '',
    hsnSac: '',
    isService: false,
    quantity: '1',
    unit: '',
    price: '',
    discount: '',
    taxCode: '',
    accountId: '',
  };
}

/** Picking an item fills the line from it (description, HSN, unit, price, tax, account). */
export function rowWithItem(row: InvoiceRow, item: Item | undefined): InvoiceRow {
  if (!item) return { ...row, itemId: '' };
  return {
    ...row,
    itemId: item.id,
    description: item.salesDescription || item.name,
    hsnSac: item.hsnSac ?? '',
    isService: item.itemType === 'service',
    unit: item.unit ?? '',
    price: item.salesPricePaise != null ? paiseToInput(item.salesPricePaise) : row.price,
    taxCode: item.taxCode ?? row.taxCode,
    accountId: item.salesAccountId ?? '',
  };
}

export function invoiceFormFrom(invoice: InvoiceView | null, today: string): InvoiceFormState {
  return {
    customerId: invoice?.customerId ?? '',
    gstRegistrationId: invoice?.gstRegistrationId ?? '',
    invoiceDate: invoice?.invoiceDate ?? today,
    dueDate: invoice?.dueDate ?? today,
    dueTouched: false,
    termsDays: invoice?.paymentTermsDays != null ? String(invoice.paymentTermsDays) : '',
    referenceNo: invoice?.referenceNo ?? '',
    placeOfSupply: '',
    overallDiscount: invoice?.overallDiscountPaise
      ? paiseToInput(
          foreignRate(invoice)
            ? toMinor(invoice.overallDiscountPaise, foreignRate(invoice)!)
            : invoice.overallDiscountPaise,
        )
      : '',
    customerNotes: invoice?.customerNotes ?? '',
    terms: invoice?.terms ?? '',
    exchangeRate: foreignRate(invoice) ? shortRate(invoice!.exchangeRate) : '',
    rows: invoice?.lines.length ? rowsFromLines(invoice.lines, foreignRate(invoice)) : [blankRow()],
  };
}

/** The rate of a foreign document, else null. */
export function foreignRate(
  doc: { currency?: string; exchangeRate?: string } | null,
): string | null {
  return doc && doc.currency && doc.currency !== 'INR' && doc.exchangeRate
    ? doc.exchangeRate
    : null;
}

/** Rupees back to the document's currency (for editing a foreign draft). */
function toMinor(paise: number, rate: string): number {
  return Math.round(paise / Number(rate));
}

/** Saved lines → editable rows (a foreign document's prices in its currency). */
export function rowsFromLines(lines: InvoiceLine[], rate: string | null = null): InvoiceRow[] {
  return lines.map((l) => ({
    key: nextKey++,
    itemId: l.itemId ?? '',
    description: l.description ?? '',
    hsnSac: l.hsnSac ?? '',
    isService: l.isService,
    quantity: String(l.quantity),
    unit: l.unit ?? '',
    price:
      paiseToInput(
        rate ? (l.fcUnitPricePaise ?? toMinor(l.unitPricePaise, rate)) : l.unitPricePaise,
      ) || '0',
    discount: l.discountPaise
      ? paiseToInput(rate ? toMinor(l.discountPaise, rate) : l.discountPaise)
      : '',
    taxCode: l.taxCode,
    accountId: l.accountId,
    sourceLineId: l.sourceLineId ?? undefined,
  }));
}

/** Invoice date + terms (empty or 0 = due on receipt). */
export function dueDateFrom(invoiceDate: string, termsDays: string): string {
  if (!invoiceDate) return invoiceDate;
  const d = new Date(`${invoiceDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (Number(termsDays) || 0));
  return d.toISOString().slice(0, 10);
}

/** Same as the service: the customer's treatment decides the invoice's (LUT → no tax). */
export function treatmentFor(contact: ContactTreatment, lutValid: boolean): GstTreatment {
  switch (contact) {
    case 'registered':
    case 'composition':
      return 'b2b';
    case 'unregistered':
    case 'consumer':
      return 'b2c';
    case 'overseas':
      return lutValid ? 'export_under_lut' : 'export_with_payment';
    case 'sez':
      return lutValid ? 'sez_without_payment' : 'sez_with_payment';
    case 'deemed_export':
      return 'deemed_export';
  }
}

export function lutValidOn(registration: GstRegistration | undefined, date: string): boolean {
  return (
    !!registration?.lutValidFrom &&
    registration.lutValidFrom <= date &&
    (!registration.lutValidTo || date <= registration.lutValidTo)
  );
}

/** Spreads the whole-invoice discount by line value (same rule as the service). */
export function spreadDiscount(values: number[], discount: number): number[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (discount <= 0 || total <= 0) return values.map(() => 0);
  const exact = values.map((v) => (v * discount) / total);
  const parts = exact.map(Math.floor);
  let left = discount - parts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || b.i - a.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts;
}

const QTY = /^\d+(\.\d{1,4})?$/;
const isBlank = (r: InvoiceRow) => !r.itemId && !r.description.trim() && !r.price.trim();

/**
 * The lines grid (shared by invoices and credit notes) → API lines, the GST preview lines
 * (taxable value after line and overall discounts, as the service computes) and problems.
 */
export function salesLinesInput(
  allRows: InvoiceRow[],
  overallText: string,
  docLabel = 'invoice',
): {
  lines: NonNullable<InvoiceInput['lines']>;
  overallPaise: number;
  preview: GstLineInput[];
  problems: string[];
} {
  const problems: string[] = [];
  const rows = allRows.filter((r) => !isBlank(r));
  if (!rows.length) problems.push('Add at least one line');
  const lines = rows.map((r) => {
    const n = allRows.indexOf(r) + 1;
    const qtyText = r.quantity.trim() || '1';
    const quantity = Number(qtyText);
    const price = r.price.trim() ? parseRupees(r.price) : 0;
    const discount = r.discount.trim() ? parseRupees(r.discount) : 0;
    if (!QTY.test(qtyText) || quantity <= 0)
      problems.push(`Line ${n}: quantity must be above 0 (up to 4 decimals)`);
    if (price === null) problems.push(`Line ${n}: rate must be rupees with up to 2 decimals`);
    if (discount === null)
      problems.push(`Line ${n}: discount must be rupees with up to 2 decimals`);
    if (!r.taxCode) problems.push(`Line ${n}: choose a GST rate`);
    if (!r.itemId && !r.description.trim())
      problems.push(`Line ${n}: choose an item or type a description`);
    const gross = Math.round(quantity * (price ?? 0));
    if (price !== null && discount !== null && discount > gross)
      problems.push(`Line ${n}: discount is more than the line value`);
    return { r, quantity, price: price ?? 0, discount: discount ?? 0, gross };
  });
  const overall = overallText.trim() ? parseRupees(overallText) : 0;
  if (overall === null) problems.push('Overall discount must be rupees with up to 2 decimals');
  const afterLine = lines.map((l) => Math.max(0, l.gross - l.discount));
  if ((overall ?? 0) > afterLine.reduce((a, b) => a + b, 0))
    problems.push(`Overall discount is more than the ${docLabel} value`);
  const parts = spreadDiscount(afterLine, overall ?? 0);
  const preview: GstLineInput[] = lines.map((l, i) => ({
    description: l.r.description || undefined,
    hsnSac: l.r.hsnSac || undefined,
    isService: l.r.isService || undefined,
    quantity: l.quantity,
    taxableValuePaise: Math.max(0, afterLine[i] - parts[i]),
    taxCode: l.r.taxCode,
  }));
  return {
    lines: lines.map(({ r, quantity, price, discount }) => ({
      itemId: r.itemId || undefined,
      description: r.description.trim() || undefined,
      hsnSac: r.hsnSac.trim() || undefined,
      isService: r.isService,
      quantity,
      unit: r.unit.trim() || undefined,
      unitPricePaise: price,
      discountPaise: discount || undefined,
      taxCode: r.taxCode,
      accountId: r.accountId || undefined,
      sourceLineId: r.sourceLineId || undefined,
    })),
    overallPaise: overall ?? 0,
    preview,
    problems,
  };
}

/**
 * Form → API input with every problem listed, plus the lines for the GST preview.
 */
export function invoiceInput(
  form: InvoiceFormState,
  foreign = false,
): {
  input: InvoiceInput | null;
  preview: GstLineInput[];
  problems: string[];
} {
  const problems: string[] = [];
  if (!form.customerId) problems.push('Choose a customer');
  if (!form.invoiceDate) problems.push('Enter the invoice date');
  if (form.dueDate && form.invoiceDate && form.dueDate < form.invoiceDate)
    problems.push('Due date is before the invoice date');
  const built = salesLinesInput(form.rows, form.overallDiscount);
  problems.push(...built.problems);
  if (foreign && form.exchangeRate.trim() && !isRate(form.exchangeRate))
    problems.push('Exchange rate must be a number above zero, up to 8 decimals');
  if (problems.length) return { input: null, preview: built.preview, problems };

  return {
    input: {
      customerId: form.customerId,
      gstRegistrationId: form.gstRegistrationId || undefined,
      invoiceDate: form.invoiceDate,
      dueDate: form.dueDate || undefined,
      paymentTermsDays: form.termsDays === '' ? null : Number(form.termsDays),
      referenceNo: form.referenceNo.trim() || null,
      placeOfSupply: form.placeOfSupply || undefined,
      overallDiscountPaise: built.overallPaise,
      customerNotes: form.customerNotes.trim() || null,
      terms: form.terms.trim() || null,
      ...(foreign && form.exchangeRate.trim() ? { exchangeRate: form.exchangeRate.trim() } : {}),
      lines: built.lines,
    },
    preview: built.preview,
    problems,
  };
}
