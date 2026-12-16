import { accountingClient as http } from '../../api/client';
import { InvoiceInput, InvoicePage, InvoiceTab, InvoiceView } from './invoiceTypes';

/** Typed calls to `/books/invoices`. */

export interface InvoiceFilters {
  status?: InvoiceTab;
  customerId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export const listInvoices = async (entityId: string, filters: InvoiceFilters = {}) =>
  (
    await http.get<InvoicePage>('/books/invoices', {
      params: {
        entityId,
        ...Object.fromEntries(
          Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''),
        ),
      },
    })
  ).data;
export const getInvoice = async (id: string) =>
  (await http.get<InvoiceView>(`/books/invoices/${id}`)).data;
export const createInvoice = async (entityId: string, input: InvoiceInput, post = false) =>
  (await http.post<InvoiceView>('/books/invoices', { entityId, ...input, post })).data;
export const updateInvoice = async (id: string, version: number, input: InvoiceInput) =>
  (await http.patch<InvoiceView>(`/books/invoices/${id}`, { version, ...input })).data;
export const deleteInvoice = async (id: string): Promise<void> => {
  await http.delete(`/books/invoices/${id}`);
};
export const postInvoice = async (id: string, overrideCreditLimit = false) =>
  (
    await http.post<InvoiceView>(
      `/books/invoices/${id}/post`,
      overrideCreditLimit ? { overrideCreditLimit } : {},
    )
  ).data;
export const voidInvoice = async (id: string, reason: string) =>
  (await http.post<InvoiceView>(`/books/invoices/${id}/void`, { reason })).data;
export const cloneInvoice = async (id: string) =>
  (await http.post<InvoiceView>(`/books/invoices/${id}/clone`)).data;
export const markInvoiceSent = async (id: string) =>
  (await http.post<InvoiceView>(`/books/invoices/${id}/mark-sent`)).data;
