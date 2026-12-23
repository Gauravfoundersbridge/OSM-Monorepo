import {
  computeGst,
  financialYear,
  formatInvoiceNo,
  gstinStateCode,
  isValidGstin,
  prorateByWeight,
  stateCodeFor,
} from './gst';

const line = (over = {}) => ({
  sku: 'TSHIRT',
  title: 'T-shirt',
  hsnCode: '6109',
  qty: 2,
  unitPricePaise: 49_900,
  discountPaise: 0,
  taxRate: 12,
  ...over,
});

describe('computeGst', () => {
  it('intra-state splits CGST + SGST', () => {
    const r = computeGst({
      sellerGstin: '27AAPFU0939F1ZV',
      shippingState: 'Maharashtra',
      lines: [line()],
    });
    expect(r.supplyType).toBe('intra');
    expect(r.taxablePaise).toBe(99_800);
    expect(r.cgstPaise + r.sgstPaise).toBe(11_976);
    expect(r.igstPaise).toBe(0);
    expect(r.cgstPaise - r.sgstPaise).toBeLessThanOrEqual(1);
  });

  it('inter-state uses IGST', () => {
    const r = computeGst({
      sellerGstin: '27AAPFU0939F1ZV',
      shippingState: 'Karnataka',
      lines: [line()],
    });
    expect(r).toMatchObject({
      supplyType: 'inter',
      igstPaise: 11_976,
      cgstPaise: 0,
      sgstPaise: 0,
      placeOfSupplyCode: '29',
    });
  });

  it('odd paisa goes to CGST', () => {
    const r = computeGst({
      sellerGstin: '27AAPFU0939F1ZV',
      shippingState: 'Maharashtra',
      lines: [line({ qty: 1, unitPricePaise: 1_003, taxRate: 18 })],
    });
    expect(r.lines[0]).toMatchObject({ cgstPaise: 91, sgstPaise: 90 });
  });

  it('rounds the invoice to the rupee with round-off', () => {
    const r = computeGst({
      sellerGstin: '27AAPFU0939F1ZV',
      shippingState: 'Karnataka',
      lines: [line()],
    });
    // 99,800 + 11,976 = 1,11,776 → 1,11,800
    expect(r.totalPaise).toBe(111_800);
    expect(r.roundOffPaise).toBe(24);
    expect(r.totalPaise % 100).toBe(0);
  });

  it('pro-rates the order discount by line value', () => {
    const r = computeGst({
      sellerGstin: '27AAPFU0939F1ZV',
      shippingState: 'Delhi',
      lines: [
        line({ qty: 1, unitPricePaise: 30_000 }),
        line({ sku: 'CAP', qty: 1, unitPricePaise: 10_000 }),
      ],
      orderDiscountPaise: 4_000,
    });
    expect(r.lines.map((l) => l.discountPaise)).toEqual([3_000, 1_000]);
    expect(r.discountPaise).toBe(4_000);
  });

  it('adds charges as an extra line at the given rate', () => {
    const r = computeGst({
      sellerGstin: '27AAPFU0939F1ZV',
      shippingState: 'Maharashtra',
      lines: [line()],
      chargesPaise: 5_000,
    });
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1]).toMatchObject({ sku: 'CHARGES', taxablePaise: 5_000, cgstPaise: 0 });
  });

  it('unknown state is treated as inter-state', () => {
    expect(
      computeGst({ sellerGstin: '27AAPFU0939F1ZV', shippingState: 'Atlantis', lines: [line()] })
        .supplyType,
    ).toBe('inter');
  });

  it('rejects a discount above the line value', () => {
    expect(() =>
      computeGst({
        sellerGstin: '27AAPFU0939F1ZV',
        shippingState: 'Delhi',
        lines: [line({ discountPaise: 1e7 })],
      }),
    ).toThrow(RangeError);
  });

  it('taxable + taxes = total before round-off', () => {
    const r = computeGst({
      sellerGstin: '07AAPFU0939F1ZV',
      shippingState: 'New Delhi',
      lines: [line(), line({ sku: 'X', qty: 3, unitPricePaise: 33_333, taxRate: 5 })],
      orderDiscountPaise: 777,
    });
    expect(r.supplyType).toBe('intra');
    expect(r.taxablePaise + r.cgstPaise + r.sgstPaise + r.igstPaise + r.roundOffPaise).toBe(
      r.totalPaise,
    );
  });
});

describe('helpers', () => {
  it('state codes', () => {
    expect(stateCodeFor('Tamil Nadu')).toBe('33');
    expect(stateCodeFor('orissa')).toBe('21');
    expect(stateCodeFor('Jammu & Kashmir')).toBe('01');
    expect(stateCodeFor(null)).toBeNull();
    expect(gstinStateCode('29ABCDE1234F1Z5')).toBe('29');
    expect(gstinStateCode('99ABCDE1234F1Z5')).toBeNull();
  });
  it('GSTIN format', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isValidGstin('27aapfu0939f1zv')).toBe(true);
    expect(isValidGstin('27AAPFU0939F1XV')).toBe(false);
    expect(isValidGstin('99AAPFU0939F1ZV')).toBe(false);
    expect(isValidGstin('')).toBe(false);
  });
  it('prorateByWeight keeps the sum', () => {
    expect(prorateByWeight(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(prorateByWeight(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
    expect(prorateByWeight(50, [0, 0])).toEqual([0, 0]);
  });
  it('financial year and number', () => {
    expect(financialYear(new Date('2026-12-23T00:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T00:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-04-01T00:00:00Z'))).toBe('2027-28');
    expect(formatInvoiceNo('MH', '2026-27', 42)).toBe('MH/26-27/00042');
  });
});
