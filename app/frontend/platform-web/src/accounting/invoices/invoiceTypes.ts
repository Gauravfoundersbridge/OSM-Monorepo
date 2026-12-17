/** Shapes of `/books/invoices` (docs/accounting/08-b3b-invoices.md). */
import { Address } from '../contacts/contactTypes';
import { GstIssue, GstTreatment } from '../tax/taxTypes';
import type { Application } from '../receivables/receivableTypes';

export type InvoiceStatus = 'draft' | 'posted' | 'void';
export type InvoiceDisplayStatus =
  'draft' | 'unpaid' | 'overdue' | 'partially_paid' | 'paid' | 'void';
export type InvoiceTab = 'all' | InvoiceDisplayStatus;

export interface InvoiceLine {
  id: string;
  lineNo: number;
  itemId: string | null;
  description: string | null;
  hsnSac: string | null;
  isService: boolean;
  quantity: number;
  unit: string | null;
  unitPricePaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
  taxablePaise: number;
  taxCode: string;
  rateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  amountPaise: number;
  accountId: string;
  /** Foreign invoices (B7): price and amount in the customer's currency. */
  fcUnitPricePaise?: number | null;
  fcAmountPaise?: number | null;
  /** The sales order or challan line it invoices (B3d). */
  sourceLineId?: string | null;
}

export interface Invoice {
  id: string;
  entityId: string;
  gstRegistrationId: string;
  customerId: string;
  customerName: string;
  invoiceNo: string | null;
  invoiceDate: string;
  dueDate: string;
  paymentTermsDays: number | null;
  referenceNo: string | null;
  status: InvoiceStatus;
  displayStatus: InvoiceDisplayStatus;
  gstTreatment: GstTreatment;
  placeOfSupply: string;
  customerGstin: string | null;
  reverseCharge: boolean;
  supplyType: 'intra' | 'inter' | null;
  gstr1Table: string | null;
  billingAddress: Address | null;
  shippingAddress: Address | null;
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
  balancePaise: number;
  /** B7: INR unless the customer deals in another currency. */
  currency: string;
  exchangeRate: string;
  fcTotalPaise: number | null;
  fcBalancePaise: number | null;
  /** OMS orders: collected through the gateway, the COD courier or the marketplace. */
  collectedVia?: 'prepaid' | 'cod' | 'marketplace' | null;
  orderRef?: string | null;
  einvoiceRequired: boolean;
  ewayBillRequired: boolean;
  customerNotes: string | null;
  terms: string | null;
  source: string;
  /** Estimate, sales order or challan it was made from (B3d). */
  sourceDocumentId?: string | null;
  /** Recurring invoice schedule that made it (B3d). */
  recurringProfileId?: string | null;
  clonedFromId: string | null;
  journalId: string | null;
  postedAt: string | null;
  sentAt: string | null;
  /** No payment reminders for this invoice (B3e), with the reason. */
  remindersStopped: boolean;
  remindersStopReason: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  version: number;
}

export interface InvoiceView extends Invoice {
  lines: InvoiceLine[];
  journalNo: string | null;
  /** Payments, credit notes, write-offs on the invoice (B3c), undone ones included. */
  applications: Application[];
  issues: GstIssue[];
}

export interface InvoicePage {
  items: Invoice[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<InvoiceTab, number>;
}

export interface InvoiceLineInput {
  itemId?: string;
  description?: string;
  hsnSac?: string;
  isService?: boolean;
  quantity: number;
  unit?: string;
  unitPricePaise?: number;
  discountPaise?: number;
  taxCode?: string;
  accountId?: string;
  sourceLineId?: string;
}

export interface InvoiceInput {
  customerId?: string;
  gstRegistrationId?: string;
  invoiceDate?: string;
  dueDate?: string;
  paymentTermsDays?: number | null;
  referenceNo?: string | null;
  gstTreatment?: GstTreatment;
  placeOfSupply?: string;
  overallDiscountPaise?: number;
  customerNotes?: string | null;
  terms?: string | null;
  /** Foreign customers: INR per unit; default the saved rate of the day. */
  exchangeRate?: string;
  lines?: InvoiceLineInput[];
}
