import * as fs from 'fs';
import * as path from 'path';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
  BluedartAdapter,
  BluedartCredentials,
  bluedartTime,
  parseBluedartPush,
  parseBluedartTracking,
  splitBluedartAddress,
} from './bluedart.adapter';
import { AdapterContext, CourierApiError, CreateShipmentRequest } from './courier-adapter';

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, '../../../test/fixtures/couriers/bluedart', name), 'utf8');

const account = { id: 'a1', provider: 'bluedart' } as CourierAccount;
const creds: BluedartCredentials = {
  loginId: 'BLR00001',
  licenseKey: 'lic-123',
  areaCode: 'BLR',
  customerCode: '123456',
  productCode: 'A',
};
const customer = {
  name: 'Asha Rao',
  phone: '9876543210',
  email: 'asha@example.com',
  line1: '12 MG Road',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400053',
  country: 'India',
};
const warehouse = {
  ...customer,
  name: 'WH Bengaluru',
  line1: 'Plot 7, KIADB Industrial Area',
  city: 'Bengaluru',
  state: 'Karnataka',
  pincode: '560100',
  gstin: '29ABCDE1234F1Z5',
};
const req: CreateShipmentRequest = {
  shipmentNo: 'SHP-100001',
  orderNo: 'ORD-1',
  mode: 'air',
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
const now = new Date('2026-12-17T10:00:00Z');

type Payload = {
  Request: {
    Consignee: Record<string, unknown>;
    Shipper: Record<string, unknown>;
    Returnadds: Record<string, unknown>;
    Services: Record<string, unknown>;
  };
  Profile: Record<string, unknown>;
};

function fakeFetch(...answers: { status?: number; body: string }[]) {
  const fn = jest.fn();
  for (const a of answers)
    fn.mockResolvedValueOnce(new Response(a.body, { status: a.status ?? 200 }));
  return fn;
}

const ctx = (http: jest.Mock): AdapterContext =>
  ({
    baseUrl: 'https://apigateway-sandbox.bluedart.com',
    urls: {},
    credentials: { ...creds } as Record<string, string>,
    account,
    parent: null,
    awbPool: {} as AdapterContext['awbPool'],
    http: http as unknown as typeof fetch,
  }) as AdapterContext;

const tokenAnswer = { body: JSON.stringify({ JWTToken: 'jwt-abc' }) };

describe('splitBluedartAddress', () => {
  it('keeps short addresses on one line', () => {
    expect(splitBluedartAddress(['12 MG Road', null, 'Mumbai'])).toEqual({
      lines: ['12 MG Road, Mumbai'],
      truncated: false,
      overflow: '',
    });
  });

  it('wraps on word boundaries within 30 characters', () => {
    const split = splitBluedartAddress(
      'Flat 402, Sunshine Apartments, Near Lokhandwala Circle, Andheri West',
    );
    expect(split.truncated).toBe(false);
    expect(split.lines).toEqual([
      'Flat 402, Sunshine Apartments,',
      'Near Lokhandwala Circle,',
      'Andheri West',
    ]);
    split.lines.forEach((l) => expect(l.length).toBeLessThanOrEqual(30));
  });

  it('splits a word longer than a line instead of dropping it', () => {
    const split = splitBluedartAddress('Block-A1-Tower-Seven-Wing-B-Floor-12 Pune');
    expect(split.lines[0]).toHaveLength(30);
    expect(split.lines.join('')).toContain('Floor-12');
    expect(split.lines.join(' ')).toContain('Pune');
  });

  it('cuts overflow into the last line and reports what was cut', () => {
    const long =
      'House 15, 3rd Cross, 4th Main Road, Indiranagar 2nd Stage, Behind Metro Pillar 92, Opposite Corner House Ice Creams';
    const split = splitBluedartAddress(long);
    expect(split.lines).toHaveLength(3);
    expect(split.truncated).toBe(true);
    split.lines.forEach((l) => expect(l.length).toBeLessThanOrEqual(30));
    // Nothing is lost: the lines plus the overflow hold every word.
    const kept = `${split.lines.join(' ')} ${split.overflow}`;
    for (const word of long.split(' ')) expect(kept).toContain(word);
  });

  it('collapses whitespace and handles empty input', () => {
    expect(splitBluedartAddress(['  12   MG  Road ', ''])).toMatchObject({
      lines: ['12 MG Road'],
    });
    expect(splitBluedartAddress([])).toEqual({ lines: [], truncated: false, overflow: '' });
  });
});

describe('Bluedart payloads', () => {
  it('builds a prepaid waybill with area, product and customer codes', () => {
    const p = BluedartAdapter.createPayload(req, creds, now) as Payload;
    expect(p.Profile).toEqual({ LoginID: 'BLR00001', LicenceKey: 'lic-123', Api_type: 'S' });
    expect(p.Request.Shipper).toMatchObject({
      CustomerCode: '123456',
      OriginArea: 'BLR',
      CustomerPincode: '560100',
      CustomerGSTNumber: '29ABCDE1234F1Z5',
    });
    expect(p.Request.Consignee).toMatchObject({
      ConsigneeName: 'Asha Rao',
      ConsigneeAddress1: '12 MG Road, Mumbai',
      ConsigneePincode: '400053',
    });
    expect(p.Request.Services).toMatchObject({
      ProductCode: 'A',
      SubProductCode: 'P',
      IsReversePickup: false,
      CreditReferenceNo: 'SHP-100001',
      DeclaredValue: 1500.5,
      CollectableAmount: 0,
      ActualWeight: 1.2,
      PieceCount: 1,
      Dimensions: [{ Length: 20, Breadth: 15, Height: 10, Count: 1 }],
      PickupDate: `/Date(${now.getTime()})/`,
      SpecialInstruction: '',
    });
  });

  it('collects COD in rupees', () => {
    const p = BluedartAdapter.createPayload(
      { ...req, paymentMode: 'cod', codAmountPaise: 150050 },
      creds,
      now,
    ) as Payload;
    expect(p.Request.Services).toMatchObject({ SubProductCode: 'C', CollectableAmount: 1500.5 });
  });

  it('picks up from the customer and delivers to our location for reverse', () => {
    const p = BluedartAdapter.createPayload(
      { ...req, reverse: true, paymentMode: 'cod', codAmountPaise: 5000 },
      creds,
      now,
    ) as Payload;
    expect(p.Request.Services).toMatchObject({
      IsReversePickup: true,
      SubProductCode: 'P',
      CollectableAmount: 0,
    });
    expect(p.Request.Shipper).toMatchObject({
      CustomerName: 'Asha Rao',
      CustomerPincode: '400053',
    });
    expect(p.Request.Consignee).toMatchObject({
      ConsigneeName: 'WH Bengaluru',
      ConsigneePincode: '560100',
    });
    expect(p.Request.Returnadds).toMatchObject({ ReturnPincode: '560100' });
  });

  it('reports a cut address in the remarks', () => {
    const p = BluedartAdapter.createPayload(
      {
        ...req,
        receiver: {
          ...customer,
          line1:
            'House 15, 3rd Cross, 4th Main Road, Indiranagar 2nd Stage, Behind Metro Pillar 92',
          line2: 'Opposite Corner House Ice Creams',
        },
      },
      creds,
      now,
    ) as Payload;
    expect(String(p.Request.Consignee.ConsigneeAddress3).length).toBeLessThanOrEqual(30);
    expect(String(p.Request.Services.SpecialInstruction)).toMatch(
      /^Address shortened for Bluedart line limits\. Delivery address: .*Mumbai/,
    );
  });

  it('builds the pickup registration body', () => {
    const body = BluedartAdapter.pickupPayload(
      {
        pickupLocationName: 'WH-BLR-01',
        pickupDate: '2026-12-18',
        slot: '14:00-16:00',
        expectedCount: 4,
      },
      creds,
    ) as { request: Record<string, unknown> };
    expect(body.request).toMatchObject({
      AreaCode: 'BLR',
      CustomerCode: '123456',
      NumberofPieces: 4,
      ShipmentPickupTime: '1400',
      ShipmentPickupDate: `/Date(${new Date('2026-12-17T18:30:00Z').getTime()})/`,
    });
  });
});

describe('Bluedart adapter calls', () => {
  it('logs in for a JWT and reads the AWB from the waybill answer', async () => {
    const http = fakeFetch(tokenAnswer, { body: fixture('create-success.json') });
    const result = await new BluedartAdapter(ctx(http)).createShipment(account, req);
    expect(result).toMatchObject({ awb: '81234567890', routingCode: 'BOM/ANH' });
    const [loginUrl, loginInit] = http.mock.calls[0];
    expect(loginUrl).toBe(
      'https://apigateway-sandbox.bluedart.com/in/transportation/token/v1/login',
    );
    expect(loginInit.headers).toMatchObject({ ClientID: 'BLR00001', clientSecret: 'lic-123' });
    const [url, init] = http.mock.calls[1];
    expect(url).toBe(
      'https://apigateway-sandbox.bluedart.com/in/transportation/waybill/v1/GenerateWayBill',
    );
    expect(init.headers.JWTToken).toBe('jwt-abc');
    expect(JSON.parse(init.body).Request.Services.CreditReferenceNo).toBe('SHP-100001');
  });

  it('uses separate gateway client id / secret when given', async () => {
    const http = fakeFetch(tokenAnswer, { body: fixture('create-success.json') });
    const c = ctx(http);
    c.credentials.apiClientId = 'client-1';
    c.credentials.apiClientSecret = 'secret-1';
    await new BluedartAdapter(c).createShipment(account, req);
    expect(http.mock.calls[0][1].headers).toMatchObject({
      ClientID: 'client-1',
      clientSecret: 'secret-1',
    });
  });

  it('turns an HTTP 400 refusal into a plain error', async () => {
    const http = fakeFetch(tokenAnswer, { status: 400, body: fixture('create-refused.json') });
    const error = await new BluedartAdapter(ctx(http))
      .createShipment(account, req)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect((error as Error).message).toBe(
      'Bluedart refused the shipment: Consignee pincode is not serviceable',
    );
  });

  it('turns an IsError answer into a plain error', async () => {
    const http = fakeFetch(tokenAnswer, {
      body: JSON.stringify({
        GenerateWayBillResult: {
          IsError: true,
          Status: [{ StatusInformation: 'Invalid product code' }],
        },
      }),
    });
    await expect(new BluedartAdapter(ctx(http)).createShipment(account, req)).rejects.toThrow(
      'Bluedart refused the shipment: Invalid product code',
    );
  });

  it('cancels a waybill and registers a pickup with one token', async () => {
    const http = fakeFetch(
      tokenAnswer,
      { body: JSON.stringify({ CancelWaybillResult: { AWBNo: '1', IsError: false } }) },
      { body: JSON.stringify({ RegisterPickupResult: { IsError: false, TokenNumber: 9001 } }) },
    );
    const adapter = new BluedartAdapter(ctx(http));
    await adapter.cancelShipment(account, '81234567890');
    const pickup = await adapter.requestPickup(account, {
      pickupLocationName: 'WH-BLR-01',
      pickupDate: '2026-12-18',
      slot: null,
      expectedCount: 2,
    });
    expect(pickup).toEqual({ courierPickupId: '9001', status: 'scheduled' });
    expect(http).toHaveBeenCalledTimes(3);
    expect(http.mock.calls[1][0]).toMatch(/\/waybill\/v1\/CancelWaybill$/);
    expect(JSON.parse(http.mock.calls[1][1].body).Request).toEqual({ AWBNo: '81234567890' });
    expect(http.mock.calls[2][0]).toMatch(/\/pickup\/v1\/RegisterPickup$/);
  });

  it('reports a failed cancel in plain language', async () => {
    const http = fakeFetch(tokenAnswer, {
      body: JSON.stringify({
        CancelWaybillResult: {
          IsError: true,
          Status: [{ StatusInformation: 'Waybill already picked up' }],
        },
      }),
    });
    await expect(new BluedartAdapter(ctx(http)).cancelShipment(account, '1')).rejects.toThrow(
      'Bluedart could not cancel 1: Waybill already picked up',
    );
  });

  it('tracks through the XML tracking API', async () => {
    const http = fakeFetch(tokenAnswer, { body: fixture('track.xml') });
    const scans = await new BluedartAdapter(ctx(http)).track(account, ['81234567890']);
    expect(scans).toHaveLength(4);
    const url = String(http.mock.calls[1][0]);
    expect(url).toContain('/in/transportation/tracking/v1/shipment?handler=tnt');
    expect(url).toContain('numbers=81234567890');
    expect(url).toContain('format=xml');
  });
});

describe('Bluedart parsing', () => {
  it('reads IST scan dates in all Bluedart formats', () => {
    expect(bluedartTime('18-Dec-2026', '14:20')).toBe('2026-12-18T08:50:00.000Z');
    expect(bluedartTime('18-12-2026', '1420')).toBe('2026-12-18T08:50:00.000Z');
    expect(bluedartTime('2026-12-18', '0905')).toBe('2026-12-18T03:35:00.000Z');
    expect(bluedartTime('19 December 2026')).toBe('2026-12-18T18:30:00.000Z');
  });

  it('parses the tracking XML oldest first with prefixed codes and NDR reasons', () => {
    const scans = parseBluedartTracking(fixture('track.xml'));
    expect(scans.map((s) => s.code)).toEqual(['BD:PU-000', 'BD:UD-001', 'BD:UD-002', 'BD:UD-011']);
    expect(scans[0]).toMatchObject({
      awb: '81234567890',
      at: '2026-12-17T11:00:00.000Z',
      location: 'BENGALURU',
      ndrReason: null,
      expectedDeliveryDate: '2026-12-19',
    });
    expect(scans[3]).toMatchObject({
      text: 'Consignee not available',
      ndrReason: '011 Consignee not available',
      at: '2026-12-18T08:50:00.000Z',
    });
  });

  it('raises tracking errors in plain language', () => {
    expect(() =>
      parseBluedartTracking(
        '<ShipmentData><Error>Invalid login id or licence key</Error></ShipmentData>',
      ),
    ).toThrow('Bluedart tracking failed: Invalid login id or licence key');
    expect(parseBluedartTracking('<ShipmentData></ShipmentData>')).toEqual([]);
  });

  it('parses a delivered push with POD', () => {
    const [scan] = parseBluedartPush(JSON.parse(fixture('webhook-delivered.json')));
    expect(scan).toMatchObject({
      awb: '81234567890',
      code: 'BD:DL-000',
      at: '2026-12-19T06:15:00.000Z',
      location: 'ANDHERI',
      pod: { receiverName: 'ASHA', relation: 'SELF' },
      expectedDeliveryDate: '2026-12-19',
    });
  });

  it('parses an NDR push with one ScanDetail object', () => {
    const [scan] = parseBluedartPush(JSON.parse(fixture('webhook-ndr.json')));
    expect(scan).toMatchObject({
      code: 'BD:UD-013',
      text: 'Consignee refused to accept - Customer refused, says order cancelled',
      ndrReason: '013 Consignee refused to accept',
      at: '2026-12-18T08:50:00.000Z',
      pod: null,
    });
  });

  it('ignores bodies without a waybill', () => {
    expect(parseBluedartPush({ hello: 'world' })).toEqual([]);
    expect(parseBluedartPush(null)).toEqual([]);
  });
});
