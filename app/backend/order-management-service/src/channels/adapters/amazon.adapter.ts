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
 * Amazon SP-API (Build Spec 1 §13: application authorised from Seller Central; orders v0
 * getOrders + getOrderItems, MFN shipment confirmation, Listings Items API for quantity).
 * Credentials: `clientId`, `clientSecret`, `refreshToken`, `sellerId`; endpoint EU (amazon.in is
 * served from sellingpartnerapi-eu). LWA token exchange; no SigV4 (dropped by Amazon in 2023).
 * FBA orders (`FulfillmentChannel = AFN`) sync for revenue and are never shipped or pushed.
 */
const ENDPOINT = 'https://sellingpartnerapi-eu.amazon.com';
const LWA = 'https://api.amazon.com/auth/o2/token';
export const AMAZON_IN = 'A21TJRUUN4KGV';

interface Money {
  CurrencyCode?: string;
  Amount?: string;
}
export interface AmazonOrder {
  AmazonOrderId: string;
  PurchaseDate: string;
  LastUpdateDate?: string;
  OrderStatus: string;
  FulfillmentChannel: 'AFN' | 'MFN';
  PaymentMethod?: string;
  PaymentMethodDetails?: string[];
  IsBusinessOrder?: boolean;
  BuyerInfo?: { BuyerEmail?: string; BuyerName?: string };
  ShippingAddress?: {
    Name?: string;
    AddressLine1?: string;
    AddressLine2?: string;
    AddressLine3?: string;
    City?: string;
    StateOrRegion?: string;
    PostalCode?: string;
    Phone?: string;
  };
}
export interface AmazonOrderItem {
  OrderItemId: string;
  ASIN: string;
  SellerSKU?: string;
  Title?: string;
  QuantityOrdered: number;
  ItemPrice?: Money;
  ItemTax?: Money;
  ShippingPrice?: Money;
  ShippingDiscount?: Money;
  PromotionDiscount?: Money;
  CODFee?: Money;
}

/**
 * Pure: SP-API order + items → `ChannelOrder`. Amazon India prices include GST: `ItemPrice` is
 * the line total incl. tax and `ItemTax` its tax, so the unit price ex-tax and the rate follow.
 */
export function mapAmazonOrder(o: AmazonOrder, items: AmazonOrderItem[]): ChannelOrder {
  const a = o.ShippingAddress ?? {};
  const lines = items.map((i) => {
    const total = toPaise(i.ItemPrice?.Amount);
    const tax = toPaise(i.ItemTax?.Amount);
    const net = total - tax;
    const qty = Math.max(1, i.QuantityOrdered);
    return {
      externalLineId: i.OrderItemId,
      channelSku: (i.SellerSKU || i.ASIN).trim(),
      listingId: i.ASIN,
      title: (i.Title ?? i.SellerSKU ?? i.ASIN).slice(0, 255),
      qty: i.QuantityOrdered,
      unitPricePaise: Math.round(net / qty),
      discountPaise: toPaise(i.PromotionDiscount?.Amount),
      taxRate: net > 0 ? Math.round((tax / net) * 100) : null,
      priceIncludesTax: false,
      cancelled: i.QuantityOrdered === 0,
    };
  });
  const sumOf = (pick: (i: AmazonOrderItem) => Money | undefined) =>
    items.reduce((s, i) => s + toPaise(pick(i)?.Amount), 0);
  const cod = (o.PaymentMethod ?? '').toUpperCase() === 'COD';
  return {
    externalId: o.AmazonOrderId,
    orderNo: o.AmazonOrderId,
    orderDate: o.PurchaseDate,
    updatedAt: o.LastUpdateDate,
    paymentMode: cod ? 'cod' : 'prepaid',
    fulfilment: o.FulfillmentChannel === 'AFN' ? 'fba' : 'self',
    cancelled: o.OrderStatus === 'Canceled',
    customer: {
      name: a.Name ?? o.BuyerInfo?.BuyerName ?? 'Amazon customer',
      phone: normalisePhone(a.Phone),
      email: o.BuyerInfo?.BuyerEmail,
      // Amazon restricts buyer PII; what we get is stored as received and flagged (§14).
      maskedByPlatform: !a.Phone,
    },
    shipping: {
      name: a.Name,
      line1:
        [a.AddressLine1, a.AddressLine2].filter(Boolean).join(', ') || 'Address withheld by Amazon',
      line2: a.AddressLine3 || undefined,
      city: a.City ?? '',
      state: a.StateOrRegion ?? '',
      pincode: (a.PostalCode ?? '').replace(/\s/g, ''),
      phone: a.Phone,
    },
    lines,
    shippingPaise: Math.max(0, sumOf((i) => i.ShippingPrice) - sumOf((i) => i.ShippingDiscount)),
    codChargePaise: sumOf((i) => i.CODFee),
    discountPaise: 0,
    raw: { order: o, items } as unknown as Record<string, unknown>,
  };
}

export class AmazonAdapter implements ChannelAdapter {
  readonly provider = 'amazon';
  private token: { value: string; until: number } | null = null;

  private async accessToken(ctx: AdapterContext): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const r = await channelHttp<{ access_token: string; expires_in: number }>(LWA, {
      method: 'POST',
      body: {
        grant_type: 'refresh_token',
        refresh_token: ctx.credentials.refreshToken,
        client_id: ctx.credentials.clientId,
        client_secret: ctx.credentials.clientSecret,
      },
    });
    this.token = { value: r.access_token, until: Date.now() + (r.expires_in - 60) * 1000 };
    return r.access_token;
  }

  private async get<T>(
    ctx: AdapterContext,
    path: string,
    init: { method?: string; body?: unknown } = {},
  ) {
    return channelHttp<T>(`${ENDPOINT}${path}`, {
      ...init,
      headers: { 'x-amz-access-token': await this.accessToken(ctx) },
    });
  }

  private marketplace(ctx: AdapterContext) {
    return ctx.credentials.marketplaceId || ctx.connection.settings.marketplaceId || AMAZON_IN;
  }

  async verify(ctx: AdapterContext) {
    await this.get(ctx, '/sellers/v1/marketplaceParticipations');
    return { ok: true, detail: 'SP-API authorised' };
  }

  async fetchOrders(ctx: AdapterContext, since: Date): Promise<ChannelOrder[]> {
    const r = await this.get<{ payload: { Orders: AmazonOrder[] } }>(
      ctx,
      `/orders/v0/orders?MarketplaceIds=${this.marketplace(ctx)}&LastUpdatedAfter=${encodeURIComponent(since.toISOString())}`,
    );
    const out: ChannelOrder[] = [];
    for (const o of r.payload.Orders ?? []) {
      if (o.OrderStatus === 'Pending') continue; // not yet payable; arrives again on update
      const items = await this.get<{ payload: { OrderItems: AmazonOrderItem[] } }>(
        ctx,
        `/orders/v0/orders/${o.AmazonOrderId}/orderItems`,
      );
      out.push(mapAmazonOrder(o, items.payload.OrderItems ?? []));
    }
    return out;
  }

  async pushInventory(ctx: AdapterContext, items: InventoryPush[]): Promise<PushResult[]> {
    const seller = ctx.credentials.sellerId;
    const out: PushResult[] = [];
    for (const item of items) {
      try {
        const r = await this.get<Record<string, unknown>>(
          ctx,
          `/listings/2021-08-01/items/${seller}/${encodeURIComponent(item.channelSku)}?marketplaceIds=${this.marketplace(ctx)}`,
          {
            method: 'PATCH',
            body: {
              productType: 'PRODUCT',
              patches: [
                {
                  op: 'replace',
                  path: '/attributes/fulfillment_availability',
                  value: [{ fulfillment_channel_code: 'DEFAULT', quantity: item.qty }],
                },
              ],
            },
          },
        );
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

  /** MFN self-ship confirmation with our AWB (not Easy Ship). */
  async writeBackShipment(ctx: AdapterContext, w: ShipmentWriteBack) {
    return this.get<Record<string, unknown>>(
      ctx,
      `/orders/v0/orders/${w.externalId}/shipmentConfirmation`,
      {
        method: 'POST',
        body: {
          marketplaceId: this.marketplace(ctx),
          packageDetail: {
            packageReferenceId: '1',
            carrierCode: 'Other',
            carrierName: w.courier,
            trackingNumber: w.awb,
            shipDate: new Date().toISOString(),
            orderItems: w.lines.map((l) => ({ orderItemId: l.externalLineId, quantity: l.qty })),
          },
        },
      },
    );
  }
}
