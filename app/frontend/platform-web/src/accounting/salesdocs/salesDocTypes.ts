/** Shapes of `/books/sales-documents` and `/books/recurring-invoices` (docs/accounting/12-b3d-sales-documents.md). */
import { InvoiceLine, InvoiceLineInput } from '../invoices/invoiceTypes';
import { Address } from '../contacts/contactTypes';
import { GstIssue, GstTreatment } from '../tax/taxTypes';

export type SalesDocKind = 'estimate' | 'sales_order' | 'challan';
export type SalesDocStatus =
  | 'draft'
  | 'sent'
  | 'accepted'
  | 'declined'
  | 'converted'
  | 'open'
  | 'closed'
  | 'cancelled'
  | 'returned';
export type SalesDocDisplayStatus =
  SalesDocStatus | 'expired' | 'confirmed' | 'delivered' | 'partially_invoiced' | 'invoiced';
export type SalesDocAction =
  | 'edit'
  | 'delete'
  | 'issue'
  | 'accept'
  | 'decline'
  | 'convert_to_invoice'
  | 'convert_to_sales_order'
  | 'close'
  | 'reopen'
  | 'cancel'
  | 'mark_returned';
export type ChallanType =
  | 'supply_on_approval'
  | 'job_work'
  | 'stock_transfer'
  | 'exhibition'
  | 'supply_of_liquid_gas'
  | 'other';

export interface SalesDoc {
  id: string;
  entityId: string;
  gstRegistrationId: string;
  customerId: string;
  customerName: string;
  kind: SalesDocKind;
  documentNo: string | null;
  documentDate: string;
  status: SalesDocStatus;
  displayStatus: SalesDocDisplayStatus;
  expiryDate: string | null;
  expectedDate: string | null;
  challanType: ChallanType | null;
  referenceNo: string | null;
  sourceDocumentId: string | null;
  convertedInvoiceId: string | null;
  convertedDocumentId: string | null;
  gstTreatment: GstTreatment;
  placeOfSupply: string;
  customerGstin: string | null;
  supplyType: 'intra' | 'inter' | null;
  billingAddress: Address | null;
  shippingAddress: Address | null;
  paymentTermsDays: number | null;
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
  customerNotes: string | null;
  terms: string | null;
  statusNote: string | null;
  version: number;
}

export interface SalesDocLine extends InvoiceLine {
  invoicedQuantity: number;
}

export interface SalesDocView extends SalesDoc {
  lines: SalesDocLine[];
  actions: SalesDocAction[];
  invoices: Array<{
    id: string;
    invoiceNo: string | null;
    invoiceDate: string;
    status: string;
    totalPaise: number;
  }>;
  sourceDocumentNo: string | null;
  convertedDocumentNo: string | null;
  issues: GstIssue[];
}

export interface SalesDocPage {
  items: SalesDoc[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
}

export interface SalesDocInput {
  customerId?: string;
  documentDate?: string;
  expiryDate?: string | null;
  expectedDate?: string | null;
  challanType?: ChallanType;
  referenceNo?: string | null;
  placeOfSupply?: string;
  paymentTermsDays?: number | null;
  overallDiscountPaise?: number;
  customerNotes?: string | null;
  terms?: string | null;
  lines?: InvoiceLineInput[];
}

export interface ConvertInput {
  invoiceDate?: string;
  lines?: Array<{ lineId: string; quantity: number }>;
  post?: boolean;
}

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export interface RecurringInvoice {
  id: string;
  entityId: string;
  name: string;
  customerId: string;
  customerName: string;
  gstRegistrationId: string | null;
  frequency: Frequency;
  every: number;
  startDate: string;
  endDate: string | null;
  nextRunDate: string | null;
  lastRunDate: string | null;
  runsCount: number;
  status: 'active' | 'paused' | 'ended';
  action: 'draft' | 'post';
  paymentTermsDays: number | null;
  referenceNo: string | null;
  placeOfSupply: string | null;
  overallDiscountPaise: number;
  customerNotes: string | null;
  terms: string | null;
  lines: InvoiceLineInput[];
  totalPaise: number;
  lastError: string | null;
  version: number;
}

export interface RecurringInvoiceView extends RecurringInvoice {
  invoices: Array<{
    id: string;
    invoiceNo: string | null;
    invoiceDate: string;
    status: string;
    totalPaise: number;
  }>;
}

export interface RecurringInvoiceInput {
  name?: string;
  customerId?: string;
  frequency?: Frequency;
  every?: number;
  startDate?: string;
  endDate?: string | null;
  action?: 'draft' | 'post';
  paymentTermsDays?: number | null;
  referenceNo?: string | null;
  overallDiscountPaise?: number;
  customerNotes?: string | null;
  terms?: string | null;
  lines?: InvoiceLineInput[];
}
