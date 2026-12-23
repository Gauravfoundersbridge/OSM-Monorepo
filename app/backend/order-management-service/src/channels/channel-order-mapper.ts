import type { CreateOrderDto } from '../orders/dto/create-order.dto';
import type { ChannelOrder, ChannelOrderLine } from './adapters/channel-adapter';

/**
 * Channel order → our create DTO (Build Spec 1 §10 ingestion). Lines map through listings
 * (`channelSku → masterSku`); an unmapped line keeps the channel SKU and the order goes to
 * Exceptions (`unmapped_sku`). Amounts are taken as the channel reports them, converted to paise;
 * tax-inclusive prices are split with the line's rate, else the SKU master's rate.
 */
export interface MapContext {
  channel: string;
  connectionId: string;
  /** channelSku → master SKU (mapped listings only). */
  listingMap: Map<string, string>;
  /** master SKU → tax rate percent. */
  skuTaxRates: Map<string, number>;
  shipFromLocationId?: string | null;
}

export interface MappedOrder {
  dto: CreateOrderDto;
  unmapped: string[];
}

/** Inclusive price → exclusive at `rate` %, rounded to the paisa. */
export function exTax(paise: number, rate: number): number {
  return rate > 0 ? Math.round((paise * 100) / (100 + rate)) : paise;
}

export function resolveLine(line: ChannelOrderLine, ctx: MapContext) {
  const master = ctx.listingMap.get(line.channelSku) ?? null;
  const rate = line.taxRate ?? (master ? ctx.skuTaxRates.get(master) : undefined) ?? 0;
  const unit = line.priceIncludesTax ? exTax(line.unitPricePaise, rate) : line.unitPricePaise;
  const discount = line.priceIncludesTax ? exTax(line.discountPaise, rate) : line.discountPaise;
  return { master, rate, unit, discount: Math.min(discount, unit * line.qty) };
}

const clip = (s: string | undefined, n: number) => (s ?? '').trim().slice(0, n);

export function toCreateOrderDto(o: ChannelOrder, ctx: MapContext): MappedOrder {
  const unmapped: string[] = [];
  const lines = o.lines
    .filter((l) => !l.cancelled && l.qty > 0)
    .map((l) => {
      const r = resolveLine(l, ctx);
      if (!r.master) unmapped.push(l.channelSku);
      return {
        sku: clip(r.master ?? l.channelSku, 64),
        title: clip(l.title || l.channelSku, 255),
        channelSku: clip(l.channelSku, 128),
        qty: l.qty,
        unitPricePaise: r.unit,
        discountPaise: r.discount,
        taxRate: Math.round(r.rate * 100) / 100,
      };
    });
  const address = (a: ChannelOrder['shipping']) => ({
    line1: clip(a.line1, 255) || 'Address not given',
    ...(a.line2 ? { line2: clip(a.line2, 255) } : {}),
    ...(a.landmark ? { landmark: clip(a.landmark, 255) } : {}),
    city: clip(a.city, 100),
    state: clip(a.state, 100),
    pincode: (a.pincode ?? '').slice(0, 6),
    country: 'IN',
  });
  const dto = {
    channel: ctx.channel,
    channelOrderId: clip(o.externalId, 128),
    channelOrderNo: clip(o.orderNo, 128),
    orderNo: undefined,
    paymentMode: o.paymentMode,
    shippingChargedPaise: o.shippingPaise,
    codChargePaise: o.codChargePaise,
    discountPaise: o.discountPaise,
    customerName: clip(o.customer.name, 255) || 'Channel customer',
    customerPhone: o.customer.phone,
    customerEmail: o.customer.email || undefined,
    shippingAddress: address(o.shipping),
    billingAddress: o.billing ? address(o.billing) : undefined,
    shipFromLocationId: ctx.shipFromLocationId ?? undefined,
    orderDate: o.orderDate,
    tags: [...new Set([ctx.channel, ...(o.tags ?? [])])].slice(0, 20).map((t) => clip(t, 40)),
    customerNote: o.note ? clip(o.note, 2000) : undefined,
    channelRaw: {
      connectionId: ctx.connectionId,
      paymentMethod: o.paymentMethod,
      fulfilment: o.fulfilment,
      maskedByPlatform: o.customer.maskedByPlatform ?? false,
      payload: o.raw,
    },
    lines,
  } as unknown as CreateOrderDto;
  return { dto, unmapped: [...new Set(unmapped)] };
}
