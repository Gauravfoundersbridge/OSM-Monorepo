/** Phase 9 invoicing (Build Spec 1 §6.6, §9 `invoices`, §10 invoicing rules). */

export type InvoiceStatus = 'draft' | 'issued' | 'cancelled';
export type EinvoiceStatus = 'not_applicable' | 'pending' | 'generated';

export interface Invoice {
  id: string;
  orderId: string;
  orderNo: string;
  invoiceNo: string;
  invoiceDate: string;
  gstin: string;
  placeOfSupplyState: string;
  supplyType: 'intra' | 'inter';
  isB2b: boolean;
  buyerGstin: string | null;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalPaise: number;
  roundOffPaise: number;
  einvoiceStatus: EinvoiceStatus;
  ewayBillNo: string | null;
  status: InvoiceStatus;
}

export interface InvoiceLine {
  lineNo: number;
  sku: string;
  title: string;
  hsnCode: string | null;
  qty: number;
  unitPricePaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxRate: number | string;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface InvoiceDetail extends Invoice {
  lines: InvoiceLine[];
}

export interface InvoicePage {
  items: Invoice[];
  nextCursor: string | null;
  total?: number;
}

export interface InvoiceListQuery {
  status?: InvoiceStatus;
  q?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

export interface InvoiceSeries {
  id: string;
  locationId: string;
  gstin: string;
  stateCode: string;
  prefix: string;
  financialYear: string;
  nextNo: number;
  isActive: boolean;
}

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  cancelled: 'Cancelled',
};

export const EINVOICE_LABELS: Record<EinvoiceStatus, string> = {
  not_applicable: 'Not applicable',
  pending: 'IRN pending',
  generated: 'IRN generated',
};

export const invoiceStatusTone = (status: InvoiceStatus): string =>
  status === 'issued' ? 'green' : status === 'cancelled' ? 'red' : 'grey';

export const supplyLabel = (invoice: Invoice): string =>
  `${invoice.supplyType === 'intra' ? 'Intra-state' : 'Inter-state'} · ${invoice.isB2b ? 'B2B' : 'B2C'}`;
