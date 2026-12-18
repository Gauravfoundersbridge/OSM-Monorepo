import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import { AdapterContext, CourierApiError, CreateShipmentRequest } from './courier-adapter';
import {
  XpressbeesAdapter,
  parseXpressbeesTracking,
  parseXpressbeesWebhook,
} from './xpressbees.adapter';

const fixtureDir = join(__dirname, '../../../test/fixtures/couriers/xpressbees');
const fixture = (name: string) => readFileSync(join(fixtureDir, name), 'utf8');
const json = (name: string) => JSON.parse(fixture(name));

const account = {
  id: 'a1',
  provider: 'xpressbees',
  services: ['cod', 'prepaid'],
} as CourierAccount;
const addr = {
  name: 'Asha',
  phone: '9876543210',
  line1: '12 MG Road',
  line2: 'Andheri West',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400053',
  country: 'India',
};
const wh = {
  ...addr,
  name: 'WH Bengaluru',
  line1: 'Plot 4, KIADB',
  line2: '',
  city: 'Bengaluru',
  state: 'Karnataka',
  pincode: '560067',
  gstin: '29ABCDE1234F1Z5',
};
const base: CreateShipmentRequest = {
  shipmentNo: 'SHP-100001',
  orderNo: 'ORD-1',
  mode: 'surface',
  paymentMode: 'prepaid',
  codAmountPaise: 0,
  declaredValuePaise: 150050,
  invoiceNo: 'INV-1',
  invoiceDate: '2026-12-11',
  pickupLocationName: 'XB-WH-BLR-01',
  sender: wh,
  receiver: addr,
  returnAddress: wh,
  packages: [{ packageNo: 1, lengthMm: 200, widthMm: 150, heightMm: 100, weightG: 1200 }],
  lines: [{ sku: 'TEE', title: 'Tee', qty: 2, hsn: '6109', unitPricePaise: 75025 }],
};
const cod: CreateShipmentRequest = { ...base, paymentMode: 'cod', codAmountPaise: 150050 };

type Reply = { status?: number; body?: unknown; binary?: boolean };
function fakeFetch(...replies: Reply[]) {
  const queue = [...replies];
  return jest.fn(async () => {
    const r = queue.shift() ?? { status: 200, body: {} };
    const status = r.status ?? 200;
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {});
    return {
      ok: status < 400,
      status,
      text: async () => text,
      arrayBuffer: async () => new TextEncoder().encode('%PDF-1.4 label').buffer,
    };
  });
}

function adapter(fetchMock: jest.Mock, credentials: Record<string, string> = { b2cToken: 'b2c' }) {
  const ctx: AdapterContext = {
    baseUrl: 'https://shipment.xbees.in/api/',
    urls: {},
    credentials,
    account,
    parent: null,
    awbPool: { take: jest.fn(), add: jest.fn(), free: jest.fn() },
    http: fetchMock as unknown as typeof fetch,
  };
  return new XpressbeesAdapter(ctx);
}

describe('Xpressbees payload builder', () => {
  it('builds a forward prepaid shipment in grams, cm and rupees', () => {
    const p = XpressbeesAdapter.createPayload(base);
    expect(p).toMatchObject({
      order_number: 'SHP-100001',
      payment_type: 'prepaid',
      order_amount: 1500.5,
      collectable_amount: 0,
      package_weight: 1200,
      package_length: 20,
      package_breadth: 15,
      package_height: 10,
      request_auto_pickup: 'yes',
      invoice_number: 'INV-1',
      consignee: { name: 'Asha', pincode: '400053', address_2: 'Andheri West' },
      pickup: {
        warehouse_name: 'XB-WH-BLR-01',
        pincode: '560067',
        gst_number: '29ABCDE1234F1Z5',
      },
    });
    expect(p.order_items).toEqual([
      { name: 'Tee', qty: 2, price: 750.25, sku: 'TEE', hsn: '6109' },
    ]);
  });

  it('collects COD in rupees', () => {
    expect(XpressbeesAdapter.createPayload(cod)).toMatchObject({
      payment_type: 'cod',
      collectable_amount: 1500.5,
    });
  });

  it('builds a reverse pickup from the customer to our location', () => {
    const p = XpressbeesAdapter.createPayload({ ...cod, reverse: true });
    expect(p).toMatchObject({
      payment_type: 'reverse',
      collectable_amount: 0,
      pickup: { name: 'Asha', pincode: '400053', warehouse_name: 'RVP-SHP-100001' },
      consignee: { name: 'WH Bengaluru', pincode: '560067' },
    });
  });

  it('uses the B2B token over 20 kg or for heavy accounts', () => {
    const heavy = {
      ...base,
      packages: [{ ...base.packages[0], weightG: 20_500 }],
    };
    expect(XpressbeesAdapter.isHeavy(base, account)).toBe(false);
    expect(XpressbeesAdapter.isHeavy(heavy, account)).toBe(true);
    expect(XpressbeesAdapter.isHeavy(base, { services: ['heavy'] })).toBe(true);
  });
});

describe('Xpressbees adapter calls', () => {
  it('creates a shipment with the B2C bearer token and downloads the label', async () => {
    const fetchMock = fakeFetch({ body: json('create-success.json') }, { binary: true });
    const result = await adapter(fetchMock).createShipment(account, cod);
    expect(result).toMatchObject({
      awb: '14244820019731',
      routingCode: 'BOM/ADH',
      subCourier: 'Xpressbees Surface',
    });
    expect(result.courierLabelPdf?.toString()).toContain('%PDF');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://shipment.xbees.in/api/shipments2');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer b2c');
    expect(JSON.parse(String(init.body))).toMatchObject({ payment_type: 'cod' });
    const [labelUrl, labelInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(labelUrl).toContain('14244820019731.pdf');
    expect((labelInit.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('uses the B2B token for heavy shipments and says when it is missing', async () => {
    const heavy = { ...base, packages: [{ ...base.packages[0], weightG: 25_000 }] };
    const fetchMock = fakeFetch({ body: json('create-success.json') }, { status: 404 });
    const result = await adapter(fetchMock, { b2cToken: 'b2c', b2bToken: 'b2b' }).createShipment(
      account,
      heavy,
    );
    expect(result.courierLabelPdf).toBeNull();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer b2b');
    await expect(adapter(fakeFetch()).createShipment(account, heavy)).rejects.toThrow(
      'Xpressbees B2B token is missing',
    );
  });

  it('turns a refusal into a plain error', async () => {
    const error = await adapter(fakeFetch({ body: json('create-refused.json') }))
      .createShipment(account, base)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect((error as Error).message).toBe(
      'Xpressbees refused the shipment: Delivery pincode 799999 is not serviceable',
    );
  });

  it('cancels, manifests and auto-schedules pickups', async () => {
    const fetchMock = fakeFetch(
      { body: { status: true, message: 'Cancelled' } },
      { body: { status: true, data: 'https://xbees/manifest.pdf' } },
      { body: { status: false, message: 'Already delivered' } },
    );
    const xb = adapter(fetchMock);
    await xb.cancelShipment(account, '14244820019731');
    const [cancelUrl, cancelInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(cancelUrl).toBe('https://shipment.xbees.in/api/shipments2/cancel');
    expect(JSON.parse(String(cancelInit.body))).toEqual({ awb: '14244820019731' });
    await expect(
      xb.createManifest(account, { manifestNo: 'MF-1', pickupLocationName: 'WH', awbs: ['1'] }),
    ).resolves.toEqual({ courierManifestId: 'https://xbees/manifest.pdf' });
    await expect(xb.cancelShipment(account, '9')).rejects.toThrow(
      'Xpressbees could not cancel 9: Already delivered',
    );
    await expect(
      xb.requestPickup(account, {
        pickupLocationName: 'XB-WH',
        pickupDate: '2026-12-19',
        slot: null,
        expectedCount: 3,
      }),
    ).resolves.toEqual({ courierPickupId: 'XB-AUTO-XB-WH-2026-12-19', status: 'scheduled' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('tracks one AWB per call', async () => {
    const fetchMock = fakeFetch({ body: json('track.json') });
    const scans = await adapter(fetchMock).track(account, ['14244820019731']);
    expect(scans).toHaveLength(5);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      'https://shipment.xbees.in/api/shipments2/track/14244820019731',
    );
  });
});

describe('Xpressbees tracking and webhook parsing', () => {
  it('parses tracking history oldest first with prefixed codes and IST times', () => {
    const scans = parseXpressbeesTracking(json('track.json'));
    expect(scans.map((s) => s.code)).toEqual(['XB:DRC', 'XB:PU', 'XB:IT', 'XB:OFD', 'XB:EX:CNA']);
    expect(scans[0].at).toBe('2026-12-12T04:30:00.000Z');
    expect(scans[4]).toMatchObject({
      ndrReason: 'CNA',
      text: 'Consignee not available - Customer not available at address',
      location: 'Mumbai Andheri DC',
      expectedDeliveryDate: '2026-12-15',
    });
    expect(scans[3].ndrReason).toBeNull();
  });

  it('parses the delivered webhook with POD', () => {
    const [scan] = parseXpressbeesWebhook(json('webhook-delivered.json'));
    expect(scan).toMatchObject({
      awb: '14244820019731',
      code: 'XB:DL',
      at: '2026-12-15T07:50:45.000Z',
      pod: { receiverName: 'Asha' },
      ndrReason: null,
    });
  });

  it('parses the NDR webhook with the raw reason code', () => {
    const [scan] = parseXpressbeesWebhook(json('webhook-ndr.json'));
    expect(scan).toMatchObject({
      code: 'XB:EX:REF',
      ndrReason: 'REF',
      expectedDeliveryDate: '2026-12-16',
      text: 'Undelivered - Consignee refused to accept',
    });
    expect(parseXpressbeesWebhook({ nope: true })).toEqual([]);
  });
});

describe('Xpressbees NDR actions', () => {
  it('maps re-attempt, change address and RTO', () => {
    expect(
      XpressbeesAdapter.ndrPayload({ awb: '1', action: 'reattempt', date: '2026-12-20' }),
    ).toEqual([{ awb: '1', action: 're-attempt', action_data: { re_attempt_date: '2026-12-20' } }]);
    const tomorrowish = XpressbeesAdapter.ndrPayload({ awb: '1', action: 'reattempt' });
    expect((tomorrowish?.[0].action_data as Record<string, string>).re_attempt_date).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
    expect(
      XpressbeesAdapter.ndrPayload({
        awb: '1',
        action: 'update_address',
        address: { line1: '14 Link Rd', city: 'Mumbai', pincode: '400053', phone: '9000000000' },
      }),
    ).toEqual([
      {
        awb: '1',
        action: 'change_address',
        action_data: { address_1: '14 Link Rd', address_2: 'Mumbai', phone: '9000000000' },
      },
    ]);
    expect(XpressbeesAdapter.ndrPayload({ awb: '1', action: 'rto' })).toEqual([
      { awb: '1', action: 'rto', action_data: {} },
    ]);
  });

  it('reports an address change without an address as unsupported (desk email)', async () => {
    const fetchMock = fakeFetch();
    const result = await adapter(fetchMock).submitNdrAction(account, {
      awb: '1',
      action: 'update_address',
    });
    expect(result).toMatchObject({ supported: false, accepted: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('submits the action and reads acceptance or rejection', async () => {
    const ok = await adapter(fakeFetch({ body: json('ndr-response.json') })).submitNdrAction(
      account,
      { awb: '14244820019731', action: 'reattempt', date: '2026-12-20' },
    );
    expect(ok).toMatchObject({ supported: true, accepted: true, reference: 'NDR-88213' });
    const no = await adapter(fakeFetch({ body: json('ndr-rejected.json') })).submitNdrAction(
      account,
      { awb: '14244820019731', action: 'rto' },
    );
    expect(no).toMatchObject({
      supported: true,
      accepted: false,
      message: 'Re-attempt date cannot be more than 5 days ahead',
    });
  });
});
