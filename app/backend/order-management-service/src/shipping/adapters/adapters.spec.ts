import type { CourierAccount } from '../../couriers/courier-account.entity';
import { CourierApiError, CreateShipmentRequest } from './courier-adapter';
import { DelhiveryAdapter, parseDelhiveryPush, parseDelhiveryTracking } from './delhivery.adapter';
import { SandboxAdapter, sandboxAwb, sandboxRoutingCode } from './sandbox.adapter';

const account = { id: 'a1', provider: 'delhivery' } as CourierAccount;
const addr = {
  name: 'Asha',
  phone: '9876543210',
  line1: '12 MG Road',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400053',
  country: 'India',
};
const req: CreateShipmentRequest = {
  shipmentNo: 'SHP-100001',
  orderNo: 'ORD-1',
  mode: 'surface',
  paymentMode: 'cod',
  codAmountPaise: 150050,
  declaredValuePaise: 150050,
  invoiceNo: 'INV-1',
  invoiceDate: '2026-12-11',
  pickupLocationName: 'DELHIVERY-WH-BLR-01',
  sender: { ...addr, name: 'WH', city: 'Bengaluru', pincode: '560100', gstin: '29ABCDE1234F1Z5' },
  receiver: addr,
  returnAddress: { ...addr, name: 'WH' },
  packages: [{ packageNo: 1, lengthMm: 200, widthMm: 150, heightMm: 100, weightG: 1200 }],
  lines: [{ sku: 'TEE', title: 'Tee', qty: 2, hsn: '6109', unitPricePaise: 75025 }],
};

describe('sandbox adapter', () => {
  it('issues Delhivery-shaped 13-digit AWBs', () => {
    const awb = sandboxAwb('delhivery');
    expect(awb).toMatch(/^1490\d{9}$/);
    expect(sandboxAwb('ekart')).toMatch(/^FMPC\d{14}$/);
  });

  it('builds a city/hub routing code', () => {
    expect(sandboxRoutingCode('Mumbai', '400053')).toMatch(/^MUM\/[A-Z]{3}$/);
  });

  it('creates shipments, manifests and pickups without calling a courier', async () => {
    const sandbox = new SandboxAdapter('delhivery');
    const created = await sandbox.createShipment(account, req);
    expect(created.awb).toMatch(/^1490\d{9}$/);
    expect(created.raw).toMatchObject({ sandbox: true, refnum: 'SHP-100001' });
    await expect(sandbox.requestPickup()).resolves.toMatchObject({ status: 'scheduled' });
    expect(
      (await sandbox.createManifest(account, { manifestNo: 'MF-1', awbs: [created.awb] }))
        .courierManifestId,
    ).toContain('MF-1');
    await expect(sandbox.track()).resolves.toEqual([]);
  });
});

describe('Delhivery adapter', () => {
  it('builds the create.json payload with seller GSTIN, COD in rupees and grams', () => {
    const payload = DelhiveryAdapter.createPayload(req) as {
      shipments: Record<string, unknown>[];
      pickup_location: { name: string };
    };
    expect(payload.pickup_location.name).toBe('DELHIVERY-WH-BLR-01');
    expect(payload.shipments[0]).toMatchObject({
      payment_mode: 'COD',
      cod_amount: 1500.5,
      pin: '400053',
      weight: 1200,
      seller_gst_tin: '29ABCDE1234F1Z5',
      shipping_mode: 'Surface',
      shipment_length: 20,
      order: 'SHP-100001',
    });
  });

  it('posts form data with the token and reads the waybill', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          success: true,
          packages: [{ status: 'Success', waybill: '1490999', sort_code: 'MUM/NSZ' }],
        }),
    });
    const adapter = new DelhiveryAdapter(
      'https://staging-express.delhivery.com/',
      { apiToken: 'tok' },
      fetchMock as unknown as typeof fetch,
    );
    const result = await adapter.createShipment(account, req);
    expect(result).toMatchObject({ awb: '1490999', routingCode: 'MUM/NSZ' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://staging-express.delhivery.com/api/cmu/create.json');
    expect(init.headers.Authorization).toBe('Token tok');
    expect(String(init.body).startsWith('format=json&data=')).toBe(true);
  });

  it('turns a refusal into a plain error', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ packages: [{ status: 'Fail', remarks: ['Pincode not serviceable'] }] }),
    });
    const adapter = new DelhiveryAdapter(
      'https://x',
      { apiToken: 't' },
      fetchMock as unknown as typeof fetch,
    );
    await expect(adapter.createShipment(account, req)).rejects.toThrow('Pincode not serviceable');
  });

  it('marks 5xx answers retryable', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 503, text: async () => 'down' });
    const adapter = new DelhiveryAdapter(
      'https://x',
      { apiToken: 't' },
      fetchMock as unknown as typeof fetch,
    );
    const error = await adapter.cancelShipment(account, '1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect((error as CourierApiError).retryable).toBe(true);
  });

  it('parses tracking scans oldest first with IST times', () => {
    const scans = parseDelhiveryTracking({
      ShipmentData: [
        {
          Shipment: {
            AWB: '1490999',
            ExpectedDeliveryDate: '2026-12-14T23:59:00',
            Scans: [
              {
                ScanDetail: {
                  Scan: 'In Transit',
                  ScanType: 'UD',
                  StatusCode: 'X-ILL1F',
                  ScanDateTime: '2026-12-12T09:00:00',
                  ScannedLocation: 'Bhiwandi_Hub',
                },
              },
              {
                ScanDetail: {
                  Scan: 'Manifested',
                  ScanType: 'UD',
                  StatusCode: 'X-UCI',
                  ScanDateTime: '2026-12-11T10:00:00',
                  ScannedLocation: 'Bengaluru',
                },
              },
            ],
          },
        },
      ],
    });
    expect(scans.map((s) => s.code)).toEqual(['UD:X-UCI', 'UD:X-ILL1F']);
    expect(scans[0].at).toBe('2026-12-11T04:30:00.000Z');
    expect(scans[1].expectedDeliveryDate).toBe('2026-12-14');
  });

  it('parses the push webhook with POD and NDR codes', () => {
    const [delivered] = parseDelhiveryPush({
      Shipment: {
        AWB: '1',
        ReceivedBy: 'Asha',
        Status: {
          Status: 'Delivered',
          StatusType: 'DL',
          StatusDateTime: '2026-12-13T15:00:00+05:30',
          StatusLocation: 'Mumbai',
        },
      },
    });
    expect(delivered).toMatchObject({
      code: 'DL:Delivered',
      pod: { receiverName: 'Asha' },
      location: 'Mumbai',
    });
    const [ndr] = parseDelhiveryPush({
      Shipment: {
        AWB: '1',
        NSLCode: 'EOD-74',
        Status: {
          Status: 'Pending',
          StatusType: 'UD',
          StatusDateTime: '2026-12-13T15:00:00',
          Instructions: 'Customer not available',
        },
      },
    });
    expect(ndr).toMatchObject({
      code: 'UD:EOD-74',
      ndrReason: 'EOD-74',
      text: 'Pending - Customer not available',
    });
  });
});

describe('Delhivery waybill pre-fetch and e-way bill (P8-03)', () => {
  it('parses bulk waybill answers in either shape', () => {
    expect(DelhiveryAdapter.parseWaybills('"1234567890123,1234567890124"')).toEqual([
      '1234567890123',
      '1234567890124',
    ]);
    expect(DelhiveryAdapter.parseWaybills('9988776655443, junk ,9988776655444')).toEqual([
      '9988776655443',
      '9988776655444',
    ]);
  });

  it('takes the waybill from the pool, pre-fetching when it is empty', async () => {
    const added: string[] = [];
    const pool = {
      take: jest.fn(async () => null),
      add: jest.fn(async (_p: string, awbs: string[]) => {
        added.push(...awbs);
      }),
      free: jest.fn(async () => 0),
    };
    const bodies: string[] = [];
    const http = jest.fn(async (url: string, init: RequestInit) => {
      if (url.includes('/waybill/api/bulk/json/'))
        return {
          ok: true,
          status: 200,
          text: async () => '"1111111111111,2222222222222,3333333333333"',
        };
      bodies.push(String(init.body));
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ packages: [{ status: 'Success', waybill: '1111111111111' }] }),
      };
    });
    const adapter = new DelhiveryAdapter('https://d.test', { apiToken: 't' }, http as never, pool);
    const result = await adapter.createShipment({} as never, req);
    expect(result.awb).toBe('1111111111111');
    expect(decodeURIComponent(bodies[0])).toContain('"waybill":"1111111111111"');
    expect(added).toEqual(['2222222222222', '3333333333333']);
  });

  it('sends the e-way bill number when there is one', () => {
    const payload = DelhiveryAdapter.createPayload({ ...req, ewaybillNo: '331000123456' }) as {
      shipments: Record<string, unknown>[];
    };
    expect(payload.shipments[0].ewbn).toBe('331000123456');
  });
});
