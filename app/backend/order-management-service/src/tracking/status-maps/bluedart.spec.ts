import * as fs from 'fs';
import * as path from 'path';
import { SHIPMENT_STATUSES } from '@oms/oms-domain';
import { parseBluedartPush, parseBluedartTracking } from '../../shipping/adapters/bluedart.adapter';
import { BLUEDART_CODES, BLUEDART_PREFIX, mapBluedart } from './bluedart';
import { NDR_REASONS } from './ndr-reasons';

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, '../../../test/fixtures/couriers/bluedart', name), 'utf8');

describe('Bluedart status map', () => {
  it.each(Object.entries(BLUEDART_CODES))('%s maps to its status', (code, rule) => {
    const mapped = mapBluedart(`${BLUEDART_PREFIX}:${code}`, rule.text);
    expect(mapped.status).toBe(rule.status);
    if (mapped.status !== null) {
      expect(SHIPMENT_STATUSES).toContain(mapped.status);
      expect(mapped.clickpostCode).not.toBeNull();
    }
    if (mapped.status === 'ndr') {
      expect(mapped.ndrReason).toBe(rule.ndr);
      expect(NDR_REASONS).toContain(mapped.ndrReason);
      expect(mapped.attempt).toBe(true);
    } else expect(mapped.ndrReason).toBeNull();
  });

  it('covers the forward, NDR, RTO and exception statuses', () => {
    const statuses = new Set(Object.values(BLUEDART_CODES).map((r) => r.status));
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

  it('tells forward delivery from return delivery by scan type', () => {
    expect(mapBluedart('BD:DL-000', 'Shipment delivered').status).toBe('delivered');
    expect(mapBluedart('BD:RT-000', 'Shipment delivered').status).toBe('rto_delivered');
  });

  it('is case-insensitive on codes', () => {
    expect(mapBluedart('bd:ud-002', null).status).toBe('out_for_delivery');
  });

  it('falls back to text rules for unknown codes', () => {
    expect(mapBluedart('BD:UD-999', 'Consignee has shifted')).toMatchObject({
      status: 'ndr',
      ndrReason: 'address_issue',
    });
    expect(mapBluedart('BD:UD-998', 'Premises closed, sorry card left')).toMatchObject({
      status: 'ndr',
      ndrReason: 'office_closed',
    });
    expect(mapBluedart('BD:UD-997', 'Shipment returned to shipper').status).toBe('rto_delivered');
    expect(mapBluedart('BD:UD-996', 'Shipment inscanned at hub').status).toBe('in_transit');
    expect(mapBluedart('BD:UD-995', 'Undelivered - customer refused').ndrReason).toBe('refused');
  });

  it('falls back to the scan type when code and text are unknown', () => {
    expect(mapBluedart('BD:DL-555', 'xyz').status).toBe('delivered');
    expect(mapBluedart('BD:RT-555', 'xyz').status).toBe('rto_in_transit');
    expect(mapBluedart('BD:PU-555', 'xyz').status).toBe('picked_up');
    expect(mapBluedart('BD:UD-555', 'xyz').status).toBeNull();
  });

  it('maps every scan in the fixtures', () => {
    const scans = [
      ...parseBluedartTracking(fixture('track.xml')),
      ...parseBluedartPush(JSON.parse(fixture('webhook-delivered.json'))),
      ...parseBluedartPush(JSON.parse(fixture('webhook-ndr.json'))),
    ];
    expect(scans.map((s) => mapBluedart(s.code, s.text).status)).toEqual([
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'ndr',
      'delivered',
      'ndr',
    ]);
    expect(mapBluedart(scans[5].code, scans[5].text).ndrReason).toBe('refused');
  });
});
