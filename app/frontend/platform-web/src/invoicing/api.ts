import { apiClient } from '../api/client';
import { saveBlob } from '../orders/api';
import { Invoice, InvoiceDetail, InvoiceListQuery, InvoicePage, InvoiceSeries } from './types';

const params = (query: object): Record<string, string | number> => {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== null && value !== '') out[key] = value as never;
  return out;
};

const asArray = <T>(data: { items?: T[] } | T[] | null | undefined): T[] =>
  Array.isArray(data) ? data : (data?.items ?? []);

export async function listInvoices(query: InvoiceListQuery = {}): Promise<InvoicePage> {
  const data = (
    await apiClient.get<Partial<InvoicePage>>('/v1/invoices', { params: params(query) })
  ).data;
  return {
    items: data?.items ?? [],
    nextCursor: data?.nextCursor ?? null,
    total: data?.total,
  };
}

export async function getInvoice(id: string): Promise<InvoiceDetail> {
  const data = (await apiClient.get<InvoiceDetail>(`/v1/invoices/${id}`)).data;
  return { ...data, lines: data.lines ?? [] };
}

export async function listOrderInvoices(orderId: string): Promise<Invoice[]> {
  return asArray((await apiClient.get<Invoice[]>(`/v1/orders/${orderId}/invoices`)).data);
}

export async function issueOrderInvoice(orderId: string): Promise<Invoice> {
  return (await apiClient.post<Invoice>(`/v1/orders/${orderId}/invoice`, {})).data;
}

/** Fetches the PDF through the API client (tenant headers) and saves it. */
export async function downloadInvoicePdf(invoice: { id: string; invoiceNo: string }) {
  const response = await apiClient.get<Blob>(`/v1/invoices/${invoice.id}/pdf`, {
    responseType: 'blob',
  });
  saveBlob(response.data, `${invoice.invoiceNo.replace(/[^\w.-]+/g, '-')}.pdf`);
}

export async function listInvoiceSeries(): Promise<InvoiceSeries[]> {
  return asArray((await apiClient.get<InvoiceSeries[]>('/v1/invoice-series')).data);
}

export async function createInvoiceSeries(input: {
  locationId: string;
  gstin: string;
  prefix: string;
}): Promise<InvoiceSeries> {
  return (await apiClient.post<InvoiceSeries>('/v1/invoice-series', input)).data;
}

export async function updateInvoiceSeries(
  id: string,
  changes: { prefix?: string; isActive?: boolean },
): Promise<InvoiceSeries> {
  return (await apiClient.patch<InvoiceSeries>(`/v1/invoice-series/${id}`, changes)).data;
}
