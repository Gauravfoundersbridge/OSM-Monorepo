import { apiClient } from '../api/client';
import { OrderDetail } from '../orders/types';
import { ExpectedValues, RiskDetail, RiskEvaluation } from './types';

export async function getOrderRisk(orderId: string): Promise<RiskDetail> {
  const data = (await apiClient.get<Partial<RiskDetail>>(`/v1/orders/${orderId}/risk`)).data;
  return { latest: data?.latest ?? null, history: data?.history ?? [] };
}

export async function evaluateOrderRisk(orderId: string): Promise<RiskEvaluation> {
  return (await apiClient.post<RiskEvaluation>(`/v1/orders/${orderId}/risk/evaluate`, {})).data;
}

export async function sendConfirmationReply(
  orderId: string,
  reply: 'confirm' | 'cancel',
  channel: 'whatsapp' | 'call' = 'call',
): Promise<OrderDetail> {
  return (
    await apiClient.post<OrderDetail>(`/v1/orders/${orderId}/confirmation-reply`, {
      reply,
      channel,
    })
  ).data;
}

export async function getExpectedValues(orderId: string): Promise<ExpectedValues> {
  return (await apiClient.get<ExpectedValues>(`/v1/orders/${orderId}/expected-values`)).data;
}

export async function recomputeExpectedValues(orderId: string): Promise<ExpectedValues> {
  return (
    await apiClient.post<ExpectedValues>(`/v1/orders/${orderId}/expected-values/recompute`, {})
  ).data;
}
