import { NDR_REASONS } from './ndr-reasons';
import { XPRESSBEES_CODES, XPRESSBEES_PREFIX, mapXpressbees } from './xpressbees';

const groups: Record<string, string[]> = {
  forward: ['DRC', 'PP', 'OFP', 'PU', 'PKD', 'IT', 'RAD', 'STD', 'MSR', 'OFD', 'DL', 'DLVD'],
  ndr: Object.keys(XPRESSBEES_CODES).filter((k) => k === 'EX' || k === 'UD' || k.startsWith('EX:')),
  rto: ['RT', 'RT-IT', 'RT-OFD', 'RT-DL'],
  terminal: ['LT', 'DG', 'CN'],
};

describe('Xpressbees status map', () => {
  it('uses the XB prefix', () => {
    expect(XPRESSBEES_PREFIX).toBe('XB');
  });

  it.each(Object.entries(XPRESSBEES_CODES))(
    'XB:%s maps to its status, ClickPost code and NDR bucket',
    (code, rule) => {
      const mapped = mapXpressbees(`XB:${code}`, rule.text);
      expect(mapped.status).toBe(rule.status);
      expect(mapped.clickpostCode).toBe(rule.cp);
      if (rule.status === 'ndr') {
        expect(NDR_REASONS).toContain(mapped.ndrReason);
        if (rule.ndr) expect(mapped.ndrReason).toBe(rule.ndr);
        expect(mapped.attempt).toBe(true);
      } else expect(mapped.ndrReason).toBeNull();
    },
  );

  it('covers every documented code group', () => {
    for (const codes of Object.values(groups))
      for (const code of codes) expect(XPRESSBEES_CODES[code]).toBeDefined();
    expect(groups.ndr.length).toBeGreaterThanOrEqual(15);
    expect(groups.forward.map((c) => mapXpressbees(`XB:${c}`, null).status)).toEqual([
      'manifested',
      'manifested',
      'manifested',
      'picked_up',
      'picked_up',
      'in_transit',
      'in_transit',
      'in_transit',
      'in_transit',
      'out_for_delivery',
      'delivered',
      'delivered',
    ]);
    expect(groups.rto.map((c) => mapXpressbees(`XB:${c}`, null).status)).toEqual([
      'rto_initiated',
      'rto_in_transit',
      'rto_in_transit',
      'rto_delivered',
    ]);
    expect(groups.terminal.map((c) => mapXpressbees(`XB:${c}`, null).status)).toEqual([
      'lost',
      'damaged',
      'cancelled',
    ]);
  });

  it('maps NDR reason codes to buckets and unknown reasons through the text', () => {
    expect(mapXpressbees('XB:EX:CNA', null).ndrReason).toBe('customer_unavailable');
    expect(mapXpressbees('xb:ex:ref', null).ndrReason).toBe('refused');
    expect(mapXpressbees('XB:EX:NEW', 'Cash not ready with customer')).toMatchObject({
      status: 'ndr',
      clickpostCode: 9,
      ndrReason: 'cod_not_ready',
      attempt: true,
    });
    expect(mapXpressbees('XB:EX', 'Consignee not available').ndrReason).toBe(
      'customer_unavailable',
    );
  });

  it('falls back to text rules for unknown codes', () => {
    expect(mapXpressbees('XB:ZZ', 'Pending pickup').status).toBe('manifested');
    expect(mapXpressbees('XB:ZZ', 'Exception at delivery').status).toBe('ndr');
    expect(mapXpressbees('XB:ZZ', 'RTO delivered to seller').status).toBe('rto_delivered');
    expect(mapXpressbees('XB:ZZ', 'Out for delivery').status).toBe('out_for_delivery');
    expect(mapXpressbees('XB:ZZ', 'Remarks updated')).toMatchObject({
      status: null,
      clickpostCode: null,
    });
  });
});
