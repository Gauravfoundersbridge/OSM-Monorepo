/** Shapes of `/books/payments-received`, `/books/credit-notes`, `/books/receivables` (docs/accounting/10-b3c-payments-credit-notes.md). */
import { GstIssue, GstTreatment } from '../tax/taxTypes';
import { InvoiceLine, InvoiceLineInput } from '../invoices/invoiceTypes';

export type PaymentMode =
  'bank_transfer' | 'upi' | 'cheque' | 'cash' | 'card' | 'gateway' | 'other';

/** One use of a payment or credit: on an invoice, a refund, or a write-off. */
export interface Application {
  id: string;
  customerId: string;
  sourceKind: 'payment' | 'credit_note' | 'write_off';
  paymentId: string | null;
  creditNoteId: string | null;
  targetKind: 'invoice' | 'refund';
  invoiceId: string | null;
  amountPaise: number;
  appliedDate: string;
  refundAccountId: string | null;
  refundMode: PaymentMode | null;
  referenceNo: string | null;
  note: string | null;
  journalId: string | null;
  status: 'active' | 'undone';
  undoJournalId: string | null;
  undoneAt: string | null;
  sourceNo: string | null;
  invoiceNo: string | null;
  journalNo: string | null;
}

export interface Payment {
  id: string;
  entityId: string;
  customerId: string;
  customerName: string;
  paymentNo: string;
  paymentDate: string;
  status: 'posted' | 'void';
  mode: PaymentMode;
  referenceNo: string | null;
  chequeNo: string | null;
  chequeDate: string | null;
  depositAccountId: string;
  amountPaise: number;
  bankChargesPaise: number;
  tdsPaise: number;
  appliedPaise: number;
  refundedPaise: number;
  unappliedPaise: number;
  notes: string | null;
  journalId: string;
  voidedAt: string | null;
  voidReason: string | null;
  version: number;
}

export interface PaymentView extends Payment {
  depositAccountName: string;
  journalNo: string | null;
  applications: Application[];
}

export type PaymentTab = 'all' | 'posted' | 'void' | 'unapplied';

export interface PaymentPage {
  items: Payment[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<PaymentTab, number>;
}

export interface Allocation {
  invoiceId: string;
  amountPaise: number;
}

export interface PaymentInput {
  customerId: string;
  paymentDate: string;
  mode: PaymentMode;
  referenceNo?: string;
  chequeNo?: string;
  chequeDate?: string;
  depositAccountId: string;
  amountPaise: number;
  bankChargesPaise?: number;
  tdsPaise?: number;
  notes?: string;
  /** Foreign customers (B7): the amount in their currency; allocations are then in it too. */
  fcAmountPaise?: number;
  allocations: Allocation[];
}

export interface RefundInput {
  date: string;
  amountPaise: number;
  accountId: string;
  mode: PaymentMode;
  referenceNo?: string;
  note?: string;
}

export type CreditNoteReason =
  'sales_return' | 'discount' | 'price_correction' | 'deficiency' | 'cancellation' | 'other';
export type CreditNoteStatus = 'draft' | 'open' | 'closed' | 'void';
export type CreditNoteTab = 'all' | CreditNoteStatus;

export interface CreditNote {
  id: string;
  entityId: string;
  gstRegistrationId: string;
  customerId: string;
  customerName: string;
  invoiceId: string | null;
  creditNoteNo: string | null;
  creditNoteDate: string;
  status: 'draft' | 'posted' | 'void';
  displayStatus: CreditNoteStatus;
  reason: CreditNoteReason;
  referenceNo: string | null;
  gstTreatment: GstTreatment;
  placeOfSupply: string;
  customerGstin: string | null;
  supplyType: 'intra' | 'inter' | null;
  gstr1Table: string | null;
  originalInvoiceNo: string | null;
  originalInvoiceDate: string | null;
  subtotalPaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  appliedPaise: number;
  refundedPaise: number;
  balancePaise: number;
  einvoiceRequired: boolean;
  notes: string | null;
  journalId: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  version: number;
}

export interface CreditNoteView extends CreditNote {
  lines: InvoiceLine[];
  journalNo: string | null;
  applications: Application[];
  issues: GstIssue[];
}

export interface CreditNotePage {
  items: CreditNote[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<CreditNoteTab, number>;
}

export interface CreditNoteInput {
  customerId?: string;
  invoiceId?: string | null;
  creditNoteDate?: string;
  reason?: CreditNoteReason;
  referenceNo?: string | null;
  placeOfSupply?: string;
  overallDiscountPaise?: number;
  notes?: string | null;
  lines?: InvoiceLineInput[];
}

export interface CustomerCredits {
  payments: Array<{ id: string; paymentNo: string; paymentDate: string; unappliedPaise: number }>;
  creditNotes: Array<{
    id: string;
    creditNoteNo: string;
    creditNoteDate: string;
    balancePaise: number;
  }>;
  totalPaise: number;
}
