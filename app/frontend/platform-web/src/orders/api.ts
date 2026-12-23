import axios from 'axios';
import { apiClient } from '../api/client';
import {
  BulkAction,
  BulkResult,
  CancelReason,
  CreateOrderInput,
  Customer,
  ImportJob,
  ImportMapping,
  ImportPreview,
  ImportSummary,
  ListResponse,
  Location,
  Order,
  OrderDetail,
  OrderNote,
  OrderPage,
  OrderStats,
  OrderStatus,
  PaymentMode,
  PincodeInfo,
  Reasons,
  Sku,
  TimelineItem,
} from './types';

/** Query for GET /v1/orders (contract: list shape, cursor paging, facets.status). */
export interface ListOrdersParams {
  status?: OrderStatus;
  statusIn?: string;
  paymentMode?: PaymentMode;
  channel?: string;
  source?: string;
  priority?: boolean;
  isB2b?: boolean;
  tag?: string;
  from?: string;
  to?: string;
  minTotalPaise?: number;
  maxTotalPaise?: number;
  pincode?: string;
  slaBreached?: boolean;
  /** Due within 2 h (addendum A12). */
  slaAtRisk?: boolean;
  splitParents?: boolean;
  /** Phase 9 risk filters. */
  riskBand?: 'low' | 'medium' | 'high';
  confirmationStatus?: 'awaiting_customer' | 'desk_call';
  search?: string;
  sort?: string;
  cursor?: string;
  limit?: number;
  /** Legacy page mode, used when no cursor is given. */
  page?: number;
  pageSize?: number;
}

const toPaise = (rupees: number | undefined): number | undefined =>
  rupees === undefined ? undefined : Math.round(rupees * 100);

/** Normalises a list response so older payloads (no facets / nextCursor) still render. */
function asList<T>(data: Partial<ListResponse<T>>): ListResponse<T> {
  return {
    ...data,
    items: data.items ?? [],
    total: data.total ?? data.items?.length ?? 0,
    nextCursor: data.nextCursor ?? null,
    facets: data.facets ?? {},
  };
}

/** The form works in rupees; the API takes whole paise (Build Spec 1 §9). */
export function toCreateOrderRequest(input: CreateOrderInput): Record<string, unknown> {
  const {
    orderNumber,
    shippingAmount,
    discountAmount,
    codChargeAmount,
    giftwrapAmount,
    lines,
    ...rest
  } = input;
  return {
    ...rest,
    channel: 'manual',
    orderNo: orderNumber,
    shippingChargedPaise: toPaise(shippingAmount),
    discountPaise: toPaise(discountAmount),
    codChargePaise: toPaise(codChargeAmount),
    giftwrapPaise: toPaise(giftwrapAmount),
    lines: lines.map(
      ({ name, quantity, unitPrice, discountAmount: lineDiscount, weightGrams, ...line }) => ({
        ...line,
        title: name,
        qty: quantity,
        unitPricePaise: toPaise(unitPrice),
        discountPaise: toPaise(lineDiscount),
        weightG: weightGrams,
      }),
    ),
  };
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  return (await apiClient.post<Order>('/v1/orders', toCreateOrderRequest(input))).data;
}

export async function listOrders(params: ListOrdersParams = {}): Promise<OrderPage> {
  return asList((await apiClient.get<OrderPage>('/v1/orders', { params })).data);
}

export async function listOrderExceptions(params: ListOrdersParams = {}): Promise<OrderPage> {
  return asList((await apiClient.get<OrderPage>('/v1/orders/exceptions', { params })).data);
}

export async function getOrder(id: string): Promise<OrderDetail> {
  return (await apiClient.get<OrderDetail>(`/v1/orders/${id}`)).data;
}

/** POST /v1/orders/:id/{confirm|hold|release|cancel|complete}; returns the order as GET does. */
export async function runOrderAction(
  id: string,
  action: string,
  body: { reasonCode?: string; note?: string; version?: number } = {},
): Promise<OrderDetail> {
  return (await apiClient.post<OrderDetail>(`/v1/orders/${id}/${action}`, body)).data;
}

export async function cancelOrder(
  id: string,
  reasonCode: CancelReason,
  note?: string,
): Promise<Order> {
  return runOrderAction(id, 'cancel', { reasonCode, note });
}

/** `extra` carries action parameters, e.g. `{ locationId }` or `{ courierAccountId, mode }`. */
export async function bulkOrderAction(
  action: BulkAction,
  ids: string[],
  reasonCode?: string,
  note?: string,
  extra: Record<string, unknown> = {},
): Promise<BulkResult> {
  return (
    await apiClient.post<BulkResult>(
      `/v1/orders/bulk/${action}`,
      { ids, reasonCode, note, ...extra },
      { timeout: 60000 },
    )
  ).data;
}

export async function getReasons(): Promise<Reasons> {
  return (await apiClient.get<Reasons>('/v1/orders/reasons')).data;
}

export async function getOrderStats(): Promise<OrderStats> {
  return (await apiClient.get<OrderStats>('/v1/orders/stats')).data;
}

// ---- Order record extras (tags, notes, timeline, edits) ----

export async function addTags(id: string, tags: string[]): Promise<string[]> {
  return (await apiClient.post<{ tags: string[] }>(`/v1/orders/${id}/tags`, { tags })).data.tags;
}

export async function removeTags(id: string, tags: string[]): Promise<string[]> {
  return (await apiClient.delete<{ tags: string[] }>(`/v1/orders/${id}/tags`, { data: { tags } }))
    .data.tags;
}

export async function listNotes(id: string): Promise<OrderNote[]> {
  return (await apiClient.get<{ items: OrderNote[] }>(`/v1/orders/${id}/notes`)).data.items ?? [];
}

export async function addNote(id: string, body: string, pinned = false): Promise<OrderNote> {
  return (await apiClient.post<OrderNote>(`/v1/orders/${id}/notes`, { body, pinned })).data;
}

export async function getTimeline(id: string): Promise<TimelineItem[]> {
  return (
    (await apiClient.get<{ items: TimelineItem[] }>(`/v1/orders/${id}/timeline`)).data.items ?? []
  );
}

/** PATCH header fields with optimistic locking; a 409 means someone changed the order meanwhile. */
export async function updateOrder(
  id: string,
  version: number,
  changes: Record<string, unknown>,
): Promise<OrderDetail> {
  return (
    await apiClient.patch<OrderDetail>(
      `/v1/orders/${id}`,
      { ...changes, version },
      { headers: { 'If-Match': String(version) } },
    )
  ).data;
}

export async function replaceLines(
  id: string,
  version: number,
  lines: Record<string, unknown>[],
): Promise<OrderDetail> {
  return (
    await apiClient.put<OrderDetail>(
      `/v1/orders/${id}/lines`,
      { lines, version },
      { headers: { 'If-Match': String(version) } },
    )
  ).data;
}

export async function updateShippingAddress(
  id: string,
  version: number,
  address: Record<string, unknown>,
): Promise<OrderDetail> {
  return (
    await apiClient.put<OrderDetail>(
      `/v1/orders/${id}/shipping-address`,
      { ...address, version },
      { headers: { 'If-Match': String(version) } },
    )
  ).data;
}

// ---- Master data and customers ----

export async function listLocations(): Promise<Location[]> {
  const data = (await apiClient.get<ListResponse<Location> | Location[]>('/v1/locations')).data;
  return Array.isArray(data) ? data : (data.items ?? []);
}

export async function searchSkus(search: string): Promise<Sku[]> {
  const data = (
    await apiClient.get<ListResponse<Sku> | Sku[]>('/v1/skus', { params: { search, limit: 10 } })
  ).data;
  return Array.isArray(data) ? data : (data.items ?? []);
}

export async function lookupPincode(pincode: string): Promise<PincodeInfo> {
  return (await apiClient.get<PincodeInfo>(`/v1/pincodes/${pincode}`)).data;
}

export async function listCustomers(
  params: { search?: string; cursor?: string; limit?: number } = {},
): Promise<ListResponse<Customer>> {
  return asList((await apiClient.get<ListResponse<Customer>>('/v1/customers', { params })).data);
}

// ---- Import ----

export async function importOrdersCsv(file: File): Promise<ImportSummary> {
  const form = new FormData();
  form.append('file', file);
  return (await apiClient.post<ImportSummary>('/v1/orders/import', form, { timeout: 60000 })).data;
}

export async function previewImport(
  file: File,
  mapping?: Record<string, string>,
): Promise<ImportPreview> {
  const form = new FormData();
  form.append('file', file);
  if (mapping) form.append('mapping', JSON.stringify(mapping));
  return (
    await apiClient.post<ImportPreview>('/v1/orders/import/preview', form, { timeout: 60000 })
  ).data;
}

export async function startImportJob(
  source: { previewId?: string; file?: File },
  mapping: Record<string, string>,
): Promise<{ jobId: string; status: string }> {
  if (source.file && !source.previewId) {
    const form = new FormData();
    form.append('file', source.file);
    form.append('mapping', JSON.stringify(mapping));
    return (await apiClient.post('/v1/orders/import/jobs', form, { timeout: 60000 })).data;
  }
  return (await apiClient.post('/v1/orders/import/jobs', { previewId: source.previewId, mapping }))
    .data;
}

export async function getImportJob(id: string): Promise<ImportJob> {
  return (await apiClient.get<ImportJob>(`/v1/orders/import/jobs/${id}`)).data;
}

export async function listImportMappings(): Promise<ImportMapping[]> {
  const data = (
    await apiClient.get<ListResponse<ImportMapping> | ImportMapping[]>('/v1/orders/import/mappings')
  ).data;
  return Array.isArray(data) ? data : (data.items ?? []);
}

export async function saveImportMapping(mapping: ImportMapping): Promise<ImportMapping> {
  return (await apiClient.post<ImportMapping>('/v1/orders/import/mappings', mapping)).data;
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export async function downloadImportErrors(jobId: string): Promise<void> {
  const response = await apiClient.get<Blob>(`/v1/orders/import/jobs/${jobId}/errors.csv`, {
    responseType: 'blob',
  });
  saveBlob(response.data, `import-${jobId}-errors.csv`);
}

/** Downloads the CSV or Excel template through the API client so tenant headers are sent. */
export async function downloadImportTemplate(format: 'csv' | 'xlsx' = 'csv'): Promise<void> {
  const path = format === 'xlsx' ? '/v1/orders/import/template.xlsx' : '/v1/orders/import/template';
  const response = await apiClient.get<Blob>(path, { responseType: 'blob' });
  saveBlob(response.data, `orders-import-template.${format}`);
}

export const isConflict = (error: unknown): boolean =>
  axios.isAxiosError(error) && error.response?.status === 409;

export const isNotFound = (error: unknown): boolean =>
  axios.isAxiosError(error) && error.response?.status === 404;

/** Turns the backend's standard error shape into readable messages. */
export function errorMessages(error: unknown): string[] {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      { errors?: string[]; exceptionMessage?: string | string[] } | undefined;
    if (data?.errors?.length) return data.errors;
    if (Array.isArray(data?.exceptionMessage)) return data.exceptionMessage;
    if (data?.exceptionMessage) return [data.exceptionMessage];
    if (!error.response) return ['Could not reach the order service. Check that it is running.'];
    return [error.message];
  }
  return [error instanceof Error ? error.message : 'Something went wrong'];
}
