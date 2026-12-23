import { parseCsv } from '../../orders/import/csv';
import { ChannelAdapter, ChannelOrder, normalisePhone, toPaise } from './channel-adapter';

/**
 * File-based partner portals (Myntra, Nykaa, Meesho until API access exists; Build Spec 1 §8.1
 * "portal export upload with mapping"). The brand uploads the portal's order export; columns map
 * to our fields by `settings.fileMapping` (portal header → field), else by the default names.
 * Rows with the same order id are one order.
 */
export const FILE_FIELDS = [
  'order_id',
  'order_date',
  'sku',
  'title',
  'qty',
  'price',
  'discount',
  'tax_rate',
  'payment',
  'name',
  'phone',
  'email',
  'line1',
  'line2',
  'city',
  'state',
  'pincode',
  'shipping',
  'fulfilment',
] as const;
export type FileField = (typeof FILE_FIELDS)[number];

const ALIASES: Record<string, FileField> = {
  'order id': 'order_id',
  'order no': 'order_id',
  'order number': 'order_id',
  'sub order no': 'order_id',
  'order date': 'order_date',
  'seller sku': 'sku',
  'sku code': 'sku',
  'style id': 'sku',
  'product name': 'title',
  'item name': 'title',
  quantity: 'qty',
  'selling price': 'price',
  'item price': 'price',
  'payment mode': 'payment',
  'payment method': 'payment',
  'customer name': 'name',
  mobile: 'phone',
  'phone number': 'phone',
  address: 'line1',
  'address line 1': 'line1',
  'address line 2': 'line2',
  pin: 'pincode',
  'pin code': 'pincode',
  zip: 'pincode',
};

export interface FileParseResult {
  orders: ChannelOrder[];
  errors: { line: number; error: string }[];
}

/** Pure: CSV text → orders (prices tax-inclusive, as portals export them). */
export function parsePortalCsv(
  text: string,
  mapping: Record<string, string> = {},
  provider = 'file',
): FileParseResult {
  const rows = parseCsv(text);
  if (rows.length < 2) return { orders: [], errors: [{ line: 1, error: 'The file has no rows.' }] };
  const norm = (h: string) => h.trim().toLowerCase().replace(/[_-]+/g, ' ');
  const header = rows[0].cells.map((h) => {
    const mapped = mapping[h] ?? mapping[h.trim()];
    if (mapped && (FILE_FIELDS as readonly string[]).includes(mapped)) return mapped as FileField;
    const n = norm(h);
    if ((FILE_FIELDS as readonly string[]).includes(n.replace(/ /g, '_')))
      return n.replace(/ /g, '_') as FileField;
    return ALIASES[n] ?? null;
  });
  const missing = (['order_id', 'sku', 'qty', 'price', 'pincode'] as FileField[]).filter(
    (f) => !header.includes(f),
  );
  if (missing.length)
    return { orders: [], errors: [{ line: 1, error: `Missing columns: ${missing.join(', ')}` }] };

  const byOrder = new Map<string, ChannelOrder>();
  const errors: FileParseResult['errors'] = [];
  for (const row of rows.slice(1)) {
    const get = (f: FileField) => {
      const i = header.indexOf(f);
      return i >= 0 ? (row.cells[i] ?? '').trim() : '';
    };
    const id = get('order_id');
    const qty = Number(get('qty'));
    if (!id || !get('sku') || !Number.isInteger(qty) || qty < 1) {
      errors.push({ line: row.line, error: 'Order id, SKU and a whole quantity are required.' });
      continue;
    }
    let order = byOrder.get(id);
    if (!order) {
      const date = get('order_date');
      order = {
        externalId: id,
        orderNo: id,
        orderDate:
          date && !Number.isNaN(Date.parse(date))
            ? new Date(date).toISOString()
            : new Date().toISOString(),
        paymentMode: /cod|cash/i.test(get('payment')) ? 'cod' : 'prepaid',
        fulfilment: /ppmp/i.test(get('fulfilment'))
          ? 'ppmp'
          : /fbf/i.test(get('fulfilment'))
            ? 'fbf'
            : /fba/i.test(get('fulfilment'))
              ? 'fba'
              : 'self',
        cancelled: false,
        customer: {
          name: get('name') || `${provider} customer`,
          phone: normalisePhone(get('phone')),
          email: get('email') || undefined,
          maskedByPlatform: !get('phone'),
        },
        shipping: {
          line1: get('line1') || 'Address not in export',
          line2: get('line2') || undefined,
          city: get('city'),
          state: get('state'),
          pincode: get('pincode').replace(/\s/g, ''),
        },
        lines: [],
        shippingPaise: 0,
        codChargePaise: 0,
        discountPaise: 0,
        raw: { provider, rows: [] as string[][] },
      };
      byOrder.set(id, order);
    }
    (order.raw.rows as string[][]).push(row.cells);
    order.shippingPaise += toPaise(get('shipping'));
    const lineTotal = toPaise(get('price'));
    order.lines.push({
      externalLineId: `${id}:${order.lines.length + 1}`,
      channelSku: get('sku'),
      title: get('title') || get('sku'),
      qty,
      // Portals export the line amount; a unit price is taken when the total divides evenly.
      unitPricePaise: Math.round(lineTotal / qty),
      discountPaise: toPaise(get('discount')),
      taxRate: get('tax_rate') ? Number(get('tax_rate')) : null,
      priceIncludesTax: true,
    });
  }
  return { orders: [...byOrder.values()], errors };
}

/** Upload-only: nothing to pull, verify or push. */
export class FileAdapter implements ChannelAdapter {
  constructor(readonly provider: string = 'file') {}
  async verify() {
    return { ok: true, detail: 'File upload channel: upload the portal export to sync orders.' };
  }
  async fetchOrders(): Promise<ChannelOrder[]> {
    return [];
  }
}
