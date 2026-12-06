import axios from 'axios';
import { apiClient } from '../api/client';
import { CreateOrderInput, Order, OrderPage, OrderStatus } from './types';

export interface ListOrdersParams {
  status?: OrderStatus;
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
