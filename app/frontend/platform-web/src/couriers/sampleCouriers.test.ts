import {
  resetSampleCouriers,
  sampleRates,
  sampleServiceability,
  sampleZone,
} from './sampleCouriers';

describe('sample courier engine (fallback only; the real one is @oms/oms-domain)', () => {
  beforeEach(resetSampleCouriers);

  it('resolves standard zones', () => {
    expect(sampleZone('421302', '421305')).toBe('A');
    expect(sampleZone('421302', '411001')).toBe('B');
    expect(sampleZone('400001', '110001')).toBe('C');
    expect(sampleZone('421302', '110001')).toBe('D');
    expect(sampleZone('421302', '781001')).toBe('E');
  });

  it('prices Delhivery surface 1 kg prepaid Bhiwandi → Delhi by hand', () => {
    const { quotes } = sampleRates({
      shipFromLocationId: 'sample-loc-1',
      toPincode: '110001',
      weightG: 1000,
      paymentMode: 'prepaid',
      mode: 'surface',
    });
    const q = quotes.find((x) => x.courierAccountId === 'sample-ca-1')!;
    // Zone D: ₹51 first 500 g + ₹46 next 500 g = ₹97; fuel 12% = ₹11.64; GST 18% of ₹108.64.
    expect(q).toMatchObject({
      zone: 'D',
      freightPaise: 9700,
      fuelPaise: 1164,
      gstPaise: 1956,
      totalPaise: 12820,
    });
  });

  it('honours the sample block override', () => {
    const lookup = sampleServiceability('400001', false);
    const xb = lookup.couriers.find((c) => c.courierAccountId === 'sample-ca-3')!;
    expect(xb.serviceable).toBe(false);
    expect(xb.reason).toMatch(/^Blocked:/);
  });
});
