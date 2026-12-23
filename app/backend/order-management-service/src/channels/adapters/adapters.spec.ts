import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapAmazonOrder } from './amazon.adapter';
import { WebhookSignatureError } from './channel-adapter';
import { parsePortalCsv } from './file.adapter';
import { mapFlipkartShipment } from './flipkart.adapter';
import { generateSandboxOrders } from './sandbox.adapter';
import { mapShopifyOrder, ShopifyAdapter, verifyShopifyHmac } from './shopify.adapter';

const FIX = join(__dirname, '../../../test/fixtures/channels');
const raw = (p: string) => readFileSync(join(FIX, p));
const json = (p: string) => JSON.parse(raw(p).toString());

describe('Shopify', () => {
  it('maps an order: prepaid, tax-inclusive lines with rates, discounts, shipping', () => {
    const o = mapShopifyOrder(json('shopify/order-create.json'));
    expect(o).toMatchObject({
      externalId: '5821637902481',
      orderNo: '#1042',
      paymentMode: 'prepaid',
      paymentMethod: 'upi',
      fulfilment: 'self',
      cancelled: false,
      shippingPaise: 4900,
      discountPaise: 0,
      customer: { name: 'Priya Nair', phone: '9845012345' },
      shipping: { city: 'Bengaluru', state: 'Karnataka', pincode: '560038' },
    });
    expect(o.lines).toHaveLength(2);
    expect(o.lines[0]).toMatchObject({
      channelSku: 'TEE-BLK-M',
      qty: 2,
      unitPricePaise: 59900,
      discountPaise: 10000,
      taxRate: 5,
      priceIncludesTax: true,
      title: 'Classic Tee – Black / M',
    });
    expect(o.tags).toEqual(['instagram', 'first-order']);
  });

  it('detects COD from the gateway', () => {
    expect(mapShopifyOrder(json('shopify/order-create-cod.json')).paymentMode).toBe('cod');
  });

  it('verifies the webhook HMAC over the raw body', () => {
    const body = raw('shopify/order-create.json');
    const sig = createHmac('sha256', 'shh').update(body).digest('base64');
    expect(verifyShopifyHmac(body, sig, 'shh')).toBe(true);
    expect(verifyShopifyHmac(body, sig, 'other')).toBe(false);
    expect(verifyShopifyHmac(Buffer.concat([body, Buffer.from(' ')]), sig, 'shh')).toBe(false);
    expect(verifyShopifyHmac(body, undefined, 'shh')).toBe(false);
  });

  it('parseWebhook: order topic, webhook id as the idempotency key, bad signature refused', () => {
    const body = raw('shopify/order-create.json');
    const sig = createHmac('sha256', 'shh').update(body).digest('base64');
    const adapter = new ShopifyAdapter();
    const headers = {
      'x-shopify-hmac-sha256': sig,
      'x-shopify-topic': 'orders/create',
      'x-shopify-webhook-id': 'wh-1',
      'x-shopify-triggered-at': '2026-12-22T04:45:06Z',
    };
    const parsed = adapter.parseWebhook(
      { headers, rawBody: body, body: JSON.parse(body.toString()) },
      'shh',
    );
    expect(parsed).toMatchObject({ externalId: 'wh-1', topic: 'orders/create' });
    expect(parsed.order?.externalId).toBe('5821637902481');
    expect(parsed.sentAt).toBe(Math.floor(Date.parse('2026-12-22T04:45:06Z') / 1000));
    expect(() => adapter.parseWebhook({ headers, rawBody: body, body: {} }, 'wrong')).toThrow(
      WebhookSignatureError,
    );
    expect(() => adapter.parseWebhook({ headers, rawBody: body, body: {} }, null)).toThrow(
      WebhookSignatureError,
    );
    const other = adapter.parseWebhook(
      { headers: { ...headers, 'x-shopify-topic': 'app/uninstalled' }, rawBody: body, body: {} },
      'shh',
    );
    expect(other.ignored).toBe(true);
  });
});

describe('Amazon', () => {
  it('maps MFN COD: ex-tax unit price and rate from ItemTax, shipping net of discount', () => {
    const f = json('amazon/order.json');
    const o = mapAmazonOrder(f.order, f.items);
    expect(o).toMatchObject({
      externalId: '408-1234567-8901234',
      paymentMode: 'cod',
      fulfilment: 'self',
      shippingPaise: 0,
      customer: { phone: '9810011223', maskedByPlatform: false },
      shipping: { city: 'Gurugram', state: 'Haryana', pincode: '122001' },
    });
    // 1258.00 − 59.90 = 1198.10 for 2 units → 599.05; 59.90 / 1198.10 = 5 %
    expect(o.lines[0]).toMatchObject({
      channelSku: 'TEE-BLK-M',
      listingId: 'B0CXYZ1234',
      qty: 2,
      unitPricePaise: 59905,
      taxRate: 5,
      priceIncludesTax: false,
    });
  });

  it('FBA orders (AFN) are fba; missing phone is flagged masked', () => {
    const f = json('amazon/order-fba.json');
    const o = mapAmazonOrder(f.order, f.items);
    expect(o.fulfilment).toBe('fba');
    expect(o.paymentMode).toBe('prepaid');
    expect(o.customer).toMatchObject({ phone: '', maskedByPlatform: true });
  });
});

describe('Flipkart', () => {
  it('maps a shipment: order id, prepaid, tax-inclusive with unknown rate', () => {
    const o = mapFlipkartShipment(json('flipkart/shipment.json'));
    expect(o).toMatchObject({
      externalId: 'OD432112345678901000',
      paymentMode: 'prepaid',
      fulfilment: 'self',
      customer: { name: 'Sneha Patel', phone: '9925012345' },
      shipping: { landmark: 'Opp. ISRO', pincode: '380015' },
    });
    expect(o.lines[0]).toMatchObject({
      channelSku: 'CAP-NVY',
      unitPricePaise: 44800,
      taxRate: null,
      priceIncludesTax: true,
    });
  });

  it('FBF shipments are fbf', () => {
    expect(
      mapFlipkartShipment({ ...json('flipkart/shipment.json'), serviceProfile: 'FBF' }).fulfilment,
    ).toBe('fbf');
  });

  it('all items cancelled → order cancelled', () => {
    const s = json('flipkart/shipment.json');
    s.orderItems[0].status = 'CANCELLED';
    expect(mapFlipkartShipment(s).cancelled).toBe(true);
  });
});

describe('File portals', () => {
  it('groups rows by order id, maps aliases, reports bad rows', () => {
    const r = parsePortalCsv(raw('file/myntra-export.csv').toString(), {}, 'myntra');
    expect(r.orders.map((o) => o.externalId)).toEqual(['MYN-77001', 'MYN-77002']);
    expect(r.orders[0]).toMatchObject({ paymentMode: 'cod', customer: { phone: '9876501234' } });
    expect(r.orders[0].lines.map((l) => [l.channelSku, l.qty, l.unitPricePaise])).toEqual([
      ['TEE-BLK-M', 1, 62900],
      ['CAP-NVY', 1, 44900],
    ]);
    expect(r.orders[1].lines[0]).toMatchObject({ qty: 2, unitPricePaise: 99900 });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].line).toBe(5);
  });

  it('uses a header mapping and refuses files without the key columns', () => {
    const csv = 'Ref,Item,Units,Amount,PIN\nA1,SKU1,1,100,110001\n';
    const r = parsePortalCsv(csv, {
      Ref: 'order_id',
      Item: 'sku',
      Units: 'qty',
      Amount: 'price',
      PIN: 'pincode',
    });
    expect(r.orders).toHaveLength(1);
    expect(parsePortalCsv('a,b\n1,2\n').errors[0].error).toMatch(/Missing columns/);
  });
});

describe('Sandbox', () => {
  const catalog = {
    skus: [
      { code: 'A', title: 'Alpha', mrpPaise: 49900, taxRate: 12 },
      { code: 'B', title: 'Beta', mrpPaise: null, taxRate: 5 },
    ],
    pincodes: [{ pincode: '400053', city: 'Mumbai', state: 'Maharashtra' }],
  };
  it('is deterministic per seed and produces valid-looking orders', () => {
    const a = generateSandboxOrders(catalog, 10, 'seed-1');
    const b = generateSandboxOrders(catalog, 10, 'seed-1');
    expect(a.map((o) => o.externalId)).toEqual(b.map((o) => o.externalId));
    expect(new Set(a.map((o) => o.externalId)).size).toBe(10);
    for (const o of a) {
      expect(o.customer.phone).toMatch(/^[6-9]\d{9}$/);
      expect(o.lines.length).toBeGreaterThan(0);
      expect(o.shipping.pincode).toBe('400053');
    }
  });
  it('needs a catalogue', () =>
    expect(generateSandboxOrders({ skus: [], pincodes: [] }, 3, 's')).toEqual([]));
});
