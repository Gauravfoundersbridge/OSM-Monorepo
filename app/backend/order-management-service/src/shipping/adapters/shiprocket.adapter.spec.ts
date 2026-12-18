import { readFileSync } from 'fs';
import { join } from 'path';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import { mapScan, registerStatusMap } from '../../tracking/status-maps';
import { SHIPROCKET_PREFIX, mapShiprocket } from '../../tracking/status-maps/shiprocket';
import { AdapterContext, CourierApiError, CreateShipmentRequest } from './courier-adapter';
import {
  ShiprocketAdapter,
  clearShiprocketTokens,
  parseShiprocketTracking,
  parseShiprocketWebhook,
  shiprocketCourierId,
  shiprocketTime,
} from './shiprocket.adapter';

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      join(__dirname, '../../../test/fixtures/couriers/shiprocket', `${name}.json`),
      'utf8',
    ),
  ) as Record<string, unknown>;

const aggregator = {
  id: 'sr',
  provider: 'shiprocket',
  parentAccountId: null,
  aggregatorCourierId: null,
} as CourierAccount;
const child = {
  id: 'sr-xb',
  provider: 'xpressbees',
  parentAccountId: 'sr',
  aggregatorCourierId: '24',
} as CourierAccount;

const addr = {
  name: 'Asha Rao',
  phone: '9876543210',
  email: 'asha@example.com',
  line1: '12 MG Road',
  line2: 'Andheri West',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400053',
  country: 'India',
};
const warehouse = { ...addr, name: 'Brand Warehouse', city: 'Bengaluru', pincode: '560100' };
const req: CreateShipmentRequest = {
  shipmentNo: 'SHP-100001',
  orderNo: 'ORD-1',
  mode: 'surface',
  paymentMode: 'cod',
  codAmountPaise: 150050,
  declaredValuePaise: 150050,
  invoiceNo: 'INV-1',
  invoiceDate: '2026-12-11',
  pickupLocationName: 'Primary',
  sender: warehouse,
  receiver: addr,
  returnAddress: warehouse,
  packages: [{ packageNo: 1, lengthMm: 200, widthMm: 150, heightMm: 100, weightG: 1200 }],
  lines: [{ sku: 'TEE', title: 'Tee', qty: 2, hsn: '6109', unitPricePaise: 75025 }],
};

type Route = [RegExp, () => Response];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function fakeFetch(routes: Route[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    const route = routes.find(([re]) => re.test(u));
    if (!route) throw new Error(`unexpected call ${u}`);
    return route[1]();
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const ctx = (http: typeof fetch, account: CourierAccount = aggregator): AdapterContext => ({
  baseUrl: 'https://apiv2.shiprocket.in/v1/external',
  urls: {},
  credentials: { email: 'api@brand.example', password: 'secret' },
  account,
  parent: account === aggregator ? null : aggregator,
  awbPool: { take: async () => null, add: async () => undefined, free: async () => 0 },
  http,
});

const body = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;

beforeEach(() => clearShiprocketTokens());

describe('Shiprocket payload builders', () => {
  const now = new Date('2026-12-18T06:00:00Z');

  it('builds a COD adhoc order with rupees, cm and kg', () => {
    const p = ShiprocketAdapter.adhocOrderPayload(req, now);
    expect(p).toMatchObject({
      order_id: 'SHP-100001',
      order_date: '2026-12-11 00:00',
      pickup_location: 'Primary',
      billing_customer_name: 'Asha',
      billing_last_name: 'Rao',
      billing_address: '12 MG Road',
      billing_address_2: 'Andheri West',
      billing_pincode: '400053',
      billing_phone: '9876543210',
      shipping_is_billing: true,
      payment_method: 'COD',
      sub_total: 1500.5,
      length: 20,
      breadth: 15,
      height: 10,
      weight: 1.2,
    });
    expect(p.order_items).toEqual([
      {
        name: 'Tee',
        sku: 'TEE',
        units: 2,
        selling_price: 750.25,
        discount: 0,
        tax: 0,
        hsn: '6109',
      },
    ]);
  });

  it('builds a prepaid order and uses today when there is no invoice date', () => {
    const p = ShiprocketAdapter.adhocOrderPayload(
      {
        ...req,
        paymentMode: 'prepaid',
        codAmountPaise: 0,
        declaredValuePaise: 99900,
        invoiceDate: null,
      },
      now,
    );
    expect(p).toMatchObject({
      payment_method: 'Prepaid',
      sub_total: 999,
      order_date: '2026-12-18 11:30',
    });
  });

  it('builds a return order: pick up at the customer, deliver to the warehouse', () => {
    const p = ShiprocketAdapter.returnOrderPayload({ ...req, reverse: true }, now);
    expect(p).toMatchObject({
      order_id: 'SHP-100001',
      pickup_customer_name: 'Asha',
      pickup_pincode: '400053',
      pickup_phone: '9876543210',
      shipping_customer_name: 'Brand',
      shipping_last_name: 'Warehouse',
      shipping_pincode: '560100',
      payment_method: 'Prepaid',
      sub_total: 1500.5,
      weight: 1.2,
    });
  });

  it('pins the courier for a child account and lets Shiprocket choose for the aggregator', () => {
    expect(shiprocketCourierId(child)).toBe(24);
    expect(shiprocketCourierId(aggregator)).toBeNull();
    expect(ShiprocketAdapter.assignAwbPayload(child, 498765432)).toEqual({
      shipment_id: 498765432,
      courier_id: 24,
    });
    expect(ShiprocketAdapter.assignAwbPayload(aggregator, 498765432)).toEqual({
      shipment_id: 498765432,
    });
    expect(ShiprocketAdapter.assignAwbPayload(child, 1, true)).toMatchObject({ is_return: 1 });
  });

  it('maps NDR actions to re-attempt / return and leaves address changes to the desk', () => {
    expect(
      ShiprocketAdapter.ndrPayload({
        awb: '1',
        action: 'reattempt',
        date: '2026-12-24',
        instructions: 'Call first',
      }),
    ).toEqual({ action: 're-attempt', comments: 'Call first', deferred_date: '2026-12-24' });
    expect(ShiprocketAdapter.ndrPayload({ awb: '1', action: 'reattempt' })).toMatchObject({
      action: 're-attempt',
    });
    expect(ShiprocketAdapter.ndrPayload({ awb: '1', action: 'rto' })).toMatchObject({
      action: 'return',
    });
    expect(
      ShiprocketAdapter.ndrPayload({
        awb: '1',
        action: 'update_address',
        address: { line1: 'x', pincode: '1' },
      }),
    ).toBeNull();
  });
});

describe('Shiprocket adapter calls', () => {
  const createRoutes = (): Route[] => [
    [/\/auth\/login$/, () => json(fixture('login'))],
    [/\/orders\/create\/adhoc$/, () => json(fixture('create-adhoc'))],
    [/\/orders\/create\/return$/, () => json(fixture('create-return'))],
    [/\/courier\/assign\/awb$/, () => json(fixture('assign-awb'))],
    [/\/courier\/generate\/label$/, () => json(fixture('label'))],
    [/\.pdf$/, () => new Response(Buffer.from('%PDF-1.4'), { status: 200 })],
  ];

  it('creates the order, assigns the child courier, fetches the label', async () => {
    const { fn, calls } = fakeFetch(createRoutes());
    const adapter = new ShiprocketAdapter(ctx(fn, child));
    const created = await adapter.createShipment(child, req);
    expect(created).toMatchObject({
      awb: '77123456789',
      subCourier: 'Xpressbees Surface',
      routingCode: 'BOM/AND',
      raw: { order_id: 512345678, shipment_id: 498765432, courier_company_id: 24 },
    });
    expect(created.courierLabelPdf?.toString()).toBe('%PDF-1.4');
    const assign = calls.find((c) => c.url.endsWith('/courier/assign/awb'));
    expect(body(assign!.init)).toEqual({ shipment_id: 498765432, courier_id: 24 });
    expect((assign!.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer eyJhbGciOiJIUzI1NiJ9.sr-test-token',
    );
  });

  it('creates a return order for reverse pickups', async () => {
    const { fn, calls } = fakeFetch(createRoutes());
    await new ShiprocketAdapter(ctx(fn)).createShipment(aggregator, { ...req, reverse: true });
    expect(calls.some((c) => c.url.endsWith('/orders/create/return'))).toBe(true);
    const assign = calls.find((c) => c.url.endsWith('/courier/assign/awb'));
    expect(body(assign!.init)).toEqual({ shipment_id: 498765999, is_return: 1 });
  });

  it('explains a failed AWB assignment', async () => {
    const routes = createRoutes();
    routes[3] = [/\/courier\/assign\/awb$/, () => json(fixture('assign-awb-failed'))];
    const { fn } = fakeFetch(routes);
    await expect(new ShiprocketAdapter(ctx(fn)).createShipment(aggregator, req)).rejects.toThrow(
      'Shiprocket could not assign an AWB: Selected courier is not serviceable for pincode 400053',
    );
  });

  it('logs in once for two calls (token cache)', async () => {
    const { fn, calls } = fakeFetch([
      [/\/auth\/login$/, () => json(fixture('login'))],
      [/\/orders\/cancel\/shipment\/awbs$/, () => json(fixture('cancel'))],
    ]);
    await new ShiprocketAdapter(ctx(fn)).cancelShipment(aggregator, '77123456789');
    await new ShiprocketAdapter(ctx(fn)).cancelShipment(aggregator, '77123456790');
    expect(calls.filter((c) => c.url.endsWith('/auth/login'))).toHaveLength(1);
    expect(body(calls[1].init)).toEqual({ awbs: ['77123456789'] });
  });

  it('logs in again once when the token is rejected', async () => {
    let cancels = 0;
    const { fn, calls } = fakeFetch([
      [/\/auth\/login$/, () => json(fixture('login'))],
      [
        /\/orders\/cancel\/shipment\/awbs$/,
        () => (++cancels === 1 ? json({ message: 'Token expired' }, 401) : json(fixture('cancel'))),
      ],
    ]);
    await new ShiprocketAdapter(ctx(fn)).cancelShipment(aggregator, '77123456789');
    expect(calls.filter((c) => c.url.endsWith('/auth/login'))).toHaveLength(2);
    expect(cancels).toBe(2);
  });

  it('gives up after one re-login', async () => {
    const { fn } = fakeFetch([
      [/\/auth\/login$/, () => json(fixture('login'))],
      [/\/orders\/cancel\/shipment\/awbs$/, () => json({ message: 'Unauthorized' }, 401)],
    ]);
    await expect(
      new ShiprocketAdapter(ctx(fn)).cancelShipment(aggregator, '1'),
    ).rejects.toBeInstanceOf(CourierApiError);
  });

  it('resolves shipment ids, books the pickup and generates the manifest', async () => {
    const { fn, calls } = fakeFetch([
      [/\/auth\/login$/, () => json(fixture('login'))],
      [/\/courier\/track\/awb\//, () => json(fixture('track'))],
      [/\/courier\/generate\/pickup$/, () => json({ message: 'Already in Pickup Queue.' }, 400)],
      [/\/manifests\/generate$/, () => json(fixture('manifest'))],
    ]);
    const res = await new ShiprocketAdapter(ctx(fn)).createManifest(aggregator, {
      manifestNo: 'MF-1',
      pickupLocationName: 'Primary',
      awbs: ['77123456789'],
    });
    expect(res.courierManifestId).toContain('MANIFEST-0001.pdf');
    const manifest = calls.find((c) => c.url.endsWith('/manifests/generate'));
    expect(body(manifest!.init)).toEqual({ shipment_id: [498765432] });
  });

  it('acknowledges pickups without a call', async () => {
    const { fn, calls } = fakeFetch([]);
    await expect(
      new ShiprocketAdapter(ctx(fn)).requestPickup(aggregator, {
        pickupLocationName: 'Primary',
        pickupDate: '2026-12-19',
        slot: null,
        expectedCount: 3,
      }),
    ).resolves.toMatchObject({ status: 'scheduled' });
    expect(calls).toHaveLength(0);
  });

  it('tracks each AWB and submits NDR actions', async () => {
    const { fn, calls } = fakeFetch([
      [/\/auth\/login$/, () => json(fixture('login'))],
      [/\/courier\/track\/awb\//, () => json(fixture('track'))],
      [/\/ndr\/.+\/action$/, () => json(fixture('ndr-action'))],
    ]);
    const adapter = new ShiprocketAdapter(ctx(fn));
    const scans = await adapter.track(aggregator, ['77123456789', '77123456789']);
    expect(scans).toHaveLength(8);
    expect(calls.filter((c) => c.url.includes('/courier/track/awb/'))).toHaveLength(2);
    const ndr = await adapter.submitNdrAction(aggregator, { awb: '77123456789', action: 'rto' });
    expect(ndr).toMatchObject({ supported: true, accepted: true });
    expect(calls.at(-1)!.url).toMatch(/\/ndr\/77123456789\/action$/);
    expect(
      await adapter.submitNdrAction(aggregator, {
        awb: '77123456789',
        action: 'update_address',
        address: { line1: 'x', pincode: '400053' },
      }),
    ).toMatchObject({ supported: false });
  });
});

describe('Shiprocket tracking and webhook parsing', () => {
  beforeAll(() => registerStatusMap(SHIPROCKET_PREFIX, mapShiprocket));

  it('reads Shiprocket timestamps as IST', () => {
    expect(shiprocketTime('21 12 2026 19:45:02')).toBe('2026-12-21T14:15:02.000Z');
    expect(shiprocketTime('2026-12-21 19:45:02')).toBe('2026-12-21T14:15:02.000Z');
  });

  it('parses tracking activities oldest first with codes and EDD', () => {
    const scans = parseShiprocketTracking('77123456789', fixture('track')).sort((a, b) =>
      a.at.localeCompare(b.at),
    );
    expect(scans.map((s) => s.code)).toEqual(['SR:NA', 'SR:42', 'SR:38', 'SR:17']);
    expect(scans[3]).toMatchObject({
      awb: '77123456789',
      text: 'OUT FOR DELIVERY - Out for delivery',
      location: 'Andheri Hub, Mumbai',
      at: '2026-12-21T03:42:44.000Z',
      expectedDeliveryDate: '2026-12-22',
    });
    expect(scans.map((s) => mapScan('shiprocket', s.code, s.text).status)).toEqual([
      null,
      'picked_up',
      'in_transit',
      'out_for_delivery',
    ]);
  });

  it('parses the webhook into scans and maps the NDR', () => {
    const scans = parseShiprocketWebhook(fixture('webhook'));
    expect(scans.map((s) => s.code)).toEqual(['SR:42', 'SR:17', 'SR:21']);
    const last = scans[2];
    expect(last.at).toBe('2026-12-21T14:15:02.000Z');
    expect(mapScan('shiprocket', last.code, last.text)).toMatchObject({
      status: 'ndr',
      clickpostCode: 9,
      ndrReason: 'refused',
      attempt: true,
    });
  });

  it('adds the current status when no scan carries it, and skips bodies without an AWB', () => {
    const scans = parseShiprocketWebhook({
      awb: '1',
      current_status: 'DELIVERED',
      shipment_status: 'DELIVERED',
      shipment_status_id: 7,
      current_timestamp: '22 12 2026 14:05:00',
      scans: [],
    });
    expect(scans).toEqual([
      expect.objectContaining({ code: 'SR:7', text: 'DELIVERED', at: '2026-12-22T08:35:00.000Z' }),
    ]);
    expect(parseShiprocketWebhook({ current_status: 'X' })).toEqual([]);
  });
});
