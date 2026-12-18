import { readFileSync } from 'fs';
import { join } from 'path';
import { CLICKPOST_STATUS_CODES, ShipmentStatus } from '@oms/oms-domain';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import { mapScan } from '../../tracking/status-maps';
import { AdapterContext, CreateShipmentRequest } from './courier-adapter';
import {
  CLICKPOST_NDR_REASONS,
  CLICKPOST_STATUS_NAMES,
  ClickPostAdapter,
  clickpostPartner,
  parseClickPostTracking,
  parseClickPostWebhook,
} from './clickpost.adapter';

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      join(__dirname, '../../../test/fixtures/couriers/clickpost', `${name}.json`),
      'utf8',
    ),
  ) as Record<string, unknown>;

const aggregator = {
  id: 'cp',
  provider: 'clickpost',
  parentAccountId: null,
  aggregatorCourierId: null,
} as CourierAccount;
const child = {
  id: 'cp-dl',
  provider: 'delhivery',
  parentAccountId: 'cp',
  aggregatorCourierId: '4:Delhivery Surface',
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
const warehouse = {
  ...addr,
  name: 'Brand Warehouse',
  city: 'Bengaluru',
  pincode: '560100',
  gstin: '29ABCDE1234F1Z5',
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
  pickupLocationName: 'Primary',
  sender: warehouse,
  receiver: addr,
  returnAddress: warehouse,
  packages: [{ packageNo: 1, lengthMm: 200, widthMm: 150, heightMm: 100, weightG: 1200 }],
  lines: [{ sku: 'TEE', title: 'Tee', qty: 2, hsn: '6109', unitPricePaise: 75025 }],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function fakeFetch(routes: [RegExp, () => Response][]) {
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
  baseUrl: 'https://www.clickpost.in',
  urls: {},
  credentials: { username: 'brand', apiKey: 'k-123' },
  account,
  parent: account === aggregator ? null : aggregator,
  awbPool: { take: async () => null, add: async () => undefined, free: async () => 0 },
  http,
});

type Payload = {
  pickup_info: Record<string, unknown>;
  drop_info: Record<string, unknown>;
  shipment_details: Record<string, unknown>;
  additional: Record<string, unknown>;
};

describe('ClickPost payload builders', () => {
  it('reads cp_id and account code from a child account', () => {
    expect(clickpostPartner(child)).toEqual({ cpId: 4, accountCode: 'Delhivery Surface' });
    expect(clickpostPartner({ ...child, aggregatorCourierId: '9' } as CourierAccount)).toEqual({
      cpId: 9,
      accountCode: null,
    });
    expect(clickpostPartner(aggregator)).toEqual({ cpId: null, accountCode: null });
  });

  it('builds a COD forward order pinned to the child courier', () => {
    const p = ClickPostAdapter.createPayload(child, req) as Payload;
    expect(p.pickup_info).toMatchObject({
      pickup_name: 'Brand Warehouse',
      pickup_pincode: '560100',
      tin: '29ABCDE1234F1Z5',
    });
    expect(p.drop_info).toMatchObject({
      drop_name: 'Asha Rao',
      drop_address: '12 MG Road, Andheri West',
      drop_pincode: '400053',
    });
    expect(p.shipment_details).toMatchObject({
      order_id: 'SHP-100001',
      order_type: 'COD',
      delivery_type: 'FORWARD',
      cod_value: 1500.5,
      invoice_value: 1500.5,
      invoice_number: 'INV-1',
      length: 20,
      breadth: 15,
      height: 10,
      weight: 1200,
      courier_partner: 4,
      account_code: 'Delhivery Surface',
    });
    expect(p.shipment_details.items).toEqual([
      { sku: 'TEE', description: 'Tee', quantity: 2, price: 750.25, additional: { hsn: '6109' } },
    ]);
    expect(p.additional).toMatchObject({
      label: true,
      async: false,
      return_info: { pincode: '560100' },
    });
  });

  it('builds a prepaid order and lets ClickPost choose for the aggregator account', () => {
    const p = ClickPostAdapter.createPayload(aggregator, {
      ...req,
      paymentMode: 'prepaid',
      codAmountPaise: 0,
    }) as Payload;
    expect(p.shipment_details).toMatchObject({ order_type: 'PREPAID', cod_value: 0 });
    expect(p.shipment_details).not.toHaveProperty('courier_partner');
    expect(p.shipment_details).not.toHaveProperty('account_code');
  });

  it('builds a reverse pickup (RVP) from the customer to the warehouse', () => {
    const p = ClickPostAdapter.createPayload(child, { ...req, reverse: true }) as Payload;
    expect(p.pickup_info).toMatchObject({ pickup_name: 'Asha Rao', pickup_pincode: '400053' });
    expect(p.pickup_info).not.toHaveProperty('tin');
    expect(p.drop_info).toMatchObject({ drop_name: 'Brand Warehouse', drop_pincode: '560100' });
    expect(p.shipment_details).toMatchObject({
      order_type: 'PREPAID',
      delivery_type: 'RVP',
      cod_value: 0,
    });
    expect(p.additional).toMatchObject({
      rvp_reason: 'Customer return',
      return_info: { pincode: '400053' },
    });
  });

  it('maps NDR actions', () => {
    expect(
      ClickPostAdapter.ndrPayload(child, { awb: 'A', action: 'reattempt', date: '2026-12-24' }),
    ).toEqual([
      {
        waybill: 'A',
        cp_id: 4,
        account_code: 'Delhivery Surface',
        remarks: '',
        ndr_action: 'RE_ATTEMPT',
        reattempt_date: '2026-12-24',
      },
    ]);
    expect(ClickPostAdapter.ndrPayload(child, { awb: 'A', action: 'rto' })![0]).toMatchObject({
      ndr_action: 'RTO',
    });
    expect(
      ClickPostAdapter.ndrPayload(child, {
        awb: 'A',
        action: 'update_address',
        address: { line1: '14 MG Road', city: 'Mumbai', pincode: '400053', phone: '9000000000' },
      })![0],
    ).toMatchObject({
      ndr_action: 'CHANGE_ADDRESS',
      address: '14 MG Road, Mumbai',
      pincode: '400053',
      phone: '9000000000',
    });
    expect(ClickPostAdapter.ndrPayload(child, { awb: 'A', action: 'update_address' })).toBeNull();
  });
});

describe('ClickPost adapter calls', () => {
  it('creates the order with username and key, and reads waybill, label and partner', async () => {
    const { fn, calls } = fakeFetch([
      [/\/api\/v3\/create-order\//, () => json(fixture('create'))],
      [/\.pdf$/, () => new Response(Buffer.from('%PDF-1.4'), { status: 200 })],
    ]);
    const created = await new ClickPostAdapter(ctx(fn, child)).createShipment(child, req);
    expect(created).toMatchObject({
      awb: '1490118765432',
      subCourier: 'Delhivery',
      routingCode: 'MUM/AND',
      raw: { cp_id: 4, account_code: 'Delhivery Surface' },
    });
    expect(created.courierLabelPdf?.toString()).toBe('%PDF-1.4');
    expect(calls[0].url).toBe(
      'https://www.clickpost.in/api/v3/create-order/?username=brand&key=k-123',
    );
  });

  it('explains a refused order', async () => {
    const { fn } = fakeFetch([[/create-order/, () => json(fixture('create-failed'))]]);
    await expect(new ClickPostAdapter(ctx(fn)).createShipment(aggregator, req)).rejects.toThrow(
      'ClickPost refused the shipment: Drop pincode 999999 is not serviceable',
    );
  });

  it('cancels with waybill, cp_id and account code', async () => {
    const { fn, calls } = fakeFetch([[/cancel-order/, () => json(fixture('cancel'))]]);
    await new ClickPostAdapter(ctx(fn, child)).cancelShipment(child, '1490118765432');
    expect(calls[0].init.method).toBe('GET');
    expect(calls[0].url).toContain(
      'waybill=1490118765432&cp_id=4&account_code=Delhivery%20Surface',
    );
    await expect(
      new ClickPostAdapter(ctx(fn)).cancelShipment(aggregator, '1490118765432'),
    ).rejects.toThrow('ClickPost needs the courier partner');
  });

  it('tracks in batches of 10', async () => {
    const { fn, calls } = fakeFetch([[/track-order/, () => json(fixture('track'))]]);
    const awbs = Array.from({ length: 12 }, (_, i) => `AWB${i}`);
    await new ClickPostAdapter(ctx(fn, child)).track(child, awbs);
    expect(calls).toHaveLength(2);
    expect(decodeURIComponent(calls[1].url)).toContain('waybill=AWB10,AWB11');
  });

  it('acknowledges manifest and pickup without calls, and submits NDR actions', async () => {
    const { fn, calls } = fakeFetch([[/ndr-update/, () => json(fixture('ndr'))]]);
    const adapter = new ClickPostAdapter(ctx(fn, child));
    await expect(adapter.createManifest()).resolves.toEqual({ courierManifestId: null });
    await expect(
      adapter.requestPickup(child, {
        pickupLocationName: 'Primary',
        pickupDate: '2026-12-19',
        slot: null,
        expectedCount: 1,
      }),
    ).resolves.toMatchObject({ status: 'scheduled' });
    expect(calls).toHaveLength(0);
    const res = await adapter.submitNdrAction(child, { awb: '1490118765432', action: 'reattempt' });
    expect(res).toMatchObject({ supported: true, accepted: true, reference: 'NDR-77881' });
  });
});

describe('ClickPost tracking and webhook parsing', () => {
  it('parses tracking scans and puts the NDR bucket on the latest failed delivery', () => {
    const scans = parseClickPostTracking(fixture('track'));
    expect(scans.map((s) => s.code)).toEqual(['CP:1', 'CP:4', 'CP:5', 'CP:6', 'CP:9']);
    expect(scans[4]).toMatchObject({
      awb: '1490118765432',
      at: '2026-12-21T14:15:02.000Z',
      ndrReason: 'refused',
      expectedDeliveryDate: '2026-12-22',
      location: 'Andheri Hub, Mumbai',
    });
    expect(scans[0].at).toBe('2026-12-18T05:50:05.000Z');
    expect(scans.map((s) => mapScan('clickpost', s.code, s.text).status)).toEqual([
      'label_generated',
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'ndr',
    ]);
  });

  it('parses the flat webhook with its NDR status code', () => {
    const [scan] = parseClickPostWebhook(fixture('webhook'));
    expect(scan).toMatchObject({
      awb: '1490118765432',
      code: 'CP:9',
      text: 'Undelivered - Customer not available at address',
      at: '2026-12-21T14:15:02.000Z',
      ndrReason: 'customer_unavailable',
      expectedDeliveryDate: '2026-12-22',
    });
    expect(mapScan('clickpost', scan.code, scan.text)).toMatchObject({
      status: 'ndr',
      clickpostCode: 9,
      attempt: true,
    });
  });

  it('parses a nested status object and marks delivery as POD', () => {
    const [scan] = parseClickPostWebhook(fixture('webhook-nested'));
    expect(scan).toMatchObject({ code: 'CP:8', ndrReason: null, pod: { receiverName: null } });
    expect(mapScan('clickpost', scan.code, scan.text).status).toBe('delivered');
    expect(parseClickPostWebhook({ cp_id: 4 })).toEqual([]);
  });

  it('maps every ClickPost NDR code to one of our buckets', () => {
    for (const code of Object.keys(CLICKPOST_NDR_REASONS)) {
      const [scan] = parseClickPostWebhook({
        waybill: 'A',
        clickpost_status_code: 9,
        additional: { ndr_status_code: Number(code) },
      });
      expect(scan.ndrReason).toBe(CLICKPOST_NDR_REASONS[Number(code)]);
    }
  });
});

/**
 * Coverage of ClickPost unified codes by `mapGeneric` (via `mapScan`). The expected column is
 * what `mapGeneric` does today; codes marked REVIEW are reported as questionable mappings.
 */
describe('ClickPost CP:n mapping through mapScan', () => {
  const expected: Record<number, ShipmentStatus | null> = {
    0: null,
    1: 'label_generated', // OrderPlaced: after our label, never back to `created`.
    2: 'label_generated', // PickupPending: waiting for pickup.
    3: null,
    4: 'picked_up',
    5: 'in_transit',
    6: 'out_for_delivery',
    7: null, // NotServiceable: informational; the desk sees it on the timeline.
    8: 'delivered',
    9: 'ndr',
    10: 'cancelled',
    11: 'rto_initiated',
    12: 'rto_initiated',
    13: 'rto_in_transit',
    14: 'rto_delivered',
    15: null, // RTO-Failed: informational.
    16: 'lost',
    17: 'damaged',
    18: 'in_transit',
    19: null,
    20: 'in_transit',
    21: 'rto_in_transit',
    23: null,
    25: 'label_generated', // OutForPickup: waiting for pickup.
    26: null,
    27: 'rto_in_transit',
    28: 'label_generated', // AWB registered.
    30: null,
    31: null,
    32: null,
    48: null, // PartialDelivered (multi-piece): informational until MPS support.
    1004: 'in_transit',
    1005: 'in_transit',
    1006: 'in_transit',
  };

  it('has an expectation for every documented code', () => {
    expect(Object.keys(expected).sort()).toEqual(Object.keys(CLICKPOST_STATUS_NAMES).sort());
  });

  it.each(Object.entries(CLICKPOST_STATUS_NAMES))('CP:%s (%s)', (code, name) => {
    const mapped = mapScan('clickpost', `CP:${code}`, name);
    expect(mapped.status).toBe(expected[Number(code)]);
    expect(mapped.clickpostCode).toBe(Number(code));
    expect(mapped.attempt).toBe(mapped.status === 'ndr' || mapped.status === 'delivered');
    if (mapped.status === 'ndr') expect(mapped.ndrReason).not.toBeNull();
  });

  it('round-trips every code in CLICKPOST_STATUS_CODES', () => {
    for (const [status, codes] of Object.entries(CLICKPOST_STATUS_CODES))
      for (const code of codes) {
        const mapped = mapScan('clickpost', `CP:${code}`, null).status;
        // Codes that arrive after our label (1, 2, 25, 28) always land on label_generated.
        const expectedStatus = [1, 2, 25, 28].includes(code) ? 'label_generated' : status;
        expect([status, code, mapped]).toEqual([status, code, expectedStatus]);
      }
  });
});
