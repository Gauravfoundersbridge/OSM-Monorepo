import { SHIPMENT_STATUSES } from '@oms/oms-domain';
import {
  DELHIVERY_CODES,
  NDR_REASONS,
  delhiveryKey,
  delhiveryTime,
  mapDelhivery,
  mapGeneric,
  mapScan,
  ndrReasonFromText,
  parseDelhiveryWebhook,
} from '.';

describe('Delhivery status map', () => {
  it.each(Object.entries(DELHIVERY_CODES))(
    '%s maps to a known status and ClickPost code',
    (code, rule) => {
      const mapped = mapDelhivery(code, rule.text);
      if (mapped.status !== null) expect(SHIPMENT_STATUSES).toContain(mapped.status);
      expect(mapped.status).toBe(rule.status);
      if (rule.cp !== null) expect(mapped.clickpostCode).toBe(rule.cp);
      if (mapped.status === 'ndr') {
        expect(NDR_REASONS).toContain(mapped.ndrReason);
        expect(mapped.attempt).toBe(true);
      } else expect(mapped.ndrReason).toBeNull();
    },
  );

  it('normalises code spellings', () => {
    expect(delhiveryKey('ud/x-ppom')).toBe('UD:X-PPOM');
    expect(delhiveryKey('UD X-PPOM')).toBe('UD:X-PPOM');
    expect(delhiveryKey('EOD-38')).toBe('DL:EOD-38');
  });

  it('falls back to StatusType and text for unknown codes', () => {
    expect(mapDelhivery('UD:X-NEW', 'Dispatched – Out for delivery').status).toBe(
      'out_for_delivery',
    );
    expect(mapDelhivery('DL:XYZ', 'RTO delivered').status).toBe('rto_delivered');
    expect(mapDelhivery('DL:XYZ', 'Delivered').status).toBe('delivered');
    expect(mapDelhivery('RT:XYZ', 'In transit').status).toBe('rto_in_transit');
    expect(mapDelhivery('UD:XYZ', 'Undelivered – consignee refused').ndrReason).toBe('refused');
    expect(mapDelhivery('UD:XYZ', 'Some info').status).toBeNull();
  });

  it('reads adapter codes that carry the status word instead of an NSL code', () => {
    expect(mapDelhivery('DL:Delivered', 'Delivered').status).toBe('delivered');
    expect(mapDelhivery('DL:RTO', 'RTO').status).toBe('rto_delivered');
    expect(mapDelhivery('UD:In Transit', 'Shipment in transit').status).toBe('in_transit');
    expect(mapDelhivery('UD:Dispatched', 'Out for delivery').status).toBe('out_for_delivery');
    expect(mapDelhivery('UD:Pending', 'Consignee unavailable')).toMatchObject({
      status: 'ndr',
      ndrReason: 'customer_unavailable',
    });
    expect(mapDelhivery('UD:Manifested', 'Manifest uploaded').status).toBe('label_generated');
    expect(mapDelhivery('PP:Not Picked', 'Not picked').status).toBe('label_generated');
    expect(mapDelhivery('UD:EOD-74', 'Consignee unavailable').ndrReason).toBe(
      'customer_unavailable',
    );
  });

  it('parses the push webhook with IST timestamps and POD', () => {
    const scans = parseDelhiveryWebhook({
      Shipment: {
        AWB: '1490810000123',
        NSLCode: 'EOD-38',
        Status: {
          Status: 'Delivered',
          StatusType: 'DL',
          StatusDateTime: '2026-12-10T14:05:22.000',
          StatusLocation: 'Mumbai_Andheri_DC',
          Instructions: 'Delivered to consignee',
          RecievedBy: 'Asha',
        },
        ExpectedDeliveryDate: '2026-12-11T23:59:59',
      },
    });
    expect(scans).toHaveLength(1);
    expect(scans[0]).toMatchObject({
      awb: '1490810000123',
      code: 'DL:EOD-38',
      location: 'Mumbai_Andheri_DC',
      at: '2026-12-10T08:35:22.000Z',
      expectedDeliveryDate: '2026-12-11',
      pod: { receiverName: 'Asha' },
    });
    expect(parseDelhiveryWebhook({ nope: true })).toEqual([]);
  });

  it('keeps explicit zones in timestamps', () => {
    expect(delhiveryTime('2026-12-10T08:00:00Z')).toBe('2026-12-10T08:00:00.000Z');
  });
});

describe('generic (sandbox) map', () => {
  it('maps SBX statuses, NDR reasons and ClickPost codes', () => {
    expect(mapGeneric('SBX:IN_TRANSIT', null).status).toBe('in_transit');
    expect(mapGeneric('SBX:NDR:refused', null)).toMatchObject({
      status: 'ndr',
      ndrReason: 'refused',
      attempt: true,
    });
    expect(mapGeneric('CP:6', null).status).toBe('out_for_delivery');
    expect(mapGeneric('SBX:INFO', 'note').status).toBeNull();
    expect(mapScan('bluedart', 'SBX:DELIVERED', null).status).toBe('delivered');
    expect(mapScan('delhivery', 'SBX:DELIVERED', null).status).toBe('delivered');
    expect(mapScan('delhivery', 'UD:X-DDD3FD', null).status).toBe('out_for_delivery');
  });

  it('buckets free-text NDR reasons', () => {
    expect(ndrReasonFromText('Cash not ready with customer')).toBe('cod_not_ready');
    expect(ndrReasonFromText('Address incomplete')).toBe('address_issue');
    expect(ndrReasonFromText('Door locked, consignee not available')).toBe('customer_unavailable');
    expect(ndrReasonFromText('')).toBe('other');
  });
});
