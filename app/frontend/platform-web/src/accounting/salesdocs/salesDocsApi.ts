import { accountingClient as http } from '../../api/client';
import { InvoiceView } from '../invoices/invoiceTypes';
import {
  ConvertInput,
  RecurringInvoice,
  RecurringInvoiceInput,
  RecurringInvoiceView,
  SalesDocInput,
  SalesDocKind,
  SalesDocPage,
  SalesDocView,
} from './salesDocTypes';

/** Typed calls to `/books/sales-documents` and `/books/recurring-invoices`. */

export interface SalesDocFilters {
  status?: string;
  customerId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

const clean = (o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));

export const listSalesDocs = async (
  entityId: string,
  kind: SalesDocKind,
  filters: SalesDocFilters = {},
) =>
  (
    await http.get<SalesDocPage>('/books/sales-documents', {
      params: clean({ entityId, kind, ...filters }),
    })
  ).data;
export const getSalesDoc = async (id: string) =>
  (await http.get<SalesDocView>(`/books/sales-documents/${id}`)).data;
export const createSalesDoc = async (
  entityId: string,
  kind: SalesDocKind,
  input: SalesDocInput,
  issue = false,
) =>
  (await http.post<SalesDocView>('/books/sales-documents', { entityId, kind, ...input, issue }))
    .data;
export const updateSalesDoc = async (id: string, version: number, input: SalesDocInput) =>
  (await http.patch<SalesDocView>(`/books/sales-documents/${id}`, { version, ...input })).data;
export const deleteSalesDoc = async (id: string): Promise<void> => {
  await http.delete(`/books/sales-documents/${id}`);
};
/** issue, accept, decline, close, reopen, cancel, mark-returned. */
export const salesDocAction = async (id: string, action: string, note?: string) =>
  (await http.post<SalesDocView>(`/books/sales-documents/${id}/${action}`, note ? { note } : {}))
    .data;
export const convertToInvoice = async (id: string, input: ConvertInput) =>
  (await http.post<InvoiceView>(`/books/sales-documents/${id}/convert-to-invoice`, input)).data;
export const convertToSalesOrder = async (id: string) =>
  (await http.post<SalesDocView>(`/books/sales-documents/${id}/convert-to-sales-order`)).data;

export const listRecurringInvoices = async (
  entityId: string,
  filters: { status?: string; customerId?: string } = {},
) =>
  (
    await http.get<RecurringInvoice[]>('/books/recurring-invoices', {
      params: clean({ entityId, ...filters }),
    })
  ).data;
export const getRecurringInvoice = async (id: string) =>
  (await http.get<RecurringInvoiceView>(`/books/recurring-invoices/${id}`)).data;
export const createRecurringInvoice = async (entityId: string, input: RecurringInvoiceInput) =>
  (await http.post<RecurringInvoiceView>('/books/recurring-invoices', { entityId, ...input })).data;
export const updateRecurringInvoice = async (
  id: string,
  version: number,
  input: RecurringInvoiceInput,
) =>
  (await http.patch<RecurringInvoiceView>(`/books/recurring-invoices/${id}`, { version, ...input }))
    .data;
export const deleteRecurringInvoice = async (id: string): Promise<void> => {
  await http.delete(`/books/recurring-invoices/${id}`);
};
/** pause, resume, stop, run. */
export const recurringAction = async (id: string, action: 'pause' | 'resume' | 'stop' | 'run') =>
  (await http.post<RecurringInvoiceView>(`/books/recurring-invoices/${id}/${action}`)).data;
