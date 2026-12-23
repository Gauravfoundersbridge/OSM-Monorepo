import type { ChannelConnection, ListingFulfilment } from '../channel.entities';

/**
 * One integration per channel (Build Spec 1 §13; design note 11), the same pattern as
 * `CourierAdapter`. Adapters translate the provider's payloads into `ChannelOrder` and back; the
 * service owns persistence, dedupe, diffs and the order spine.
 */

export interface ChannelAddress {
  name?: string;
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  phone?: string;
  gstin?: string;
}

export interface ChannelOrderLine {
  /** The channel's line id (Shopify line_item id, Amazon OrderItemId, Flipkart orderItemId). */
  externalLineId: string;
  channelSku: string;
  /** ASIN, FSN, Shopify inventory item id … */
  listingId?: string;
  title: string;
  qty: number;
  /** Unit price as the channel reports it, in paise. */
  unitPricePaise: number;
  discountPaise: number;
  /** Percent; null when the channel does not say (the SKU master's rate is used). */
  taxRate: number | null;
  /** The channel's prices include GST (Indian marketplaces, Shopify `taxes_included`). */
  priceIncludesTax: boolean;
  cancelled?: boolean;
}

export interface ChannelOrder {
  externalId: string;
  orderNo: string;
  orderDate: string;
  updatedAt?: string;
  paymentMode: 'cod' | 'prepaid';
  /** Online method when known (upi, card …), used for expected gateway fees. */
  paymentMethod?: string;
  fulfilment: ListingFulfilment;
  cancelled: boolean;
  customer: { name: string; phone: string; email?: string; maskedByPlatform?: boolean };
  shipping: ChannelAddress;
  billing?: ChannelAddress;
  lines: ChannelOrderLine[];
  shippingPaise: number;
  codChargePaise: number;
  /** Order-level discount not already on lines. */
  discountPaise: number;
  tags?: string[];
  note?: string;
  raw: Record<string, unknown>;
}

export interface ChannelListingInput {
  channelSku: string;
  listingId?: string;
  title: string;
  barcode?: string;
  sellingPricePaise?: number;
  mrpPaise?: number;
  status?: 'active' | 'inactive' | 'suppressed';
  fulfilment?: ListingFulfilment;
}

export interface WebhookInput {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
  body: unknown;
}

export interface ParsedWebhook {
  /** Replay / idempotency key (Shopify X-Shopify-Webhook-Id, else topic + id + updated_at). */
  externalId: string;
  topic: string;
  order?: ChannelOrder;
  /** Webhook does not concern orders (e.g. app/uninstalled). */
  ignored?: boolean;
  /** Seconds since epoch the provider says it sent this; checked against the replay window. */
  sentAt?: number;
}

export interface InventoryPush {
  channelSku: string;
  listingId: string | null;
  qty: number;
}

export interface PushResult {
  channelSku: string;
  ok: boolean;
  response: Record<string, unknown>;
}

export interface ShipmentWriteBack {
  externalId: string;
  awb: string;
  courier: string;
  trackingUrl?: string;
  lines: { externalLineId: string; qty: number }[];
}

export interface AdapterContext {
  connection: ChannelConnection;
  credentials: Record<string, string>;
}

export interface ChannelAdapter {
  readonly provider: string;
  /** Checks the credentials (a cheap authenticated call). */
  verify(ctx: AdapterContext): Promise<{ ok: boolean; detail: string }>;
  /** Orders created or updated since `since` (pull channels). */
  fetchOrders(ctx: AdapterContext, since: Date): Promise<ChannelOrder[]>;
  /** Verifies the signature and parses the payload; throws `WebhookSignatureError` when bad. */
  parseWebhook?(input: WebhookInput, secret: string | null): ParsedWebhook;
  fetchListings?(ctx: AdapterContext): Promise<ChannelListingInput[]>;
  pushInventory?(ctx: AdapterContext, items: InventoryPush[]): Promise<PushResult[]>;
  writeBackShipment?(ctx: AdapterContext, w: ShipmentWriteBack): Promise<Record<string, unknown>>;
  cancelOrder?(ctx: AdapterContext, externalId: string, reason: string): Promise<void>;
}

export class WebhookSignatureError extends Error {}

export class ChannelApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** "1,299.50" / 1299.5 / "₹1299" → paise; NaN-safe (0). */
export function toPaise(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Last 10 digits of an Indian mobile; '' when there are fewer. */
export function normalisePhone(phone: unknown): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/** Minimal JSON HTTP for adapters: timeout, error with status, no credentials in messages. */
export async function channelHttp<T>(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number },
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15_000);
  try {
    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok)
      throw new ChannelApiError(
        `${init.method ?? 'GET'} ${new URL(url).pathname} → HTTP ${res.status}`,
        res.status,
      );
    return (text ? JSON.parse(text) : {}) as T;
  } catch (error) {
    if (error instanceof ChannelApiError) throw error;
    throw new ChannelApiError(`${new URL(url).host} unreachable: ${(error as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}
