import { CLICKPOST_STATUS_CODES, SHIPMENT_STATUSES } from '@oms/oms-domain';
import { NDR_REASONS, mapScan, registerStatusMap } from '.';
import { SHIPROCKET_CODES, SHIPROCKET_PREFIX, mapShiprocket } from './shiprocket';

describe('Shiprocket status map', () => {
  it.each(Object.entries(SHIPROCKET_CODES))(
    'SR:%s maps to its status and ClickPost code',
    (id, rule) => {
      const mapped = mapShiprocket(`SR:${id}`, rule.text);
      if (mapped.status !== null) expect(SHIPMENT_STATUSES).toContain(mapped.status);
      expect(mapped.status).toBe(rule.status);
      expect(mapped.clickpostCode).toBe(rule.cp ?? null);
      if (mapped.status === 'ndr') {
        expect(NDR_REASONS).toContain(mapped.ndrReason);
        expect(mapped.attempt).toBe(true);
      } else expect(mapped.ndrReason).toBeNull();
    },
  );

  it('uses ClickPost codes that agree with our status where a status is set', () => {
    for (const [id, rule] of Object.entries(SHIPROCKET_CODES)) {
      if (!rule.status || rule.cp === undefined || rule.cp === null) continue;
      // 2 (pickup pending, our label_generated as in the Delhivery map), 15 (RTO-Failed) and
      // 28 (AWB registered) are finer ClickPost codes than our status list carries.
      if ([2, 15, 28].includes(rule.cp)) continue;
      expect([id, CLICKPOST_STATUS_CODES[rule.status]]).toEqual([
        id,
        expect.arrayContaining([rule.cp]),
      ]);
    }
  });

  it('covers the key lifecycle ids', () => {
    expect(mapShiprocket('SR:6', null).status).toBe('in_transit');
    expect(mapShiprocket('SR:7', null).status).toBe('delivered');
    expect(mapShiprocket('SR:7', null).attempt).toBe(true);
    expect(mapShiprocket('SR:8', null).status).toBe('cancelled');
    expect(mapShiprocket('SR:9', null).status).toBe('rto_initiated');
    expect(mapShiprocket('SR:10', null).status).toBe('rto_delivered');
    expect(mapShiprocket('SR:17', null).status).toBe('out_for_delivery');
    expect(mapShiprocket('SR:18', null).status).toBe('in_transit');
    expect(mapShiprocket('SR:19', null).status).toBeNull();
    expect(mapShiprocket('SR:42', null).status).toBe('picked_up');
  });

  it('reads the NDR reason from the scan text', () => {
    expect(mapShiprocket('SR:21', 'UNDELIVERED - Consignee refused to accept')).toMatchObject({
      status: 'ndr',
      ndrReason: 'refused',
      attempt: true,
    });
    expect(mapShiprocket('SR:21', 'UNDELIVERED - Customer not available').ndrReason).toBe(
      'customer_unavailable',
    );
  });

  it('falls back to text for NA and unknown ids', () => {
    expect(mapShiprocket('SR:NA', 'Shipped').status).toBe('in_transit');
    expect(mapShiprocket('SR:NA', 'Data received').status).toBeNull();
    expect(mapShiprocket('SR:999', 'Out for delivery').status).toBe('out_for_delivery');
    expect(mapShiprocket('SR:NA', 'Undelivered').status).toBe('ndr');
  });

  it('is picked by prefix in mapScan once registered', () => {
    registerStatusMap(SHIPROCKET_PREFIX, mapShiprocket);
    expect(mapScan('xpressbees', 'SR:7', 'DELIVERED').status).toBe('delivered');
    expect(mapScan('shiprocket', 'SR:41', 'RTO OFD').status).toBe('rto_in_transit');
  });
});
