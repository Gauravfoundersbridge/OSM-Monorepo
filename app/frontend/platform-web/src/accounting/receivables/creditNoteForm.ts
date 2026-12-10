import { paiseToInput } from '../../shared/format';
import { blankRow, InvoiceRow, rowsFromLines, salesLinesInput } from '../invoices/invoiceForm';
import { InvoiceView } from '../invoices/invoiceTypes';
import { GstLineInput } from '../tax/taxTypes';
import { CreditNoteInput, CreditNoteReason, CreditNoteView } from './receivableTypes';

export interface CreditNoteFormState {
  customerId: string;
  invoiceId: string;
  creditNoteDate: string;
  reason: CreditNoteReason;
  referenceNo: string;
  overallDiscount: string;
  notes: string;
  rows: InvoiceRow[];
}

/** Lines copied from the invoice; the account is left to the reason (Sales returns for returns). */
export function rowsFromInvoice(invoice: InvoiceView): InvoiceRow[] {
  return rowsFromLines(invoice.lines).map((r) => ({
    ...r,
    accountId: '',
    sourceLineId: undefined,
  }));
}

export function creditNoteFormFrom(
  note: CreditNoteView | null,
  invoice: InvoiceView | null,
  today: string,
  customerId = '',
): CreditNoteFormState {
  return {
    customerId: note?.customerId ?? invoice?.customerId ?? customerId,
    invoiceId: note?.invoiceId ?? invoice?.id ?? '',
    creditNoteDate: note?.creditNoteDate ?? today,
    reason: note?.reason ?? 'sales_return',
    referenceNo: note?.referenceNo ?? '',
    overallDiscount: note
      ? note.overallDiscountPaise
        ? paiseToInput(note.overallDiscountPaise)
        : ''
      : invoice?.overallDiscountPaise
        ? paiseToInput(invoice.overallDiscountPaise)
        : '',
    notes: note?.notes ?? '',
    rows: note?.lines.length
      ? rowsFromLines(note.lines).map((r) => ({ ...r, accountId: '' }))
      : invoice
        ? rowsFromInvoice(invoice)
        : [blankRow()],
  };
}

/**
 * Form → API input with every problem listed, plus the GST preview lines. Accounts are not
 * sent: the service picks them from the reason (returns → Sales returns, else the sales account).
 */
export function creditNoteInput(
  form: CreditNoteFormState,
  invoice: InvoiceView | null,
): { input: CreditNoteInput | null; preview: GstLineInput[]; problems: string[] } {
  const problems: string[] = [];
  if (!form.customerId && !form.invoiceId) problems.push('Choose a customer or an invoice');
  if (!form.creditNoteDate) problems.push('Enter the credit note date');
  if (invoice && form.creditNoteDate && form.creditNoteDate < invoice.invoiceDate)
    problems.push(`The credit note is dated before ${invoice.invoiceNo}`);
  const built = salesLinesInput(form.rows, form.overallDiscount, 'credit note');
  problems.push(...built.problems);
  if (problems.length) return { input: null, preview: built.preview, problems };
  return {
    input: {
      customerId: form.invoiceId ? undefined : form.customerId,
      invoiceId: form.invoiceId || null,
      creditNoteDate: form.creditNoteDate,
      reason: form.reason,
      referenceNo: form.referenceNo.trim() || null,
      overallDiscountPaise: built.overallPaise,
      notes: form.notes.trim() || null,
      lines: built.lines.map((l) => ({ ...l, accountId: undefined, sourceLineId: undefined })),
    },
    preview: built.preview,
    problems,
  };
}
