import { GstTreatment as ContactTreatment } from '../contacts/contacts.entities';
import { GstTreatment } from '../tax/gst-calculator';
import { roundPaise } from '../tax/rules/effective';
import { InvoiceDisplayStatus, InvoiceStatus } from './invoice.entities';

/**
 * Invoice arithmetic and rules — pure, unit-tested (Spec 3 §5 invoice form rules).
 */

/** The contact's GST treatment decides the invoice's tax treatment. */
export function invoiceTreatment(
  contact: ContactTreatment,
  options: { withPayment?: boolean } = {},
): GstTreatment {
  switch (contact) {
    case 'registered':
    case 'composition':
      return 'b2b';
    case 'unregistered':
    case 'consumer':
      return 'b2c';
    case 'overseas':
      return options.withPayment ? 'export_with_payment' : 'export_under_lut';
    case 'sez':
      return options.withPayment ? 'sez_with_payment' : 'sez_without_payment';
    case 'deemed_export':
      return 'deemed_export';
  }
}

/** Invoice date + payment terms (null or 0 = due on receipt). */
export function dueDateFrom(invoiceDate: string, termsDays: number | null): string {
  const d = new Date(`${invoiceDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (termsDays ?? 0));
  return d.toISOString().slice(0, 10);
}

/** Quantity × price, rounded to paise. */
export function lineGross(quantity: number, unitPricePaise: number): number {
  return roundPaise(quantity * unitPricePaise);
}

/**
 * Spreads a whole-invoice discount over lines in proportion to their value, so tax is
 * computed on the discounted value line by line; rounding leftovers go to the largest
 * remainders so the parts add up exactly.
 */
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

/** Draft / unpaid / overdue / partially paid / paid / void, for tabs and badges. */
export function displayStatus(
  invoice: { status: InvoiceStatus; totalPaise: number; balancePaise: number; dueDate: string },
  today: string,
): InvoiceDisplayStatus {
  if (invoice.status !== 'posted') return invoice.status;
  if (invoice.balancePaise === 0) return 'paid';
  if (invoice.dueDate < today) return 'overdue';
  return invoice.balancePaise < invoice.totalPaise ? 'partially_paid' : 'unpaid';
}

export interface PostingLine {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
  partyId?: string;
  taxCode?: string;
  gstRegistrationId?: string;
  subLedgerKind?: string;
  subLedgerId?: string;
  description?: string;
}

/**
 * The invoice's journal: Dr receivable (the total, as an open item of this invoice),
 * Cr income per account, and the tax and round-off lines from the GST engine.
 */
export function invoiceJournalLines(input: {
  invoiceId: string;
  customerId: string;
  gstRegistrationId: string;
  receivableAccountId: string;
  totalPaise: number;
  income: Array<{ accountId: string; taxablePaise: number; taxCode: string }>;
  tax: Array<{ accountId: string; debitPaise: number; creditPaise: number; head: string }>;
}): PostingLine[] {
  const lines: PostingLine[] = [
    {
      accountId: input.receivableAccountId,
      debitPaise: input.totalPaise,
      creditPaise: 0,
      partyId: input.customerId,
      subLedgerKind: 'invoice',
      subLedgerId: input.invoiceId,
      gstRegistrationId: input.gstRegistrationId,
    },
  ];
  const byAccount = new Map<string, { amount: number; taxCode: string }>();
  for (const line of input.income) {
    const key = `${line.accountId}|${line.taxCode}`;
    const hit = byAccount.get(key);
    byAccount.set(key, { amount: (hit?.amount ?? 0) + line.taxablePaise, taxCode: line.taxCode });
  }
  for (const [key, { amount, taxCode }] of byAccount)
    if (amount !== 0)
      lines.push({
        accountId: key.split('|')[0],
        debitPaise: 0,
        creditPaise: amount,
        partyId: input.customerId,
        taxCode,
        gstRegistrationId: input.gstRegistrationId,
      });
  for (const t of input.tax)
    lines.push({
      accountId: t.accountId,
      debitPaise: t.debitPaise,
      creditPaise: t.creditPaise,
      partyId: input.customerId,
      gstRegistrationId: input.gstRegistrationId,
      description: t.head.toUpperCase().replace('_', ' '),
    });
  return lines;
}
