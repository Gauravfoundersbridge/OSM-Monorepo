import * as fs from 'fs';
import * as path from 'path';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import { AdapterContext, CourierApiError, CreateShipmentRequest } from './courier-adapter';
import { DtdcAdapter, dtdcTime, parseDtdcTracking } from './dtdc.adapter';

const dir = path.join(__dirname, '../../../test/fixtures/couriers/dtdc');
const fixture = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
const json = (name: string) => JSON.parse(fixture(name)) as Record<string, unknown>;
const labelPdf = fs.readFileSync(path.join(dir, 'label.pdf'));

const account = { id: 'a1', provider: 'dtdc' } as CourierAccount;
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

type Consignment = Record<string, unknown> & {
  origin_details: Record<string, unknown>;
  destination_details: Record<string, unknown>;
};
const consignment = (r: CreateShipmentRequest) =>
  (DtdcAdapter.createPayload(r, 'GL1234') as { consignments: Consignment[] }).consignments[0];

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

const ctx = (http: jest.Mock, extra: Record<string, string> = {}): AdapterContext =>
  ({
    baseUrl: 'https://demodashboardapi.shipsy.in',
    urls: { dtdc_tracking: 'https://blktracksvc.dtdc.com/dtdc-api' },
    credentials: { accessToken: 'tok-1', customerCode: 'GL1234', ...extra },
    account,
    parent: null,
    awbPool: {} as AdapterContext['awbPool'],
    http: http as unknown as typeof fetch,
  }) as AdapterContext;

describe('DTDC payloads', () => {
  it('builds a prepaid softdata booking', () => {
    const c = consignment(req);
    expect(c).toMatchObject({
      customer_code: 'GL1234',
      service_type_id: 'GROUND EXPRESS',
      consignment_type: 'forward',
      load_type: 'NON-DOCUMENT',
      weight_unit: 'kg',
      weight: 1.2,
      dimension_unit: 'cm',
      length: 20,
      width: 15,
      height: 10,
      declared_value: 1500.5,
      cod_amount: 0,
      cod_collection_mode: '',
      customer_reference_number: 'SHP-100001',
      invoice_number: 'INV-1',
      num_pieces: 1,
    });
    expect(c.origin_details).toMatchObject({ name: 'WH Bengaluru', pincode: '560100' });
    expect(c.destination_details).toMatchObject({
      name: 'Asha Rao',
      address_line_2: 'Andheri West',
      pincode: '400053',
    });
  });

  it('collects COD in rupees and picks the service type by mode', () => {
    const c = consignment({ ...req, mode: 'express', paymentMode: 'cod', codAmountPaise: 99900 });
    expect(c).toMatchObject({
      service_type_id: 'B2C PRIORITY',
      cod_collection_mode: 'cash',
      cod_amount: 999,
    });
    expect(consignment({ ...req, mode: 'air' }).service_type_id).toBe('B2C SMART EXPRESS');
  });

  it('books a reverse pickup from the customer to our location', () => {
    const c = consignment({ ...req, reverse: true, paymentMode: 'cod', codAmountPaise: 5000 });
    expect(c).toMatchObject({ consignment_type: 'reverse', cod_amount: 0 });
    expect(c.origin_details).toMatchObject({ name: 'Asha Rao', pincode: '400053' });
    expect(c.destination_details).toMatchObject({ name: 'WH Bengaluru', pincode: '560100' });
  });
});

describe('DTDC adapter calls', () => {
  it('books with the api-key header and fetches the label PDF', async () => {
    const http = fakeFetch({ body: fixture('create-success.json') }, { body: labelPdf });
    const result = await new DtdcAdapter(ctx(http)).createShipment(account, req);
    expect(result.awb).toBe('D80012345');
    expect(result.routingCode).toBe('BOM');
    expect(Buffer.isBuffer(result.courierLabelPdf)).toBe(true);
    expect(result.courierLabelPdf?.subarray(0, 4).toString()).toBe('%PDF');
    const [url, init] = http.mock.calls[0];
    expect(url).toBe(
      'https://demodashboardapi.shipsy.in/api/customer/integration/consignment/softdata',
    );
    expect(init.headers['api-key']).toBe('tok-1');
    expect(JSON.parse(init.body).consignments[0].customer_reference_number).toBe('SHP-100001');
    const [labelUrl, labelInit] = http.mock.calls[1];
    expect(labelUrl).toBe(
      'https://demodashboardapi.shipsy.in/api/customer/integration/consignment/shippinglabel/stream?reference_number=D80012345&label_code=SHIP_LABEL_4X6&label_format=pdf',
    );
    expect(labelInit.headers.Accept).toBe('application/pdf');
  });

  it('keeps the booking when the label cannot be fetched', async () => {
    const http = fakeFetch(
      { body: fixture('create-success.json') },
      { status: 404, body: 'not found' },
    );
    const result = await new DtdcAdapter(ctx(http)).createShipment(account, req);
    expect(result.awb).toBe('D80012345');
    expect(result.courierLabelPdf).toBeNull();
    expect(result.raw.labelError).toBe('DTDC answered HTTP 404');
  });

  it('rejects a label answer that is not a PDF', async () => {
    const http = fakeFetch({ body: '<html>error</html>' });
    await expect(new DtdcAdapter(ctx(http)).label('D1')).rejects.toThrow(
      'DTDC did not send a PDF label for D1',
    );
  });

  it('turns a refusal into a plain error', async () => {
    const http = fakeFetch({ body: fixture('create-refused.json') });
    const error = await new DtdcAdapter(ctx(http))
      .createShipment(account, req)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect((error as Error).message).toBe(
      'DTDC refused the shipment: Destination pincode 400053 is not serviceable for service type GROUND EXPRESS',
    );
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('cancels and reports cancel failures', async () => {
    const ok = fakeFetch({ body: fixture('cancel-success.json') });
    await new DtdcAdapter(ctx(ok)).cancelShipment(account, 'D80012345');
    expect(JSON.parse(ok.mock.calls[0][1].body)).toEqual({
      AWBNo: ['D80012345'],
      customerCode: 'GL1234',
    });
    const failed = fakeFetch({
      body: JSON.stringify({
        success: false,
        failures: [{ reference_number: 'D1', message: 'Consignment already picked up' }],
      }),
    });
    await expect(new DtdcAdapter(ctx(failed)).cancelShipment(account, 'D1')).rejects.toThrow(
      'DTDC could not cancel D1: Consignment already picked up',
    );
  });

  it('treats pickup as arranged with the branch, without a call', async () => {
    const http = fakeFetch();
    const result = await new DtdcAdapter(ctx(http)).requestPickup(account, {
      pickupLocationName: 'WH-BLR-01',
      pickupDate: '2026-12-18',
      slot: null,
      expectedCount: 3,
    });
    expect(result).toEqual({
      courierPickupId: 'DTDC-BRANCH-2026-12-18-WH-BLR-01',
      status: 'scheduled',
    });
    expect(http).not.toHaveBeenCalled();
    expect(new DtdcAdapter(ctx(http)).parseWebhook()).toEqual([]);
  });

  it('tracks on the tracking host, one AWB per call', async () => {
    const http = fakeFetch(
      { body: fixture('track.json') },
      { body: fixture('track-delivered.json') },
    );
    const scans = await new DtdcAdapter(ctx(http)).track(account, ['D80012345', 'D80012346']);
    expect(scans).toHaveLength(5);
    const [url, init] = http.mock.calls[0];
    expect(url).toBe('https://blktracksvc.dtdc.com/dtdc-api/rest/JSONCnTrk/getTrackDetails');
    expect(init.headers['X-Access-Token']).toBe('tok-1');
    expect(JSON.parse(init.body)).toEqual({
      trkType: 'cnno',
      strcnno: 'D80012345',
      addtnlDtl: 'Y',
    });
  });

  it('logs in to the tracking host when a tracking login is set', async () => {
    const http = fakeFetch({ body: 'trk-token' }, { body: fixture('track.json') });
    await new DtdcAdapter(ctx(http, { trackingUsername: 'user', trackingPassword: 'pass' })).track(
      account,
      ['D80012345'],
    );
    expect(http.mock.calls[0][0]).toBe(
      'https://blktracksvc.dtdc.com/dtdc-api/api/dtdc/authenticate?username=user&password=pass',
    );
    expect(http.mock.calls[1][1].headers['X-Access-Token']).toBe('trk-token');
  });
});

describe('DTDC tracking parser', () => {
  it('reads ddmmyyyy + hhmm IST times', () => {
    expect(dtdcTime('18122026', '1415')).toBe('2026-12-18T08:45:00.000Z');
    expect(dtdcTime('18122026', null)).toBe('2026-12-17T18:30:00.000Z');
  });

  it('parses scans oldest first with prefixed codes and the NDR remark', () => {
    const scans = parseDtdcTracking(json('track.json'));
    expect(scans.map((s) => s.code)).toEqual([
      'DTDC:BKD',
      'DTDC:OBMN',
      'DTDC:OUTDLV',
      'DTDC:NONDLV',
    ]);
    expect(scans[0]).toMatchObject({
      awb: 'D80012345',
      at: '2026-12-17T10:00:00.000Z',
      location: 'BANGALORE',
      ndrReason: null,
      expectedDeliveryDate: '2026-12-19',
    });
    expect(scans[3]).toMatchObject({
      text: 'Not Delivered - CONSIGNEE NOT AVAILABLE',
      ndrReason: 'CONSIGNEE NOT AVAILABLE',
      at: '2026-12-18T08:45:00.000Z',
    });
  });

  it('adds the receiver on delivery', () => {
    const [scan] = parseDtdcTracking(json('track-delivered.json'));
    expect(scan).toMatchObject({ code: 'DTDC:DLV', pod: { receiverName: 'ASHA' } });
  });

  it('returns no scans for an unknown AWB and raises other failures', () => {
    expect(parseDtdcTracking(json('track-not-found.json'))).toEqual([]);
    expect(() =>
      parseDtdcTracking({
        statusFlag: false,
        errorDetails: [{ value: 'Access token expired' }],
      }),
    ).toThrow('DTDC tracking failed: Access token expired');
  });
});
