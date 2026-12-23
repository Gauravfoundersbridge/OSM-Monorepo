import { apiClient } from '../api/client';

/** Brand API keys and outbound webhooks (Build Spec 1 §11, §12; Phase 10). */
export interface ApiKey {
  id: string;
  name: string;
  prefix: string | null;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt?: string | null;
}

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  description?: string | null;
  createdAt?: string;
  lastDeliveryAt?: string | null;
  lastStatus?: string | null;
}

export interface WebhookDelivery {
  id: string;
  event: string;
  at: string;
  status: string;
  responseCode: number | null;
  attempts: number;
  error?: string | null;
}

const asArray = <T>(data: { items?: T[] } | T[] | null | undefined): T[] =>
  Array.isArray(data) ? data : (data?.items ?? []);

export async function listApiKeys(): Promise<ApiKey[]> {
  return asArray((await apiClient.get<ApiKey[]>('/v1/api-keys')).data);
}

/** The full key comes back once, here; afterwards only its prefix is shown. */
export async function createApiKey(input: {
  name: string;
  scopes: string[];
}): Promise<ApiKey & { key: string }> {
  return (await apiClient.post<ApiKey & { key: string }>('/v1/api-keys', input)).data;
}

export async function revokeApiKey(id: string): Promise<void> {
  await apiClient.delete(`/v1/api-keys/${id}`);
}

export async function listWebhooks(): Promise<Webhook[]> {
  return asArray((await apiClient.get<Webhook[]>('/v1/webhooks')).data);
}

export async function createWebhook(input: {
  url: string;
  events: string[];
  description?: string;
}): Promise<Webhook & { secret?: string }> {
  return (await apiClient.post<Webhook & { secret?: string }>('/v1/webhooks', input)).data;
}

export async function updateWebhook(
  id: string,
  changes: Partial<Pick<Webhook, 'url' | 'events' | 'isActive' | 'description'>>,
): Promise<Webhook> {
  return (await apiClient.patch<Webhook>(`/v1/webhooks/${id}`, changes)).data;
}

export async function deleteWebhook(id: string): Promise<void> {
  await apiClient.delete(`/v1/webhooks/${id}`);
}

export async function testWebhook(id: string): Promise<{ ok?: boolean; status?: number }> {
  return (await apiClient.post(`/v1/webhooks/${id}/test`, {}, { timeout: 15000 })).data;
}

export async function listDeliveries(id: string): Promise<WebhookDelivery[]> {
  return asArray((await apiClient.get<WebhookDelivery[]>(`/v1/webhooks/${id}/deliveries`)).data);
}

export const API_SCOPES = [
  'orders.read',
  'orders.write',
  'shipments.read',
  'tracking.read',
  'returns.write',
] as const;

export const WEBHOOK_EVENTS = [
  'order.created',
  'order.confirmed',
  'order.cancelled',
  'shipment.created',
  'shipment.status_changed',
  'shipment.delivered',
  'ndr.raised',
  'return.requested',
  'refund.completed',
  'invoice.issued',
] as const;

/** `https://` only (localhost allowed over http for development). */
export function webhookUrlError(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return 'Enter a full URL, e.g. https://example.com/hooks/oms.';
  }
  if (parsed.protocol === 'https:') return null;
  if (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))
    return null;
  return 'Webhooks must use https.';
}
