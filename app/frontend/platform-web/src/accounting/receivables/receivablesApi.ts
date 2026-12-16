import { accountingClient as http } from '../../api/client';
import { InvoiceView } from '../invoices/invoiceTypes';
import {
  Allocation,
  Application,
  CreditNoteInput,
  CreditNotePage,
  CreditNoteTab,
  CreditNoteView,
  CustomerCredits,
  PaymentInput,
  PaymentPage,
  PaymentTab,
  PaymentView,
  RefundInput,
} from './receivableTypes';

/** Typed calls to `/books/payments-received`, `/books/credit-notes`, `/books/receivables`. */

export interface ListFilters<T extends string> {
  status?: T;
  customerId?: string;
  invoiceId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

const params = (entityId: string, filters: object) => ({
  entityId,
  ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '')),
});

// ---------- payments received ----------

export const listPayments = async (entityId: string, filters: ListFilters<PaymentTab> = {}) =>
  (await http.get<PaymentPage>('/books/payments-received', { params: params(entityId, filters) }))
    .data;
export const getPayment = async (id: string) =>
  (await http.get<PaymentView>(`/books/payments-received/${id}`)).data;
export const createPayment = async (entityId: string, input: PaymentInput) =>
  (await http.post<PaymentView>('/books/payments-received', { entityId, ...input })).data;
export const applyPayment = async (id: string, allocations: Allocation[], date?: string) =>
  (await http.post<PaymentView>(`/books/payments-received/${id}/apply`, { date, allocations }))
    .data;
export const refundPayment = async (id: string, input: RefundInput) =>
  (await http.post<PaymentView>(`/books/payments-received/${id}/refund`, input)).data;
export const voidPayment = async (id: string, reason: string) =>
  (await http.post<PaymentView>(`/books/payments-received/${id}/void`, { reason })).data;

// ---------- credit notes ----------

export const listCreditNotes = async (entityId: string, filters: ListFilters<CreditNoteTab> = {}) =>
  (await http.get<CreditNotePage>('/books/credit-notes', { params: params(entityId, filters) }))
    .data;
export const getCreditNote = async (id: string) =>
  (await http.get<CreditNoteView>(`/books/credit-notes/${id}`)).data;
export const createCreditNote = async (entityId: string, input: CreditNoteInput, post = false) =>
  (await http.post<CreditNoteView>('/books/credit-notes', { entityId, ...input, post })).data;
export const updateCreditNote = async (id: string, version: number, input: CreditNoteInput) =>
  (await http.patch<CreditNoteView>(`/books/credit-notes/${id}`, { version, ...input })).data;
export const deleteCreditNote = async (id: string): Promise<void> => {
  await http.delete(`/books/credit-notes/${id}`);
};
export const postCreditNote = async (id: string) =>
  (await http.post<CreditNoteView>(`/books/credit-notes/${id}/post`)).data;
export const applyCreditNote = async (id: string, allocations: Allocation[], date?: string) =>
  (await http.post<CreditNoteView>(`/books/credit-notes/${id}/apply`, { date, allocations })).data;
export const refundCreditNote = async (id: string, input: RefundInput) =>
  (await http.post<CreditNoteView>(`/books/credit-notes/${id}/refund`, input)).data;
export const voidCreditNote = async (id: string, reason: string) =>
  (await http.post<CreditNoteView>(`/books/credit-notes/${id}/void`, { reason })).data;

// ---------- receivables ----------

export const customerCredits = async (entityId: string, customerId: string) =>
  (
    await http.get<CustomerCredits>('/books/receivables/credits', {
      params: { entityId, customerId },
    })
  ).data;
export const undoApplication = async (id: string, date?: string) =>
  (await http.post<Application>(`/books/receivables/applications/${id}/undo`, { date })).data;
export const writeOffInvoice = async (id: string, date: string, reason: string) =>
  (await http.post<InvoiceView>(`/books/invoices/${id}/write-off`, { date, reason })).data;
