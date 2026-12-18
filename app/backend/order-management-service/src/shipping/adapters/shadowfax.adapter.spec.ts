import * as fs from 'fs';
import * as path from 'path';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
  AdapterContext,
  CourierApiError,
  CreateShipmentRequest,
  NdrActionInput,
} from './courier-adapter';
import { ShadowfaxAdapter, parseShadowfaxPush, parseShadowfaxTracking } from './shadowfax.adapter';

const dir = path.join(__dirname, '../../../test/fixtures/couriers/shadowfax');
const fixture = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
const json = (name: string) => JSON.parse(fixture(name)) as Record<string, unknown>;
const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');

const account = { id: 'a1', provider: 'shadowfax' } as CourierAccount;
const customer = {
  name: 'Asha Rao',
  phone: '9876543210',
  line1: '12 MG Road',
  line2: 'Andheri West',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400053',
  country: 'India',
};
const warehouse = {
  ...customer,
  name: 'WH Bengaluru',
  line1: 'Plot 7, KIADB',
  line2: undefined,
  city: 'Bengaluru',
  state: 'Karnataka',
  pincode: '560100',
  gstin: '29ABCDE1234F1Z5',
};
const req: CreateShipmentRequest = {
  shipmentNo: 'SHP-100001',
  orderNo: 'ORD-1',
  mode: 'surface',
  paymentMode: 'prepaid',
  codAmountPaise: 0,
  declaredValuePaise: 150050,
  invoiceNo: 'INV-1',
  invoiceDate: '2026-12-17',
  pickupLocationName: 'WH-BLR-01',
  sender: warehouse,
  receiver: customer,
  returnAddress: warehouse,
  packages: [{ packageNo: 1, lengthMm: 200, widthMm: 150, heightMm: 100, weightG: 1200 }],
  lines: [{ sku: 'TEE', title: 'Tee', qty: 2, hsn: '6109', unitPricePaise: 75025 }],
};

function fakeFetch(...answers: { status?: number; body: string | Buffer }[]) {
  const fn = jest.fn();
  for (const a of answers)
    fn.mockResolvedValueOnce(
      new Response(a.body as ConstructorParameters<typeof Response>[0], {
        status: a.status ?? 200,
      }),
    );
  return fn;
}

const ctx = (http: jest.Mock): AdapterContext =>
  ({
    baseUrl: 'https://dale.staging.shadowfax.in',
    urls: {},
    credentials: { token: 'sfx-tok' },
    account,
    parent: null,
    awbPool: {} as AdapterContext['awbPool'],
    http: http as unknown as typeof fetch,
  }) as AdapterContext;

describe('Shadowfax payloads', () => {
  it('builds a prepaid standard (marketplace) order', () => {
    const p = ShadowfaxAdapter.createPayload(req) as Record<string, Record<string, unknown>>;
    expect(p.order_type).toBe('marketplace');
    expect(p.order_details).toMatchObject({
      client_order_id: 'SHP-100001',
      actual_weight: 1200,
      volumetric_weight: 600,
      payment_mode: 'Prepaid',
      cod_amount: 0,
      product_value: 1500.5,
      length: 20,
    });
    expect(p.customer_details).toMatchObject({ name: 'Asha Rao', pincode: '400053' });
    expect(p.pickup_details).toMatchObject({ pincode: '560100', unique_code: 'WH-BLR-01' });
    expect(p.rts_details).toMatchObject({ pincode: '560100' });
    expect((p.product_details as unknown as Record<string, unknown>[])[0]).toMatchObject({
      sku_id: 'TEE',
      quantity: 2,
      price: 750.25,
      hsn_code: '6109',
      seller_details: { gstin_number: '29ABCDE1234F1Z5' },
    });
  });

  it('collects COD in rupees and sends express as hyperlocal', () => {
    const p = ShadowfaxAdapter.createPayload({
      ...req,
      mode: 'express',
      paymentMode: 'cod',
      codAmountPaise: 150050,
    }) as Record<string, Record<string, unknown>>;
    expect(p.order_type).toBe('hyperlocal');
    expect(p.order_details).toMatchObject({ payment_mode: 'COD', cod_amount: 1500.5 });
  });

  it('builds a reverse pickup from the customer to our location', () => {
    const p = ShadowfaxAdapter.reversePayload({ ...req, reverse: true }) as Record<
      string,
      Record<string, unknown>
    >;
    expect(p.client_order_number).toBe('SHP-100001');
    expect(p.address_attributes).toMatchObject({
      name: 'Asha Rao',
      address_line: '12 MG Road, Andheri West',
      pincode: '400053',
    });
    expect(p.seller_attributes).toMatchObject({ name: 'WH Bengaluru', pincode: '560100' });
    expect((p.skus_attributes as unknown as Record<string, unknown>[])[0]).toMatchObject({
      client_sku_id: 'TEE',
      price: 750.25,
    });
  });
});

describe('Shadowfax adapter calls', () => {
  it('creates a forward order with the token and fetches the label', async () => {
    const http = fakeFetch({ body: fixture('create-success.json') }, { body: pdf });
    const result = await new ShadowfaxAdapter(ctx(http)).createShipment(account, req);
    expect(result).toMatchObject({
      awb: 'SF1234567890ABC',
      routingCode: 'MUM-ANH',
      expectedDeliveryDate: '2026-12-20',
    });
    expect(result.courierLabelPdf?.subarray(0, 4).toString()).toBe('%PDF');
    const [url, init] = http.mock.calls[0];
    expect(url).toBe('https://dale.staging.shadowfax.in/api/v3/clients/orders/');
    expect(init.headers.Authorization).toBe('Token sfx-tok');
    expect(http.mock.calls[1][0]).toBe(
      'https://dale.staging.shadowfax.in/api/v3/clients/orders/label/?awb_numbers=SF1234567890ABC&format=pdf',
    );
  });

  it('keeps the order when the label is missing', async () => {
    const http = fakeFetch({ body: fixture('create-success.json') }, { status: 404, body: '' });
    const result = await new ShadowfaxAdapter(ctx(http)).createShipment(account, req);
    expect(result.courierLabelPdf).toBeNull();
    expect(result.raw.labelError).toBe('Shadowfax answered HTTP 404');
  });

  it('creates a reverse pickup on the requests API', async () => {
    const http = fakeFetch({ body: fixture('reverse-success.json') });
    const result = await new ShadowfaxAdapter(ctx(http)).createShipment(account, {
      ...req,
      reverse: true,
    });
    expect(result.awb).toBe('R0987654321XYZ');
    expect(http).toHaveBeenCalledTimes(1);
    expect(http.mock.calls[0][0]).toBe('https://dale.staging.shadowfax.in/api/v3/clients/requests');
  });

  it('turns a refusal into a plain error', async () => {
    const http = fakeFetch({ body: fixture('create-refused.json') });
    const error = await new ShadowfaxAdapter(ctx(http))
      .createShipment(account, req)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect((error as Error).message).toBe(
      'Shadowfax refused the shipment: Pincode 400053 is not serviceable for marketplace orders',
    );
  });

  it('reports bad credentials in plain language', async () => {
    const http = fakeFetch({ status: 401, body: '{"detail":"Invalid token."}' });
    await expect(new ShadowfaxAdapter(ctx(http)).createShipment(account, req)).rejects.toThrow(
      'Shadowfax rejected the credentials; update the courier account.',
    );
  });

  it('cancels and reports cancel failures', async () => {
    const ok = fakeFetch({
      body: JSON.stringify({
        responseCode: 200,
        responseMsg: 'Request has been marked as cancelled',
      }),
    });
    await new ShadowfaxAdapter(ctx(ok)).cancelShipment(account, 'SF1');
    expect(JSON.parse(ok.mock.calls[0][1].body)).toEqual({
      awb_number: 'SF1',
      cancel_remarks: 'Cancelled by seller',
    });
    const failed = fakeFetch({
      body: JSON.stringify({ message: 'Failure', errors: 'Order already picked up' }),
    });
    await expect(new ShadowfaxAdapter(ctx(failed)).cancelShipment(account, 'SF1')).rejects.toThrow(
      'Shadowfax could not cancel SF1: Order already picked up',
    );
  });

  it('tracks each AWB', async () => {
    const http = fakeFetch({ body: fixture('track.json') });
    const scans = await new ShadowfaxAdapter(ctx(http)).track(account, ['SF1234567890ABC']);
    expect(scans).toHaveLength(5);
    expect(http.mock.calls[0][0]).toBe(
      'https://dale.staging.shadowfax.in/api/v3/clients/orders/SF1234567890ABC/track/',
    );
  });
});

describe('Shadowfax NDR actions', () => {
  const ndr = (input: Partial<NdrActionInput>) =>
    ShadowfaxAdapter.ndrPayload({ awb: 'SF1', action: 'reattempt', ...input } as NdrActionInput);

  it('maps re-attempt, with and without a date', () => {
    expect(ndr({})).toEqual({ awb_number: 'SF1', remarks: '', action: 'reattempt' });
    expect(ndr({ date: '2026-12-22', instructions: 'Call before coming' })).toEqual({
      awb_number: 'SF1',
      remarks: 'Call before coming',
      action: 'reattempt',
      reattempt_date: '2026-12-22',
    });
  });

  it('maps an address update', () => {
    expect(
      ndr({
        action: 'update_address',
        address: { line1: 'Flat 4, Sea View', pincode: '400050', phone: '9000000000' },
      }),
    ).toEqual({
      awb_number: 'SF1',
      remarks: '',
      action: 'update_details',
      customer_details: {
        contact: '9000000000',
        address_line_1: 'Flat 4, Sea View',
        address_line_2: '',
        pincode: '400050',
      },
    });
  });

  it('maps RTO', () => {
    expect(ndr({ action: 'rto' })).toMatchObject({ action: 'rto' });
  });

  it('reports unsupported cases without calling Shadowfax', async () => {
    const http = fakeFetch();
    const adapter = new ShadowfaxAdapter(ctx(http));
    const noAddress = await adapter.submitNdrAction(account, {
      awb: 'SF1',
      action: 'update_address',
      address: null,
    });
    expect(noAddress).toMatchObject({ supported: false, accepted: false });
    expect(noAddress.message).toMatch(/needs the new address line and pincode/);
    const unknown = await adapter.submitNdrAction(account, {
      awb: 'SF1',
      action: 'hold' as NdrActionInput['action'],
    });
    expect(unknown).toMatchObject({ supported: false, accepted: false });
    expect(unknown.message).toBe('Shadowfax does not take the NDR action "hold" by API.');
    expect(http).not.toHaveBeenCalled();
  });

  it('submits a supported action and reads the answer', async () => {
    const http = fakeFetch(
      { body: JSON.stringify({ message: 'Success', errors: '', data: { request_id: 77 } }) },
      { body: JSON.stringify({ message: 'Failure', errors: 'NDR window closed' }) },
    );
    const adapter = new ShadowfaxAdapter(ctx(http));
    const ok = await adapter.submitNdrAction(account, {
      awb: 'SF1',
      action: 'reattempt',
      date: '2026-12-22',
    });
    expect(ok).toMatchObject({ supported: true, accepted: true, reference: '77', message: null });
    expect(http.mock.calls[0][0]).toBe(
      'https://dale.staging.shadowfax.in/api/v3/clients/orders/ndr/',
    );
    const refused = await adapter.submitNdrAction(account, { awb: 'SF1', action: 'rto' });
    expect(refused).toMatchObject({
      supported: true,
      accepted: false,
      message: 'NDR window closed',
    });
  });
});

describe('Shadowfax parsing', () => {
  it('parses tracking oldest first with prefixed codes, IST times and NDR reasons', () => {
    const scans = parseShadowfaxTracking(json('track.json'));
    expect(scans.map((s) => s.code)).toEqual([
      'SFX:new',
      'SFX:picked',
      'SFX:recd_at_fwd_hub',
      'SFX:ofd',
      'SFX:nc',
    ]);
    expect(scans[0]).toMatchObject({
      awb: 'SF1234567890ABC',
      at: '2026-12-17T05:32:45.000Z',
      location: null,
      expectedDeliveryDate: '2026-12-20',
      ndrReason: null,
    });
    expect(scans[2].at).toBe('2026-12-17T18:10:00.000Z');
    expect(scans[4]).toMatchObject({
      text: 'Not Contactable - Customer phone switched off',
      ndrReason: 'nc: Customer phone switched off',
      location: 'Mumbai_Andheri_DC',
      at: '2026-12-18T08:50:11.000Z',
    });
  });

  it('returns no scans for an unknown AWB and raises other failures', () => {
    expect(parseShadowfaxTracking({ message: 'Failure', errors: 'AWB not found' })).toEqual([]);
    expect(() => parseShadowfaxTracking({ message: 'Failure', errors: 'Rate limited' })).toThrow(
      'Shadowfax tracking failed: Rate limited',
    );
  });

  it('parses a delivered webhook with POD', () => {
    const [scan] = parseShadowfaxPush(json('webhook-delivered.json'));
    expect(scan).toMatchObject({
      awb: 'SF1234567890ABC',
      code: 'SFX:delivered',
      at: '2026-12-19T06:15:30.000Z',
      pod: { receiverName: 'Asha Rao', relation: 'Self', otpVerified: true },
      ndrReason: null,
    });
  });

  it('parses an NDR webhook', () => {
    const [scan] = parseShadowfaxPush(json('webhook-ndr.json'));
    expect(scan).toMatchObject({
      code: 'SFX:cid',
      ndrReason: 'cid: Customer asked to deliver on Monday',
      at: '2026-12-18T08:50:11.000Z',
      pod: null,
    });
  });

  it('parses a list of RTS events and skips bodies without an AWB', () => {
    const scans = parseShadowfaxPush(JSON.parse(fixture('webhook-rts.json')));
    expect(scans.map((s) => s.code)).toEqual(['SFX:rts', 'SFX:rts_d']);
    expect(parseShadowfaxPush({ status_id: 'ofd' })).toEqual([]);
    expect(parseShadowfaxPush(null)).toEqual([]);
  });
});
