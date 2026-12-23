import {
  AdapterContext,
  ChannelAdapter,
  channelHttp,
  ChannelOrder,
  InventoryPush,
  normalisePhone,
  PushResult,
  ShipmentWriteBack,
  toPaise,
} from './channel-adapter';

/**
 * Flipkart Seller API v3 (Build Spec 1 §13: API keys; shipments filter + details, dispatch,
 * listings inventory update). Credentials: `appId`, `appSecret` (client credentials token).
 * FBF shipments (`serviceProfile = FBF`, or "Smart Fulfilment" FBF_LITE) are synced for revenue
 * and never shipped or pushed by us. Flipkart prices include GST and carry no tax split; the SKU
 * master's rate is used to take the tax out.
 */
const API = 'https://api.flipkart.net/sellers';

export interface FlipkartShipment {
  shipmentId: string;
  orderDate?: string;
  updatedAt?: string;
  serviceProfile?: string;
  paymentType?: string;
  status?: string;
  deliveryAddress?: {
    firstName?: string;
    lastName?: string;
    addressLine1?: string;
    addressLine2?: string;
    landmark?: string;
    city?: string;
    state?: string;
    pinCode?: string;
    contactNumber?: string;
  };
  orderItems: {
    orderItemId: string;
    orderId: string;
    sku?: string;
    fsn?: string;
    listingId?: string;
    title?: string;
    quantity: number;
    status?: string;
    priceComponents?: {
      sellingPrice?: number;
      totalPrice?: number;
      shippingCharge?: number;
      customerPrice?: number;
      flipkartDiscount?: number;
    };
  }[];
}

/** Pure: one Flipkart shipment (its order items) → `ChannelOrder`. */
export function mapFlipkartShipment(s: FlipkartShipment): ChannelOrder {
  const a = s.deliveryAddress ?? {};
  const orderId = s.orderItems[0]?.orderId ?? s.shipmentId;
  const fbf = /^FBF/i.test(s.serviceProfile ?? '');
  const cod = (s.paymentType ?? '').toUpperCase() === 'COD';
  const lines = s.orderItems.map((i) => {
    const qty = Math.max(1, i.quantity);
    const selling = toPaise(i.priceComponents?.sellingPrice ?? i.priceComponents?.totalPrice);
    return {
      externalLineId: i.orderItemId,
      channelSku: (i.sku || i.fsn || i.listingId || i.orderItemId).trim(),
      listingId: i.listingId ?? i.fsn,
      title: (i.title ?? i.sku ?? i.fsn ?? 'Flipkart item').slice(0, 255),
      qty: i.quantity,
      unitPricePaise: Math.round(selling / qty),
      discountPaise: 0,
      taxRate: null,
      priceIncludesTax: true,
      cancelled: /CANCELLED/i.test(i.status ?? ''),
    };
  });
  return {
    externalId: orderId,
    orderNo: orderId,
    orderDate: s.orderDate ?? new Date().toISOString(),
    updatedAt: s.updatedAt,
    paymentMode: cod ? 'cod' : 'prepaid',
    fulfilment: fbf ? 'fbf' : 'self',
    cancelled: lines.length > 0 && lines.every((l) => l.cancelled),
    customer: {
      name: [a.firstName, a.lastName].filter(Boolean).join(' ') || 'Flipkart customer',
      phone: normalisePhone(a.contactNumber),
      maskedByPlatform: !a.contactNumber,
    },
    shipping: {
      line1: a.addressLine1 ?? '',
      line2: a.addressLine2 || undefined,
      landmark: a.landmark || undefined,
      city: a.city ?? '',
      state: a.state ?? '',
      pincode: (a.pinCode ?? '').replace(/\s/g, ''),
      phone: a.contactNumber,
    },
    lines,
    shippingPaise: s.orderItems.reduce((t, i) => t + toPaise(i.priceComponents?.shippingCharge), 0),
    codChargePaise: 0,
    discountPaise: 0,
    raw: s as unknown as Record<string, unknown>,
  };
}

export class FlipkartAdapter implements ChannelAdapter {
  readonly provider = 'flipkart';
  private token: { value: string; until: number } | null = null;

  private async auth(ctx: AdapterContext) {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const basic = Buffer.from(`${ctx.credentials.appId}:${ctx.credentials.appSecret}`).toString(
      'base64',
    );
    const r = await channelHttp<{ access_token: string; expires_in: number }>(
      'https://api.flipkart.net/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api',
      { headers: { Authorization: `Basic ${basic}` } },
    );
    this.token = { value: r.access_token, until: Date.now() + (r.expires_in - 60) * 1000 };
    return r.access_token;
  }

  private async call<T>(ctx: AdapterContext, path: string, body?: unknown) {
    return channelHttp<T>(`${API}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      body,
      headers: { Authorization: `Bearer ${await this.auth(ctx)}` },
    });
  }

  async verify(ctx: AdapterContext) {
    await this.auth(ctx);
    return { ok: true, detail: 'Flipkart token issued' };
  }

  async fetchOrders(ctx: AdapterContext, since: Date): Promise<ChannelOrder[]> {
    const r = await this.call<{ shipments: { shipmentId: string }[] }>(
      ctx,
      '/v3/shipments/filter/',
      {
        filter: {
          type: 'preDispatch',
          states: ['APPROVED', 'PACKING_IN_PROGRESS', 'FORM_FAILED', 'PACKED', 'READY_TO_DISPATCH'],
          orderDate: { from: since.toISOString(), to: new Date().toISOString() },
        },
      },
    );
    const ids = (r.shipments ?? []).map((s) => s.shipmentId);
    if (!ids.length) return [];
    const d = await this.call<{ shipments: FlipkartShipment[] }>(
      ctx,
      `/v3/shipments?shipmentIds=${ids.join(',')}`,
    );
    return (d.shipments ?? []).map(mapFlipkartShipment);
  }

  async pushInventory(ctx: AdapterContext, items: InventoryPush[]): Promise<PushResult[]> {
    const location = String(
      ctx.credentials.locationId ?? ctx.connection.settings.flipkartLocationId ?? '',
    );
    const body = Object.fromEntries(
      items.map((i) => [
        i.channelSku,
        { product_id: i.listingId, locations: [{ id: location, inventory: i.qty }] },
      ]),
    );
    try {
      const r = await this.call<Record<string, { status?: string; errors?: unknown }>>(
        ctx,
        '/listings/v3/update/inventory',
        body,
      );
      return items.map((i) => ({
        channelSku: i.channelSku,
        ok: (r[i.channelSku]?.status ?? 'SUCCESS') === 'SUCCESS',
        response: (r[i.channelSku] ?? {}) as Record<string, unknown>,
      }));
    } catch (error) {
      return items.map((i) => ({
        channelSku: i.channelSku,
        ok: false,
        response: { error: (error as Error).message },
      }));
    }
  }

  /** Self-ship: mark the shipment dispatched (Flipkart's own logistics label is used otherwise). */
  async writeBackShipment(ctx: AdapterContext, w: ShipmentWriteBack) {
    const raw = w as ShipmentWriteBack & { shipmentId?: string };
    return this.call<Record<string, unknown>>(ctx, '/v3/shipments/dispatch', {
      shipmentIds: [raw.shipmentId ?? w.externalId],
    });
  }
}
