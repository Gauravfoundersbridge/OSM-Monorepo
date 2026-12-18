import * as fs from 'fs';
import * as path from 'path';
import { SHIPMENT_STATUSES } from '@oms/oms-domain';
import { parseDtdcTracking } from '../../shipping/adapters/dtdc.adapter';
import { DTDC_CODES, DTDC_PREFIX, dtdcNdrReason, mapDtdc } from './dtdc';
import { NDR_REASONS } from './ndr-reasons';

const json = (name: string) =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, '../../../test/fixtures/couriers/dtdc', name), 'utf8'),
  ) as Record<string, unknown>;

describe('DTDC status map', () => {
  it.each(Object.entries(DTDC_CODES))('%s maps to its status', (code, rule) => {
    const mapped = mapDtdc(`${DTDC_PREFIX}:${code}`, rule.text);
    expect(mapped.status).toBe(rule.status);
    if (mapped.status !== null) {
      expect(SHIPMENT_STATUSES).toContain(mapped.status);
      expect(mapped.clickpostCode).not.toBeNull();
    }
    if (mapped.status === 'ndr') {
      expect(NDR_REASONS).toContain(mapped.ndrReason);
      expect(mapped.attempt).toBe(true);
    } else expect(mapped.ndrReason).toBeNull();
  });

  it('covers the forward, NDR, RTO and exception statuses', () => {
    const statuses = new Set(Object.values(DTDC_CODES).map((r) => r.status));
    for (const s of [
      'label_generated',
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'delivered',
      'ndr',
      'rto_initiated',
      'rto_in_transit',
      'rto_delivered',
      'lost',
      'damaged',
      'cancelled',
    ])
      expect(statuses).toContain(s);
  });

  it.each([
    ['Not Delivered - CONSIGNEE NOT AVAILABLE', 'customer_unavailable'],
    ['Not Delivered - CNEE NOT AVAILABLE', 'customer_unavailable'],
    ['Not Delivered - DOOR LOCKED', 'customer_unavailable'],
    ['Not Delivered - CNEE SHIFTED', 'address_issue'],
    ['Not Delivered - NO SUCH CONSIGNEE', 'address_issue'],
    ['Not Delivered - REFUSED TO ACCEPT', 'refused'],
    ['Not Delivered - OFFICE CLOSED', 'office_closed'],
    ['Not Delivered - COD AMOUNT NOT READY', 'cod_not_ready'],
    ['Not Delivered - PHONE NOT REACHABLE', 'customer_not_contactable'],
    ['Not Delivered - DELIVER ANOTHER DAY', 'future_delivery'],
    ['Not Delivered - ODA LOCATION', 'out_of_delivery_area'],
    ['Not Delivered - OTP NOT SHARED', 'otp_not_provided'],
    ['Not Delivered', 'other'],
  ])('maps NONDLV "%s" to %s', (text, bucket) => {
    expect(mapDtdc('DTDC:NONDLV', text)).toMatchObject({ status: 'ndr', ndrReason: bucket });
  });

  it('leaves unmatched remarks to the shared reason rules', () => {
    expect(dtdcNdrReason('OTP not provided')).toBeNull();
    expect(dtdcNdrReason(null)).toBeNull();
  });

  it('falls back to text rules for unknown codes', () => {
    expect(mapDtdc('DTDC:NEWCODE', 'Non-delivery - consignee refused').status).toBe('ndr');
    expect(mapDtdc('DTDC:NEWCODE', 'RTO Delivered').status).toBe('rto_delivered');
    expect(mapDtdc('DTDC:NEWCODE', 'Held up at hub').status).toBe('in_transit');
    expect(mapDtdc('DTDC:NEWCODE', 'Something else').status).toBeNull();
  });

  it('maps every scan in the fixtures', () => {
    const scans = [
      ...parseDtdcTracking(json('track.json')),
      ...parseDtdcTracking(json('track-delivered.json')),
    ];
    expect(scans.map((s) => mapDtdc(s.code, s.text).status)).toEqual([
      'label_generated',
      'in_transit',
      'out_for_delivery',
      'ndr',
      'delivered',
    ]);
    expect(mapDtdc(scans[3].code, scans[3].text).ndrReason).toBe('customer_unavailable');
  });
});
