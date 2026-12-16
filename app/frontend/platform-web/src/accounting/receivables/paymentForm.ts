import { BadgeTone } from '../../shared/ui';
import { formatInr, parseRupees } from '../../shared/format';
import { Invoice } from '../invoices/invoiceTypes';
import { Account } from '../types';
import {
  Allocation,
  CreditNoteReason,
  CreditNoteStatus,
  PaymentInput,
  PaymentMode,
} from './receivableTypes';

export const MODE_LABELS: Record<PaymentMode, string> = {
  bank_transfer: 'Bank transfer (NEFT/RTGS/IMPS)',
  upi: 'UPI',
  cheque: 'Cheque',
  cash: 'Cash',
  card: 'Card',
  gateway: 'Payment gateway',
  other: 'Other',
};

export const REASON_LABELS: Record<CreditNoteReason, string> = {
  sales_return: 'Sales return',
  discount: 'Discount after sale',
  price_correction: 'Price correction',
  deficiency: 'Deficiency in service',
  cancellation: 'Cancellation',
  other: 'Other',
};

export const CREDIT_STATUS_LABELS: Record<CreditNoteStatus, string> = {
  draft: 'Draft',
  open: 'Open',
  closed: 'Closed',
  void: 'Void',
};
export const CREDIT_STATUS_TONES: Record<CreditNoteStatus, BadgeTone> = {
  draft: 'neutral',
  open: 'warning',
  closed: 'success',
  void: 'neutral',
};

/** Bank and cash accounts a payment can go into (or a refund come out of). */
export function moneyAccounts(accounts: Account[]): Account[] {
  return accounts.filter(
    (a) => a.isActive && (a.isBank || a.accountType === 'bank' || a.accountType === 'cash'),
  );
}

/** Posted invoices with something left to pay. */
export function openInvoices(invoices: Invoice[]): Invoice[] {
  return invoices.filter((i) => i.status === 'posted' && i.balancePaise > 0);
}

/** Same rule as the service: oldest due date first, then invoice date, then number. */
export function autoAllocate(invoices: Invoice[], amountPaise: number): Record<string, number> {
  const sorted = [...invoices].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.invoiceDate.localeCompare(b.invoiceDate) ||
      (a.invoiceNo ?? '').localeCompare(b.invoiceNo ?? ''),
  );
  const out: Record<string, number> = {};
  let left = amountPaise;
  for (const inv of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, inv.balancePaise);
    if (take > 0) out[inv.id] = take;
    left -= take;
  }
  return out;
}

export interface PaymentFormState {
  customerId: string;
  paymentDate: string;
  mode: PaymentMode;
  referenceNo: string;
  chequeNo: string;
  chequeDate: string;
  depositAccountId: string;
  amount: string;
  bankCharges: string;
  tds: string;
  notes: string;
  /** Rupees typed per invoice id. */
  allocations: Record<string, string>;
  /** The user typed amounts against invoices; stop filling them automatically. */
  allocationsTouched: boolean;
}

export function blankPayment(today: string, customerId = ''): PaymentFormState {
  return {
    customerId,
    paymentDate: today,
    mode: 'bank_transfer',
    referenceNo: '',
    chequeNo: '',
    chequeDate: '',
    depositAccountId: '',
    amount: '',
    bankCharges: '',
    tds: '',
    notes: '',
    allocations: {},
    allocationsTouched: false,
  };
}

const money = (text: string) => (text.trim() ? parseRupees(text) : 0);

/** What the customer is credited with: amount received + TDS they kept. */
export function creditOf(form: PaymentFormState): number {
  return (money(form.amount) ?? 0) + (money(form.tds) ?? 0);
}

export interface PaymentSummary {
  creditPaise: number;
  appliedPaise: number;
  excessPaise: number;
  depositPaise: number;
}

/**
 * Form → API input, with every problem listed and the running summary (applied / excess).
 * `eligible` are the open invoices dated on or before the payment.
 */
export function paymentInput(
  form: PaymentFormState,
  eligible: Invoice[],
): { input: PaymentInput | null; problems: string[]; summary: PaymentSummary } {
  const problems: string[] = [];
  const amount = money(form.amount);
  const charges = money(form.bankCharges);
  const tds = money(form.tds);
  if (!form.customerId) problems.push('Choose a customer');
  if (!form.paymentDate) problems.push('Enter the payment date');
  if (amount === null) problems.push('Amount must be rupees with up to 2 decimals');
  else if (amount <= 0) problems.push('Enter the amount received');
  if (charges === null) problems.push('Bank charges must be rupees with up to 2 decimals');
  if (tds === null) problems.push('TDS must be rupees with up to 2 decimals');
  if ((charges ?? 0) > (amount ?? 0)) problems.push('Bank charges are more than the amount');
  if (!form.depositAccountId) problems.push('Choose the account the money went into');
  if (form.mode === 'cheque' && !form.chequeNo.trim()) problems.push('Enter the cheque number');

  const allocations: Allocation[] = [];
  for (const inv of eligible) {
    const text = form.allocations[inv.id] ?? '';
    if (!text.trim()) continue;
    const value = parseRupees(text);
    if (value === null) problems.push(`${inv.invoiceNo}: amount must be rupees`);
    else if (value > inv.balancePaise)
      problems.push(`${inv.invoiceNo}: more than its balance of ${formatInr(inv.balancePaise)}`);
    else if (value > 0) allocations.push({ invoiceId: inv.id, amountPaise: value });
  }
  const creditPaise = (amount ?? 0) + (tds ?? 0);
  const appliedPaise = allocations.reduce((a, x) => a + x.amountPaise, 0);
  if (appliedPaise > creditPaise)
    problems.push(
      `Applied ${formatInr(appliedPaise)} is more than the ${formatInr(creditPaise)} received (with TDS)`,
    );
  const summary = {
    creditPaise,
    appliedPaise,
    excessPaise: Math.max(0, creditPaise - appliedPaise),
    depositPaise: (amount ?? 0) - (charges ?? 0),
  };
  if (problems.length) return { input: null, problems, summary };
  return {
    input: {
      customerId: form.customerId,
      paymentDate: form.paymentDate,
      mode: form.mode,
      referenceNo: form.referenceNo.trim() || undefined,
      chequeNo: form.mode === 'cheque' ? form.chequeNo.trim() : undefined,
      chequeDate: form.mode === 'cheque' && form.chequeDate ? form.chequeDate : undefined,
      depositAccountId: form.depositAccountId,
      amountPaise: amount!,
      bankChargesPaise: charges || undefined,
      tdsPaise: tds || undefined,
      notes: form.notes.trim() || undefined,
      allocations,
    },
    problems,
    summary,
  };
}

/** Amounts typed against invoices in an apply dialog → allocations, with problems. */
export function allocationsFrom(
  typed: Record<string, string>,
  invoices: Invoice[],
  availablePaise: number,
): { allocations: Allocation[]; problems: string[]; totalPaise: number } {
  const problems: string[] = [];
  const allocations: Allocation[] = [];
  for (const inv of invoices) {
    const text = typed[inv.id] ?? '';
    if (!text.trim()) continue;
    const value = parseRupees(text);
    if (value === null) problems.push(`${inv.invoiceNo}: amount must be rupees`);
    else if (value > inv.balancePaise)
      problems.push(`${inv.invoiceNo}: more than its balance of ${formatInr(inv.balancePaise)}`);
    else if (value > 0) allocations.push({ invoiceId: inv.id, amountPaise: value });
  }
  const totalPaise = allocations.reduce((a, x) => a + x.amountPaise, 0);
  if (totalPaise > availablePaise)
    problems.push(
      `${formatInr(totalPaise)} is more than the ${formatInr(availablePaise)} available`,
    );
  if (!allocations.length && !problems.length) problems.push('Enter an amount against an invoice');
  return { allocations, problems, totalPaise };
}
