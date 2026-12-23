/** Channel connections, listings and inventory sync (Build Spec 1 §8.1–8.3; Phase 10). */

export type ChannelProvider =
  'shopify' | 'amazon' | 'flipkart' | 'myntra' | 'nykaa' | 'meesho' | 'sandbox';

export type ChannelStatus = 'active' | 'paused' | 'error' | 'disconnected';

export interface ChannelConnection {
  id: string;
  provider: ChannelProvider;
  name: string;
  storeId: string | null;
  status: ChannelStatus;
  health: string | null;
  lastOrderSyncAt: string | null;
  ordersToday: number;
  listingsMapped: number;
  listingsUnmapped: number;
  inventoryPushStatus: string | null;
  lastError: string | null;
  settings: ChannelSettings;
}

export interface ChannelSettings {
  defaultLocationId?: string | null;
  autoConfirm?: boolean;
  writeBack?: { confirm?: boolean; ship?: boolean; cancel?: boolean };
  marketplaceInvoices?: boolean;
  inventoryPush?: boolean;
  bufferDefault?: number;
  maxPush?: number | null;
  backfillFrom?: string | null;
  [key: string]: unknown;
}

export type ListingTab = 'all' | 'unmapped' | 'mapped' | 'errors';

export interface Listing {
  id: string;
  channelId: string;
  channelName: string;
  channelSku: string;
  listingId: string | null;
  title: string;
  masterSku: string | null;
  status: string;
  pricePaise: number | null;
  mrpPaise: number | null;
  buffer: number | null;
  syncEnabled: boolean;
  fulfilmentType: string;
  lastPushedQty: number | null;
  lastPushedAt: string | null;
  lastError: string | null;
}

export interface ListingPage {
  items: Listing[];
  nextCursor: string | null;
  total?: number;
  facets?: { tab?: Partial<Record<ListingTab, number>> };
}

export interface ListingSuggestion {
  sku: string;
  title: string;
  score: number;
  reason: string;
}

export interface InventoryRow {
  listingId: string;
  channelName: string;
  sku: string;
  onHand: number;
  reserved: number;
  available: number;
  buffer: number;
  sellable: number;
  lastPushedQty: number | null;
  lastPushedAt: string | null;
  pending: boolean | number | null;
  error: string | null;
}

export interface PushLogRow {
  at: string;
  channelName: string;
  sku: string;
  before: number | null;
  after: number | null;
  status: string;
  response: string | null;
}
