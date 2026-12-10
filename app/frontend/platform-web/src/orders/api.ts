import axios from 'axios';
import { apiClient } from '../api/client';
import {
  CancelReason,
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

const toPaise = (rupees: number | undefined): number | undefined =>
  rupees === undefined ? undefined : Math.round(rupees * 100);

/** The form works in rupees; the API takes whole paise (Build Spec 1 §9). */
export function toCreateOrderRequest(input: CreateOrderInput): Record<string, unknown> {
  const { orderNumber, shippingAmount, discountAmount, lines, ...rest } = input;
  return {
    ...rest,
    channel: 'manual',
    orderNo: orderNumber,
    shippingChargedPaise: toPaise(shippingAmount),
    discountPaise: toPaise(discountAmount),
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
  return (await apiClient.post<Order>('/orders', toCreateOrderRequest(input))).data;
}

export async function listOrders(params: ListOrdersParams = {}): Promise<OrderPage> {
  return (await apiClient.get<OrderPage>('/orders', { params })).data;
}

export async function getOrder(id: string): Promise<Order> {
  return (await apiClient.get<Order>(`/orders/${id}`)).data;
}

export async function cancelOrder(
  id: string,
  reasonCode: CancelReason,
  note?: string,
): Promise<Order> {
  return (await apiClient.post<Order>(`/orders/${id}/cancel`, { reasonCode, note })).data;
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
