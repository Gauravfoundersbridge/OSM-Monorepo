import { gs1Date, gtinForms, isValidGtin, parseGs1, readBarcode } from './barcode';

describe('barcode reading (P6-BE-05)', () => {
  it('checks GTIN check digits', () => {
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('4006381333931')).toBe(true); // EAN-13
    expect(isValidGtin('036000291452')).toBe(true); // UPC-A
    expect(isValidGtin('96385074')).toBe(true); // EAN-8
  });

  it('reads GS1 dates, with day 00 as month end', () => {
    expect(gs1Date('270630')).toBe('2027-06-30');
    expect(gs1Date('280200')).toBe('2028-02-29');
    expect(gs1Date('271332')).toBeUndefined();
  });

  it('reads human-readable GS1 element strings', () => {
    expect(parseGs1('(01)04006381333931(17)270630(10)B2401(21)SN-9')).toEqual({
      gtin: '04006381333931',
      expiry: '2027-06-30',
      batch: 'B2401',
      serial: 'SN-9',
    });
  });

  it('reads raw GS1 with group separators and a symbology prefix', () => {
    const scan = readBarcode(
      ']C10104006381333931172706301 0B2401'.replace(' ', '') + '\u001d21SN-9\r\n',
    );
    expect(scan.symbology).toBe('gs1');
    expect(scan.gs1).toEqual({
      gtin: '04006381333931',
      expiry: '2027-06-30',
      batch: 'B2401',
      serial: 'SN-9',
    });
    expect(scan.candidates.slice(0, 3)).toEqual([
      '04006381333931',
      '4006381333931',
      '006381333931',
    ]);
  });

  it('offers every GTIN length so an EAN-13 matches a GTIN-14 registration', () => {
    expect(gtinForms('4006381333931')).toContain('04006381333931');
    expect(readBarcode('4006381333931').symbology).toBe('ean13');
    expect(readBarcode('036000291452').candidates).toContain('0036000291452');
  });

  it('treats anything else as text (bins, labels, Code 128, QR)', () => {
    expect(readBarcode(' a-01-01-01 ')).toEqual({
      raw: 'a-01-01-01',
      symbology: 'text',
      candidates: ['a-01-01-01', 'A-01-01-01'],
    });
    expect(readBarcode('4006381333932').symbology).toBe('text'); // bad check digit
  });
});
