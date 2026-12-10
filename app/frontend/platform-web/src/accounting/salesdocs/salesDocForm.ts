import { BadgeTone } from '../../shared/ui';
import { paiseToInput } from '../../shared/format';
import { blankRow, InvoiceRow, rowsFromLines, salesLinesInput } from '../invoices/invoiceForm';
import { GstLineInput } from '../tax/taxTypes';
import {
  ChallanType,
  Frequency,
  RecurringInvoiceInput,
  RecurringInvoiceView,
  SalesDocAction,
  SalesDocDisplayStatus,
  SalesDocInput,
  SalesDocKind,
  SalesDocLine,
  SalesDocView,
} from './salesDocTypes';

/** Everything that differs between estimates, sales orders and challans on screen. */
export interface KindConfig {
  kind: SalesDocKind;
  title: string;
  one: string;
  path: string;
  issueLabel: string;
  saveAndIssue: string;
  /** The second date on the form, if any. */
  dateLabel: string | null;
  tabs: Array<SalesDocDisplayStatus | 'all'>;
  subtitle: string;
}

export const KINDS: Record<SalesDocKind, KindConfig> = {
  estimate: {
    kind: 'estimate',
    title: 'Estimates',
    one: 'estimate',
    path: '/accounting/estimates',
    issueLabel: 'Mark as sent',
    saveAndIssue: 'Save and Send',
    dateLabel: 'Valid until',
    tabs: ['all', 'draft', 'sent', 'accepted', 'declined', 'expired', 'converted'],
    subtitle: 'Quotes to customers. An accepted estimate becomes a sales order or an invoice.',
  },
  sales_order: {
    kind: 'sales_order',
    title: 'Sales Orders',
    one: 'sales order',
    path: '/accounting/sales-orders',
    issueLabel: 'Confirm',
    saveAndIssue: 'Save and Confirm',
    dateLabel: 'Expected shipment',
    tabs: ['all', 'draft', 'confirmed', 'partially_invoiced', 'invoiced', 'closed', 'cancelled'],
    subtitle: 'Confirmed orders. Invoice them in full or in parts.',
  },
  challan: {
    kind: 'challan',
    title: 'Delivery Challans',
    one: 'delivery challan',
    path: '/accounting/delivery-challans',
    issueLabel: 'Issue',
    saveAndIssue: 'Save and Issue',
    dateLabel: 'Expected return',
    tabs: ['all', 'draft', 'delivered', 'partially_invoiced', 'invoiced', 'returned', 'closed'],
    subtitle:
      'Goods sent without a sale yet: on approval, job work, stock transfer, exhibition (CGST Rule 55).',
  },
};

export const DOC_STATUS_LABELS: Record<SalesDocDisplayStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  accepted: 'Accepted',
  declined: 'Declined',
  expired: 'Expired',
  converted: 'Converted',
  open: 'Open',
  confirmed: 'Confirmed',
  delivered: 'Delivered',
  partially_invoiced: 'Partly invoiced',
  invoiced: 'Invoiced',
  closed: 'Closed',
  cancelled: 'Cancelled',
  returned: 'Returned',
};

export const DOC_STATUS_TONES: Record<SalesDocDisplayStatus, BadgeTone> = {
  draft: 'neutral',
  sent: 'info',
  accepted: 'success',
  declined: 'danger',
  expired: 'warning',
  converted: 'success',
  open: 'info',
  confirmed: 'info',
  delivered: 'info',
  partially_invoiced: 'warning',
  invoiced: 'success',
  closed: 'neutral',
  cancelled: 'neutral',
  returned: 'neutral',
};

export const CHALLAN_TYPE_LABELS: Record<ChallanType, string> = {
  supply_on_approval: 'Supply on approval',
  job_work: 'Job work',
  stock_transfer: 'Stock transfer (own branch)',
  exhibition: 'Exhibition or fair',
  supply_of_liquid_gas: 'Liquid gas (quantity not known)',
  other: 'Other',
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  daily: 'Day',
  weekly: 'Week',
  monthly: 'Month',
  quarterly: 'Quarter',
  half_yearly: 'Half year',
  yearly: 'Year',
};

/** "Every month", "Every 2 weeks". */
export function scheduleLabel(frequency: Frequency, every: number): string {
  const unit = FREQUENCY_LABELS[frequency].toLowerCase();
  return every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
}

/** Status changes that ask for a short note. */
export const NOTE_ACTIONS: SalesDocAction[] = ['decline', 'close', 'cancel', 'mark_returned'];

/** Button labels of the simple status actions (API path in brackets). */
export const ACTION_BUTTONS: Partial<Record<SalesDocAction, { label: string; path: string }>> = {
  accept: { label: 'Mark accepted', path: 'accept' },
  decline: { label: 'Mark declined', path: 'decline' },
  close: { label: 'Close', path: 'close' },
  reopen: { label: 'Reopen', path: 'reopen' },
  cancel: { label: 'Cancel order', path: 'cancel' },
  mark_returned: { label: 'Mark returned', path: 'mark-returned' },
};

export interface SalesDocFormState {
  customerId: string;
  documentDate: string;
  /** Valid until / expected shipment / expected return. */
  secondDate: string;
  challanType: ChallanType | '';
  referenceNo: string;
  overallDiscount: string;
  customerNotes: string;
  terms: string;
  rows: InvoiceRow[];
}

export function salesDocFormFrom(
  doc: SalesDocView | null,
  today: string,
  customerId = '',
): SalesDocFormState {
  return {
    customerId: doc?.customerId ?? customerId,
    documentDate: doc?.documentDate ?? today,
    secondDate: (doc?.kind === 'estimate' ? doc.expiryDate : doc?.expectedDate) ?? '',
    challanType: doc?.challanType ?? '',
    referenceNo: doc?.referenceNo ?? '',
    overallDiscount: doc?.overallDiscountPaise ? paiseToInput(doc.overallDiscountPaise) : '',
    customerNotes: doc?.customerNotes ?? '',
    terms: doc?.terms ?? '',
    rows: doc?.lines.length ? rowsFromLines(doc.lines) : [blankRow()],
  };
}

/** Form → API input with every problem listed, plus the GST preview lines. */
export function salesDocInput(
  kind: SalesDocKind,
  form: SalesDocFormState,
): { input: SalesDocInput | null; preview: GstLineInput[]; problems: string[] } {
  const config = KINDS[kind];
  const problems: string[] = [];
  if (!form.customerId) problems.push('Choose a customer');
  if (!form.documentDate) problems.push('Enter the date');
  if (kind === 'challan' && !form.challanType) problems.push('Choose the challan type');
  if (form.secondDate && form.documentDate && form.secondDate < form.documentDate)
    problems.push(`${config.dateLabel} is before the ${config.one} date`);
  const built = salesLinesInput(form.rows, form.overallDiscount, config.one);
  problems.push(...built.problems);
  if (problems.length) return { input: null, preview: built.preview, problems };
  return {
    input: {
      customerId: form.customerId,
      documentDate: form.documentDate,
      ...(kind === 'estimate'
        ? { expiryDate: form.secondDate || null }
        : { expectedDate: form.secondDate || null }),
      ...(kind === 'challan' ? { challanType: form.challanType as ChallanType } : {}),
      referenceNo: form.referenceNo.trim() || null,
      overallDiscountPaise: built.overallPaise,
      customerNotes: form.customerNotes.trim() || null,
      terms: form.terms.trim() || null,
      lines: built.lines.map((l) => ({ ...l, sourceLineId: undefined })),
    },
    preview: built.preview,
    problems,
  };
}

/** Quantity left to invoice on a line (4 decimals). */
export function leftToInvoice(line: SalesDocLine): number {
  return Math.round((line.quantity - line.invoicedQuantity) * 10_000) / 10_000;
}

/**
 * Typed quantities in the convert dialog → lines to invoice, with problems.
 * Blank or 0 means "not now".
 */
export function convertLines(
  lines: SalesDocLine[],
  typed: Record<string, string>,
): { lines: Array<{ lineId: string; quantity: number }>; problems: string[] } {
  const problems: string[] = [];
  const out: Array<{ lineId: string; quantity: number }> = [];
  for (const line of lines) {
    const text = (typed[line.id] ?? '').trim();
    if (!text) continue;
    const qty = Number(text);
    if (!/^\d+(\.\d{1,4})?$/.test(text))
      problems.push(`Line ${line.lineNo}: quantity must be a number`);
    else if (qty > leftToInvoice(line))
      problems.push(`Line ${line.lineNo}: only ${leftToInvoice(line)} left to invoice`);
    else if (qty > 0) out.push({ lineId: line.id, quantity: qty });
  }
  if (!out.length && !problems.length) problems.push('Enter a quantity to invoice');
  return { lines: out, problems };
}

// ---------- recurring invoices ----------

export interface RecurringFormState {
  name: string;
  customerId: string;
  frequency: Frequency;
  every: string;
  startDate: string;
  endDate: string;
  action: 'draft' | 'post';
  termsDays: string;
  referenceNo: string;
  overallDiscount: string;
  customerNotes: string;
  terms: string;
  rows: InvoiceRow[];
}

export function recurringFormFrom(
  profile: RecurringInvoiceView | null,
  today: string,
): RecurringFormState {
  return {
    name: profile?.name ?? '',
    customerId: profile?.customerId ?? '',
    frequency: profile?.frequency ?? 'monthly',
    every: String(profile?.every ?? 1),
    startDate: profile?.startDate ?? today,
    endDate: profile?.endDate ?? '',
    action: profile?.action ?? 'draft',
    termsDays: profile?.paymentTermsDays != null ? String(profile.paymentTermsDays) : '',
    referenceNo: profile?.referenceNo ?? '',
    overallDiscount: profile?.overallDiscountPaise
      ? paiseToInput(profile.overallDiscountPaise)
      : '',
    customerNotes: profile?.customerNotes ?? '',
    terms: profile?.terms ?? '',
    rows: profile?.lines.length
      ? profile.lines.map((l) => ({
          ...blankRow(),
          itemId: l.itemId ?? '',
          description: l.description ?? '',
          hsnSac: l.hsnSac ?? '',
          isService: l.isService ?? false,
          quantity: String(l.quantity),
          unit: l.unit ?? '',
          price: l.unitPricePaise !== undefined ? paiseToInput(l.unitPricePaise) || '0' : '',
          discount: l.discountPaise ? paiseToInput(l.discountPaise) : '',
          taxCode: l.taxCode ?? '',
          accountId: l.accountId ?? '',
        }))
      : [blankRow()],
  };
}

export function recurringInput(form: RecurringFormState): {
  input: RecurringInvoiceInput | null;
  preview: GstLineInput[];
  problems: string[];
} {
  const problems: string[] = [];
  if (!form.name.trim()) problems.push('Enter a name for the schedule');
  if (!form.customerId) problems.push('Choose a customer');
  if (!form.startDate) problems.push('Enter the start date');
  const every = Number(form.every);
  if (!Number.isInteger(every) || every < 1 || every > 36)
    problems.push('Repeat every must be a whole number from 1 to 36');
  if (form.endDate && form.startDate && form.endDate < form.startDate)
    problems.push('The end date is before the start date');
  const built = salesLinesInput(form.rows, form.overallDiscount);
  problems.push(...built.problems);
  if (problems.length) return { input: null, preview: built.preview, problems };
  return {
    input: {
      name: form.name.trim(),
      customerId: form.customerId,
      frequency: form.frequency,
      every,
      startDate: form.startDate,
      endDate: form.endDate || null,
      action: form.action,
      paymentTermsDays: form.termsDays === '' ? null : Number(form.termsDays),
      referenceNo: form.referenceNo.trim() || null,
      overallDiscountPaise: built.overallPaise,
      customerNotes: form.customerNotes.trim() || null,
      terms: form.terms.trim() || null,
      lines: built.lines.map((l) => ({ ...l, sourceLineId: undefined })),
    },
    preview: built.preview,
    problems,
  };
}
