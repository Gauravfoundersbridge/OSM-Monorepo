import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  AdapterContext,
  ChannelAdapter,
  channelHttp,
  ChannelListingInput,
  ChannelOrder,
  InventoryPush,
  normalisePhone,
  ParsedWebhook,
  PushResult,
  ShipmentWriteBack,
  toPaise,
  WebhookInput,
  WebhookSignatureError,
} from './channel-adapter';

/**
 * Shopify Admin REST API 2024-07 (Build Spec 1 §13: OAuth install, webhooks orders/create and
 * orders/updated with HMAC, inventory_levels/set, fulfilment with tracking). Credentials:
 * `shopDomain` (brand.myshopify.com), `accessToken`; webhook secret = the app's client secret.
 * Endpoints from Shopify's public docs; live runs need the client's app (roadmap step 4).
 */
const API = '2024-07';

type Money = string | number | null | undefined;
interface ShopifyAddress {
  first_name?: string;
  last_name?: string;
  name?: string;
  address1?: string;
  address2?: string;
  city?: string;
  province?: string;
  zip?: string;
  phone?: string;
  company?: string;
}
interface ShopifyLine {
  id: number | string;
  sku?: string | null;
  variant_id?: number | string | null;
  title: string;
  variant_title?: string | null;
  quantity: number;
  current_quantity?: number;
  price: Money;
  total_discount?: Money;
  discount_allocations?: { amount: Money }[];
  tax_lines?: { rate: number }[];
  fulfillable_quantity?: number;
}
export interface ShopifyOrder {
  id: number | string;
  name: string;
  order_number?: number;
  created_at: string;
  updated_at?: string;
  cancelled_at?: string | null;
  financial_status?: string;
  gateway?: string;
  payment_gateway_names?: string[];
  taxes_included?: boolean;
  email?: string | null;
  phone?: string | null;
  tags?: string;
  note?: string | null;
  total_discounts?: Money;
  shipping_lines?: { price: Money; discounted_price?: Money }[];
  customer?: { first_name?: string; last_name?: string; phone?: string | null } | null;
  shipping_address?: ShopifyAddress | null;
  billing_address?: ShopifyAddress | null;
  line_items: ShopifyLine[];
}

const sum = (xs: Money[]) => xs.reduce<number>((s, x) => s + toPaise(x), 0);

function isCod(o: ShopifyOrder): boolean {
  const gateways = [o.gateway ?? '', ...(o.payment_gateway_names ?? [])].join(' ').toLowerCase();
  return /cash on delivery|\bcod\b|manual/.test(gateways) || o.financial_status === 'pending';
}

function methodOf(o: ShopifyOrder): string | undefined {
  const g = (o.payment_gateway_names ?? [o.gateway ?? '']).join(' ').toLowerCase();
  if (/upi/.test(g)) return 'upi';
  if (/razorpay|payu|cashfree|stripe|card/.test(g)) return 'card';
  return undefined;
}

function address(a: ShopifyAddress | null | undefined) {
  return {
    name: a?.name ?? [a?.first_name, a?.last_name].filter(Boolean).join(' '),
    line1: (a?.address1 ?? '').trim(),
    line2: a?.address2?.trim() || undefined,
    city: (a?.city ?? '').trim(),
    state: (a?.province ?? '').trim(),
    pincode: (a?.zip ?? '').replace(/\s/g, ''),
    phone: a?.phone ?? undefined,
  };
}

/** Pure: Shopify order JSON (REST or webhook body) → `ChannelOrder`. */
export function mapShopifyOrder(o: ShopifyOrder): ChannelOrder {
  const lines = o.line_items.map((l) => {
    const lineDiscount = l.discount_allocations?.length
      ? sum(l.discount_allocations.map((d) => d.amount))
      : toPaise(l.total_discount);
    const qty = l.current_quantity ?? l.quantity;
    return {
      externalLineId: String(l.id),
      channelSku: (l.sku || `variant-${l.variant_id ?? l.id}`).trim(),
      listingId: l.variant_id ? String(l.variant_id) : undefined,
      title: [l.title, l.variant_title].filter(Boolean).join(' – ').slice(0, 255),
      qty: Math.max(0, qty),
      unitPricePaise: toPaise(l.price),
      discountPaise: lineDiscount,
      taxRate: l.tax_lines?.length ? Math.round(l.tax_lines[0].rate * 10000) / 100 : null,
      priceIncludesTax: o.taxes_included ?? true,
      cancelled: qty === 0,
    };
  });
  const lineDiscounts = lines.reduce((s, l) => s + l.discountPaise, 0);
  const shipping = address(o.shipping_address ?? o.billing_address);
  const cod = isCod(o);
  return {
    externalId: String(o.id),
    orderNo: o.name,
    orderDate: o.created_at,
    updatedAt: o.updated_at,
    paymentMode: cod ? 'cod' : 'prepaid',
    paymentMethod: cod ? undefined : methodOf(o),
    fulfilment: 'self',
    cancelled: !!o.cancelled_at,
    customer: {
      name:
        [o.customer?.first_name, o.customer?.last_name].filter(Boolean).join(' ') ||
        shipping.name ||
        'Shopify customer',
      phone: normalisePhone(o.phone ?? o.customer?.phone ?? shipping.phone),
      email: o.email ?? undefined,
    },
    shipping,
    billing: o.billing_address ? address(o.billing_address) : undefined,
    lines,
    shippingPaise: sum((o.shipping_lines ?? []).map((s) => s.discounted_price ?? s.price)),
    codChargePaise: 0,
    discountPaise: Math.max(0, toPaise(o.total_discounts) - lineDiscounts),
    tags: (o.tags ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 20),
    note: o.note ?? undefined,
    raw: o as unknown as Record<string, unknown>,
  };
}

/** Shopify signs the raw body with HMAC-SHA256 (base64) in X-Shopify-Hmac-Sha256. */
export function verifyShopifyHmac(rawBody: Buffer, header: string | undefined, secret: string) {
  if (!header) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(header, 'base64');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const header = (h: WebhookInput['headers'], name: string) => {
  const v = h[name] ?? h[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

export class ShopifyAdapter implements ChannelAdapter {
  readonly provider = 'shopify';

  private base(ctx: AdapterContext) {
    const shop = (ctx.credentials.shopDomain ?? ctx.connection.storeId ?? '').replace(
      /^https?:\/\//,
      '',
    );
    return {
      url: `https://${shop}/admin/api/${API}`,
      headers: { 'X-Shopify-Access-Token': ctx.credentials.accessToken ?? '' },
    };
  }

  async verify(ctx: AdapterContext) {
    const { url, headers } = this.base(ctx);
    const r = await channelHttp<{ shop: { name: string } }>(`${url}/shop.json`, { headers });
    return { ok: true, detail: `Connected to ${r.shop.name}` };
  }

  async fetchOrders(ctx: AdapterContext, since: Date): Promise<ChannelOrder[]> {
    const { url, headers } = this.base(ctx);
    const r = await channelHttp<{ orders: ShopifyOrder[] }>(
      `${url}/orders.json?status=any&limit=250&updated_at_min=${encodeURIComponent(since.toISOString())}`,
      { headers },
    );
    return r.orders.map(mapShopifyOrder);
  }

  parseWebhook(input: WebhookInput, secret: string | null): ParsedWebhook {
    if (
      !secret ||
      !verifyShopifyHmac(input.rawBody, header(input.headers, 'x-shopify-hmac-sha256'), secret)
    )
      throw new WebhookSignatureError('Shopify HMAC does not match.');
    const topic = header(input.headers, 'x-shopify-topic') ?? 'unknown';
    const body = input.body as ShopifyOrder;
    const webhookId =
      header(input.headers, 'x-shopify-webhook-id') ??
      `${topic}:${body?.id}:${body?.updated_at ?? ''}`;
    const triggered = header(input.headers, 'x-shopify-triggered-at');
    const sentAt = triggered ? Math.floor(Date.parse(triggered) / 1000) : undefined;
    if (!topic.startsWith('orders/'))
      return { externalId: webhookId, topic, ignored: true, sentAt };
    return { externalId: webhookId, topic, order: mapShopifyOrder(body), sentAt };
  }

  async fetchListings(ctx: AdapterContext): Promise<ChannelListingInput[]> {
    const { url, headers } = this.base(ctx);
    const r = await channelHttp<{
      products: {
        title: string;
        status: string;
        variants: {
          id: number;
          sku: string;
          barcode?: string;
          price: Money;
          compare_at_price?: Money;
          inventory_item_id: number;
          title: string;
        }[];
      }[];
    }>(`${url}/products.json?limit=250`, { headers });
    return r.products.flatMap((p) =>
      p.variants.map((v) => ({
        channelSku: v.sku || `variant-${v.id}`,
        listingId: String(v.inventory_item_id),
        title: v.title && v.title !== 'Default Title' ? `${p.title} – ${v.title}` : p.title,
        barcode: v.barcode || undefined,
        sellingPricePaise: toPaise(v.price),
        mrpPaise: v.compare_at_price ? toPaise(v.compare_at_price) : undefined,
        status: p.status === 'active' ? ('active' as const) : ('inactive' as const),
      })),
    );
  }

  async pushInventory(ctx: AdapterContext, items: InventoryPush[]): Promise<PushResult[]> {
    const { url, headers } = this.base(ctx);
    const locationId = ctx.connection.settings.shopifyLocationId;
    const out: PushResult[] = [];
    for (const item of items) {
      try {
        if (!locationId || !item.listingId)
          throw new Error('Shopify location or inventory item id missing');
        const r = await channelHttp<Record<string, unknown>>(`${url}/inventory_levels/set.json`, {
          method: 'POST',
          headers,
          body: {
            location_id: Number(locationId),
            inventory_item_id: Number(item.listingId),
            available: item.qty,
          },
        });
        out.push({ channelSku: item.channelSku, ok: true, response: r });
      } catch (error) {
        out.push({
          channelSku: item.channelSku,
          ok: false,
          response: { error: (error as Error).message },
        });
      }
    }
    return out;
  }

  /** Fulfilment orders API: fulfil every open fulfilment order of the order with the AWB. */
  async writeBackShipment(ctx: AdapterContext, w: ShipmentWriteBack) {
    const { url, headers } = this.base(ctx);
    const fos = await channelHttp<{ fulfillment_orders: { id: number; status: string }[] }>(
      `${url}/orders/${w.externalId}/fulfillment_orders.json`,
      { headers },
    );
    const open = fos.fulfillment_orders.filter(
      (f) => f.status === 'open' || f.status === 'in_progress',
    );
    return channelHttp<Record<string, unknown>>(`${url}/fulfillments.json`, {
      method: 'POST',
      headers,
      body: {
        fulfillment: {
          line_items_by_fulfillment_order: open.map((f) => ({ fulfillment_order_id: f.id })),
          tracking_info: { number: w.awb, company: w.courier, url: w.trackingUrl },
          notify_customer: true,
        },
      },
    });
  }

  async cancelOrder(ctx: AdapterContext, externalId: string, reason: string) {
    const { url, headers } = this.base(ctx);
    await channelHttp(`${url}/orders/${externalId}/cancel.json`, {
      method: 'POST',
      headers,
      body: { reason: reason === 'customer_request' ? 'customer' : 'other' },
    });
  }
}
