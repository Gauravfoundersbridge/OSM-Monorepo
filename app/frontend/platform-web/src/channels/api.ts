import { apiClient } from '../api/client';
import {
  ChannelConnection,
  ChannelProvider,
  ChannelSettings,
  InventoryRow,
  Listing,
  ListingPage,
  ListingSuggestion,
  ListingTab,
  PushLogRow,
} from './types';

const params = (query: object): Record<string, string | number> => {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== null && value !== '') out[key] = value as never;
  return out;
};

const asArray = <T>(data: { items?: T[] } | T[] | null | undefined): T[] =>
  Array.isArray(data) ? data : (data?.items ?? []);

export async function listChannels(): Promise<ChannelConnection[]> {
  return asArray((await apiClient.get<ChannelConnection[]>('/v1/channels')).data);
}

export async function getChannel(id: string): Promise<ChannelConnection> {
  return (await apiClient.get<ChannelConnection>(`/v1/channels/${id}`)).data;
}

export async function createChannel(input: {
  provider: ChannelProvider;
  name: string;
  storeId?: string;
  credentials: Record<string, string>;
  settings?: ChannelSettings;
}): Promise<ChannelConnection> {
  return (await apiClient.post<ChannelConnection>('/v1/channels', input)).data;
}

export async function updateChannel(
  id: string,
  changes: { name?: string; settings?: ChannelSettings; credentials?: Record<string, string> },
): Promise<ChannelConnection> {
  return (await apiClient.patch<ChannelConnection>(`/v1/channels/${id}`, changes)).data;
}

export async function deleteChannel(id: string): Promise<void> {
  await apiClient.delete(`/v1/channels/${id}`);
}

export interface ChannelTestResult {
  ok: boolean;
  message?: string;
  orders?: { channelOrderId: string; orderNo?: string; createdAt?: string; totalPaise?: number }[];
  listingCount?: number;
}

export async function channelAction(
  id: string,
  action: 'sync' | 'pause' | 'resume' | 'test',
  body: Record<string, unknown> = {},
): Promise<ChannelTestResult & Partial<ChannelConnection>> {
  return (await apiClient.post(`/v1/channels/${id}/${action}`, body, { timeout: 30000 })).data;
}

export async function listListings(query: {
  tab?: ListingTab;
  channelId?: string;
  q?: string;
  cursor?: string;
}): Promise<ListingPage> {
  const data = (
    await apiClient.get<Partial<ListingPage>>('/v1/listings', { params: params(query) })
  ).data;
  return {
    items: data?.items ?? [],
    nextCursor: data?.nextCursor ?? null,
    total: data?.total,
    facets: data?.facets,
  };
}

export async function listingSuggestions(id: string): Promise<ListingSuggestion[]> {
  return asArray((await apiClient.get<ListingSuggestion[]>(`/v1/listings/${id}/suggestions`)).data);
}

export async function mapListing(id: string, sku: string): Promise<Listing> {
  return (await apiClient.post<Listing>(`/v1/listings/${id}/map`, { sku })).data;
}

export async function unmapListing(id: string): Promise<Listing> {
  return (await apiClient.post<Listing>(`/v1/listings/${id}/unmap`, {})).data;
}

export async function updateListing(
  id: string,
  changes: { buffer?: number | null; syncEnabled?: boolean },
): Promise<Listing> {
  return (await apiClient.patch<Listing>(`/v1/listings/${id}`, changes)).data;
}

export async function bulkMapListings(
  file: File,
): Promise<{ mapped?: number; failed?: number; errors?: string[] }> {
  const form = new FormData();
  form.append('file', file);
  return (await apiClient.post('/v1/listings/bulk-map', form, { timeout: 60000 })).data;
}

export async function listInventory(query: {
  channelId?: string;
  q?: string;
}): Promise<InventoryRow[]> {
  return asArray(
    (await apiClient.get<InventoryRow[]>('/v1/inventory-sync', { params: params(query) })).data,
  );
}

export async function pushInventory(channelId?: string): Promise<{ queued?: number }> {
  return (await apiClient.post('/v1/inventory-sync/push', channelId ? { channelId } : {})).data;
}

export async function listPushLog(query: {
  channelId?: string;
  cursor?: string;
}): Promise<{ items: PushLogRow[]; nextCursor: string | null }> {
  const data = (
    await apiClient.get<{ items?: PushLogRow[]; nextCursor?: string | null } | PushLogRow[]>(
      '/v1/inventory-sync/log',
      { params: params(query) },
    )
  ).data;
  return {
    items: asArray(data as never),
    nextCursor: Array.isArray(data) ? null : (data?.nextCursor ?? null),
  };
}
