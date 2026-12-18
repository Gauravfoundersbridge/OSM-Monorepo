import { ECOM_CODES, ECOM_PREFIX, mapEcomExpress } from './ecom-express';
import { NDR_REASONS } from './ndr-reasons';

const groups: Record<string, string[]> = {
  forward: ['1260', '0011', '001', '002', '003', '004', '005', '1230', '006', '999'],
  ndr: Object.keys(ECOM_CODES).filter((k) => ECOM_CODES[k].status === 'ndr'),
  rto: ['127', '128', 'RT-002', 'RT-003', 'RT-004', 'RT-005', 'RT-006', 'RT-999', '777'],
  terminal: ['333', '131', '132', '1310'],
};

describe('Ecom Express status map', () => {
  it('uses the ECOM prefix', () => {
    expect(ECOM_PREFIX).toBe('ECOM');
  });

  it.each(Object.entries(ECOM_CODES))(
    'ECOM:%s maps to its status, ClickPost code and NDR bucket',
    (code, rule) => {
      const mapped = mapEcomExpress(`ECOM:${code}`, rule.text);
      expect(mapped.status).toBe(rule.status);
      expect(mapped.clickpostCode).toBe(rule.cp);
      if (rule.status === 'ndr') {
        expect(NDR_REASONS).toContain(mapped.ndrReason);
        expect(mapped.ndrReason).toBe(rule.ndr);
        expect(mapped.attempt).toBe(true);
      } else expect(mapped.ndrReason).toBeNull();
    },
  );

  it('covers every documented code group', () => {
    for (const codes of Object.values(groups))
      for (const code of codes) expect(ECOM_CODES[code]).toBeDefined();
    expect(groups.ndr.length).toBeGreaterThanOrEqual(15);
    expect(groups.forward.map((c) => mapEcomExpress(`ECOM:${c}`, null).status)).toEqual([
      'manifested',
      'manifested',
      'picked_up',
      'in_transit',
      'in_transit',
      'in_transit',
      'in_transit',
      'in_transit',
      'out_for_delivery',
      'delivered',
    ]);
    expect(groups.rto.map((c) => mapEcomExpress(`ECOM:${c}`, null).status)).toEqual([
      'rto_initiated',
      'rto_initiated',
      'rto_in_transit',
      'rto_in_transit',
      'rto_in_transit',
      'rto_in_transit',
      'rto_in_transit',
      'rto_delivered',
      'rto_delivered',
    ]);
    expect(groups.terminal.map((c) => mapEcomExpress(`ECOM:${c}`, null).status)).toEqual([
      'lost',
      'damaged',
      'damaged',
      'cancelled',
    ]);
  });

  it('pads codes that lost their leading zeros', () => {
    expect(mapEcomExpress('ECOM:6', null).status).toBe('out_for_delivery');
    expect(mapEcomExpress('ECOM:3', null).status).toBe('in_transit');
  });

  it('keeps delivered and RTO delivered apart', () => {
    expect(mapEcomExpress('ECOM:999', 'Delivered')).toMatchObject({
      status: 'delivered',
      attempt: true,
    });
    expect(mapEcomExpress('ECOM:RT-999', 'Delivered to shipper')).toMatchObject({
      status: 'rto_delivered',
      clickpostCode: 14,
      attempt: false,
    });
  });

  it('falls back to text rules for unknown codes', () => {
    expect(mapEcomExpress('ECOM:4040', 'Undelivered - consignee refused')).toMatchObject({
      status: 'ndr',
      ndrReason: 'refused',
    });
    expect(mapEcomExpress('ECOM:4041', 'Shipment RTS to client').status).toBe('rto_delivered');
    expect(mapEcomExpress('ECOM:4042', 'Soft data uploaded').status).toBe('manifested');
    expect(mapEcomExpress('ECOM:4043', 'Shipment in transit').status).toBe('in_transit');
    expect(mapEcomExpress('ECOM:4044', 'Remarks added').status).toBeNull();
  });
});
