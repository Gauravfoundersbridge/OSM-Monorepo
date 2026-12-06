import axios from 'axios';
import { apiClient } from '../api/client';
import {
  CreateOrderInput,
  ImportSummary,
  Order,
  OrderPage,
  OrderStats,
  OrderStatus,
  PaymentMode,
} from './types';

export interface ListOrdersParams {
  status?: OrderStatus;
  paymentMode?: PaymentMode;
  search?: string;
  page?: number;
  pageSize?: number;
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  return (await apiClient.post<Order>('/orders', { ...input, channel: 'manual' })).data;
}

export async function listOrders(params: ListOrdersParams = {}): Promise<OrderPage> {
  return (await apiClient.get<OrderPage>('/orders', { params })).data;
}

export async function getOrder(id: string): Promise<Order> {
  return (await apiClient.get<Order>(`/orders/${id}`)).data;
}

export async function cancelOrder(id: string, reason: string): Promise<Order> {
  return (await apiClient.post<Order>(`/orders/${id}/cancel`, { reason })).data;
}

export async function getOrderStats(): Promise<OrderStats> {
  return (await apiClient.get<OrderStats>('/orders/stats')).data;
}

export async function importOrdersCsv(file: File): Promise<ImportSummary> {
  const form = new FormData();
  form.append('file', file);
  return (await apiClient.post<ImportSummary>('/orders/import', form, { timeout: 60000 })).data;
}

/** Downloads the CSV template through the API client so tenant headers are sent. */
export async function downloadImportTemplate(): Promise<void> {
  const response = await apiClient.get<Blob>('/orders/import/template', { responseType: 'blob' });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'orders-import-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

/** Turns the backend's standard error shape into readable messages. */
export function errorMessages(error: unknown): string[] {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      { errors?: string[]; exceptionMessage?: string } | undefined;
    if (data?.errors?.length) return data.errors;
    if (data?.exceptionMessage) return [data.exceptionMessage];
    return [error.message];
  }
  return [error instanceof Error ? error.message : 'Something went wrong'];
}
