import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import { AdapterContext, CourierApiError, CreateShipmentRequest } from './courier-adapter';
import {
  ECOM_AWB_BATCH,
  EcomExpressAdapter,
  ecomDate,
  ecomTime,
  parseEcomTracking,
  parseEcomWebhook,
} from './ecom-express.adapter';

const fixtureDir = join(__dirname, '../../../test/fixtures/couriers/ecom-express');
const fixture = (name: string) => readFileSync(join(fixtureDir, name), 'utf8');
const json = (name: string) => JSON.parse(fixture(name));

const account = { id: 'a1', provider: 'ecom_express', services: ['cod'] } as CourierAccount;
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
  pickupLocationName: 'ECOM-WH-BLR-01',
  sender: wh,
  receiver: addr,
  returnAddress: wh,
  packages: [{ packageNo: 1, lengthMm: 200, widthMm: 150, heightMm: 100, weightG: 1200 }],
  lines: [{ sku: 'TEE', title: 'Tee', qty: 2, hsn: '6109', unitPricePaise: 75025 }],
};
const cod: CreateShipmentRequest = { ...base, paymentMode: 'cod', codAmountPaise: 150050 };

function fakeFetch(...bodies: unknown[]) {
  const queue = [...bodies];
  return jest.fn(async () => {
    const body = queue.shift() ?? {};
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: true, status: 200, text: async () => text };
  });
}

function pool(initial: string[] = []) {
  const free = [...initial];
  return {
    take: jest.fn(async () => free.shift() ?? null),
    add: jest.fn(async (_pool: string, awbs: string[]) => void free.push(...awbs)),
    free: jest.fn(async () => free.length),
  };
}

function adapter(fetchMock: jest.Mock, awbPool = pool()) {
  const ctx: AdapterContext = {
    baseUrl: 'https://clbeta.ecomexpress.in',
    urls: {
      ecom_express: 'https://clbeta.ecomexpress.in',
      ecom_express_tracking: 'https://clbeta.ecomexpress.in/track_me/api/mawbd/',
    },
    credentials: { username: 'brand_api', password: 's3cret' },
    account,
    parent: null,
    awbPool,
    http: fetchMock as unknown as typeof fetch,
  };
  return new EcomExpressAdapter(ctx);
}

const call = (mock: jest.Mock, i: number) => mock.mock.calls[i] as unknown as [string, RequestInit];
const form = (init: RequestInit) => new URLSearchParams(String(init.body));

describe('Ecom Express payload builders', () => {
  it('builds a forward prepaid shipment in kg, cm and rupees', () => {
    const p = EcomExpressAdapter.createPayload(base, '3018822001');
    expect(p).toMatchObject({
      AWB_NUMBER: '3018822001',
      ORDER_NUMBER: 'SHP-100001',
      PRODUCT: 'PPD',
      CONSIGNEE: 'Asha',
      PINCODE: '400053',
      COLLECTABLE_VALUE: 0,
      DECLARED_VALUE: 1500.5,
      ACTUAL_WEIGHT: 1.2,
      LENGTH: 20,
      BREADTH: 15,
      HEIGHT: 10,
      VOLUMETRIC_WEIGHT: 0.6,
      PIECES: 1,
      PICKUP_PINCODE: '560067',
      RETURN_NAME: 'WH Bengaluru',
      ITEM_DESCRIPTION: 'Tee x2',
      ADDITIONAL_INFORMATION: {
        INVOICE_NUMBER: 'INV-1',
        INVOICE_DATE: '2026-12-11',
        SELLER_GSTIN: '29ABCDE1234F1Z5',
        GST_HSN: '6109',
      },
    });
  });

  it('collects COD in rupees on the COD product', () => {
    expect(EcomExpressAdapter.createPayload(cod, '1')).toMatchObject({
      PRODUCT: 'COD',
      COLLECTABLE_VALUE: 1500.5,
    });
    expect(EcomExpressAdapter.poolFor(cod)).toBe('COD');
    expect(EcomExpressAdapter.poolFor(base)).toBe('PPD');
    expect(EcomExpressAdapter.poolFor({ ...cod, reverse: true })).toBe('REV');
  });

  it('builds a reverse pickup from the customer to our location', () => {
    const p = EcomExpressAdapter.reversePayload({ ...cod, reverse: true }, '3018822900') as {
      'ECOMEXPRESS-OBJECTS': { SHIPMENT: Record<string, unknown> };
    };
    expect(p['ECOMEXPRESS-OBJECTS'].SHIPMENT).toMatchObject({
      AWB_NUMBER: '3018822900',
      PRODUCT: 'REV',
      REVPICKUP_NAME: 'Asha',
      REVPICKUP_PINCODE: '400053',
      DROP_NAME: 'WH Bengaluru',
      DROP_PINCODE: '560067',
      COLLECTABLE_VALUE: 0,
      ACTUAL_WEIGHT: 1.2,
    });
  });
});

describe('Ecom Express AWB pool and create', () => {
  it('fetches AWBs when the pool is empty, pools the rest and manifests one', async () => {
    const fetchMock = fakeFetch(json('fetch-awb.json'), json('manifest-success.json'));
    const awbPool = pool();
    const result = await adapter(fetchMock, awbPool).createShipment(account, cod);
    expect(result.awb).toBe('3018822001');
    expect(awbPool.take).toHaveBeenCalledWith('COD');
    expect(awbPool.add).toHaveBeenCalledWith('COD', [
      '3018822002',
      '3018822003',
      '3018822004',
      '3018822005',
    ]);
    const [fetchUrl, fetchInit] = call(fetchMock, 0);
    expect(fetchUrl).toBe('https://clbeta.ecomexpress.in/apiv2/fetch_awb/');
    expect(Object.fromEntries(form(fetchInit))).toEqual({
      username: 'brand_api',
      password: 's3cret',
      count: String(ECOM_AWB_BATCH),
      type: 'COD',
    });
    expect((fetchInit.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    const [manifestUrl, manifestInit] = call(fetchMock, 1);
    expect(manifestUrl).toBe('https://clbeta.ecomexpress.in/apiv2/manifest_awb/');
    const [shipment] = JSON.parse(form(manifestInit).get('json_input') ?? '[]');
    expect(shipment).toMatchObject({ AWB_NUMBER: '3018822001', PRODUCT: 'COD' });
  });

  it('uses a pooled AWB without fetching', async () => {
    const fetchMock = fakeFetch(json('manifest-success.json'));
    await adapter(fetchMock, pool(['3018822001'])).createShipment(account, cod);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call(fetchMock, 0)[0]).toContain('/apiv2/manifest_awb/');
  });

  it('says so when Ecom hands out no AWBs', async () => {
    const fetchMock = fakeFetch({ success: 'no', awb: [], error: 'Invalid type' });
    await expect(adapter(fetchMock).createShipment(account, base)).rejects.toThrow(
      'Ecom Express gave no PPD AWB numbers: Invalid type',
    );
  });

  it('turns a manifest refusal into a plain error', async () => {
    const error = await adapter(fakeFetch(json('manifest-refused.json')), pool(['3018822001']))
      .createShipment(account, cod)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect((error as Error).message).toBe(
      'Ecom Express refused the shipment: INCORRECT_PINCODE: Pincode 799999 not serviceable for COD',
    );
  });

  it('manifests a reverse pickup on the REV pool and product', async () => {
    const fetchMock = fakeFetch(json('reverse-manifest-success.json'));
    const awbPool = pool(['3018822900']);
    const result = await adapter(fetchMock, awbPool).createShipment(account, {
      ...base,
      reverse: true,
    });
    expect(result.awb).toBe('3018822900');
    expect(awbPool.take).toHaveBeenCalledWith('REV');
    const [url, init] = call(fetchMock, 0);
    expect(url).toBe('https://clbeta.ecomexpress.in/apiv2/manifest_awb_rev_v2/');
    expect(JSON.parse(form(init).get('json_input') ?? '{}')).toMatchObject({
      'ECOMEXPRESS-OBJECTS': { SHIPMENT: { PRODUCT: 'REV', REVPICKUP_NAME: 'Asha' } },
    });
  });

  it('cancels by AWB and makes no manifest or pickup call', async () => {
    const fetchMock = fakeFetch(json('cancel.json'), [{ success: false, reason: 'Already RTO' }]);
    const ecom = adapter(fetchMock);
    await ecom.cancelShipment(account, '3018822001');
    expect(call(fetchMock, 0)[0]).toBe('https://clbeta.ecomexpress.in/apiv2/cancel_awb/');
    expect(form(call(fetchMock, 0)[1]).get('awbs')).toBe('3018822001');
    await expect(ecom.cancelShipment(account, '3018822002')).rejects.toThrow(
      'Ecom Express could not cancel 3018822002: Already RTO',
    );
    await expect(ecom.createManifest()).resolves.toEqual({ courierManifestId: null });
    await expect(
      ecom.requestPickup(account, {
        pickupLocationName: 'WH',
        pickupDate: '2026-12-19',
        slot: null,
        expectedCount: 2,
      }),
    ).resolves.toMatchObject({ status: 'scheduled' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('Ecom Express tracking and webhook parsing', () => {
  it('reads Ecom date formats as IST', () => {
    expect(ecomTime('14 Dec, 2026, 18:55 ')).toBe('2026-12-14T13:25:00.000Z');
    expect(ecomTime('14-Dec-2026 18:55')).toBe('2026-12-14T13:25:00.000Z');
    expect(ecomTime('2026-12-14 18:55:00')).toBe('2026-12-14T13:25:00.000Z');
    expect(ecomDate('15-Dec-2026')).toBe('2026-12-15');
    expect(ecomDate('2026-12-13')).toBe('2026-12-13');
    expect(ecomDate('')).toBeNull();
  });

  it('parses the tracking XML fixture with prefixed codes, IST times and NDR reasons', () => {
    const scans = parseEcomTracking(fixture('track.xml'));
    const first = scans.filter((s) => s.awb === '3018822001');
    expect(first.map((s) => s.code)).toEqual(['ECOM:001', 'ECOM:003', 'ECOM:006', 'ECOM:201']);
    expect(first[0]).toMatchObject({
      at: '2026-12-12T12:15:00.000Z',
      location: 'Bengaluru',
      expectedDeliveryDate: '2026-12-15',
      ndrReason: null,
    });
    expect(first[3]).toMatchObject({
      ndrReason: '201',
      text: 'Undelivered - Consignee not available',
      at: '2026-12-14T13:25:00.000Z',
    });
  });

  it('marks movement after the RTO lock as the return leg', () => {
    const rto = parseEcomTracking(fixture('track.xml')).filter((s) => s.awb === '3018822002');
    expect(rto.map((s) => s.code)).toEqual(['ECOM:006', 'ECOM:127', 'ECOM:RT-003', 'ECOM:RT-999']);
    expect(rto[3].pod).toBeNull();
    expect(parseEcomTracking('<ecomexpress-objects/>')).toEqual([]);
  });

  it('tracks through the tracking host with credentials in the query', async () => {
    const fetchMock = fakeFetch(fixture('track.xml'));
    const scans = await adapter(fetchMock).track(account, ['3018822001', '3018822002']);
    expect(scans).toHaveLength(8);
    const [url] = call(fetchMock, 0);
    expect(url).toBe(
      'https://clbeta.ecomexpress.in/track_me/api/mawbd/?awb=3018822001%2C3018822002&username=brand_api&password=s3cret',
    );
  });

  it('parses the NDR webhook with the raw reason code', () => {
    const [scan] = parseEcomWebhook(json('webhook-ndr.json'));
    expect(scan).toMatchObject({
      awb: '3018822001',
      code: 'ECOM:205',
      ndrReason: '205',
      text: 'Undelivered - Cash not ready',
      location: 'BOM-ANDHERI-DC',
      at: '2026-12-14T13:35:31.000Z',
    });
  });

  it('parses the RTO delivered webhook as the return leg', () => {
    const [scan] = parseEcomWebhook(json('webhook-rto-delivered.json'));
    expect(scan).toMatchObject({ code: 'ECOM:RT-999', pod: null, ndrReason: null });
    expect(parseEcomWebhook({ awb: '1' })).toEqual([]);
  });
});

describe('Ecom Express NDR actions', () => {
  it('maps re-attempt (RAD with date), address update and RTO', () => {
    expect(
      EcomExpressAdapter.ndrPayload({ awb: '1', action: 'reattempt', date: '2026-12-20' }),
    ).toMatchObject({ awb: '1', instruction: 'RAD', scheduled_delivery_date: '2026-12-20' });
    expect(
      EcomExpressAdapter.ndrPayload({ awb: '1', action: 'reattempt' })?.scheduled_delivery_date,
    ).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(
      EcomExpressAdapter.ndrPayload({
        awb: '1',
        action: 'update_address',
        address: { line1: '14 Link Rd', city: 'Mumbai', pincode: '400053', phone: '9000000000' },
      }),
    ).toMatchObject({
      instruction: 'RAD',
      consignee_address: { CA1: '14 Link Rd', CA3: 'Mumbai', CA4: '400053' },
      mobile: '9000000000',
    });
    expect(EcomExpressAdapter.ndrPayload({ awb: '1', action: 'rto' })).toMatchObject({
      instruction: 'RTO',
    });
  });

  it('reports an address change without an address as unsupported (desk email)', async () => {
    const fetchMock = fakeFetch();
    await expect(
      adapter(fetchMock).submitNdrAction(account, { awb: '1', action: 'update_address' }),
    ).resolves.toMatchObject({ supported: false, accepted: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('submits to ndr_resolutions and reads acceptance or rejection', async () => {
    const fetchMock = fakeFetch(json('ndr-response.json'), json('ndr-rejected.json'));
    const ecom = adapter(fetchMock);
    await expect(
      ecom.submitNdrAction(account, { awb: '3018822001', action: 'reattempt', date: '2026-12-20' }),
    ).resolves.toMatchObject({ supported: true, accepted: true });
    const [url, init] = call(fetchMock, 0);
    expect(url).toBe('https://clbeta.ecomexpress.in/apiv2/ndr_resolutions/');
    expect(JSON.parse(form(init).get('json_input') ?? '[]')[0]).toMatchObject({
      instruction: 'RAD',
    });
    await expect(
      ecom.submitNdrAction(account, { awb: '3018822001', action: 'rto' }),
    ).resolves.toMatchObject({
      supported: true,
      accepted: false,
      message: 'Shipment is not in undelivered status',
    });
  });
});
