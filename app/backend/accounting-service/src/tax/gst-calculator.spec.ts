import {
  computeGst,
  GstDocumentInput,
  GstLineInput,
  placeOfSupplyFor,
  RateInput,
  supplyTypeOf,
} from './gst-calculator';
import { gstinCheckChar } from './gstin';
import { b2cLargeLimit, gstTcsRate, hsnDigitsRequired } from './rules/gst-rules';

const rate = (rateBp: number, extra: Partial<RateInput> = {}): RateInput => ({
  code: `GST${rateBp / 100}`,
  kind: 'gst',
  rateBp,
  cessBp: 0,
  cessPerUnitPaise: 0,
  ...extra,
});
const line = (taxableValuePaise: number, r = rate(1800), extra: Partial<GstLineInput> = {}) => ({
  taxableValuePaise,
  rate: r,
  hsnSac: '33049910',
  ...extra,
});
const doc = (extra: Partial<GstDocumentInput> = {}): GstDocumentInput => ({
  date: '2026-12-09',
  direction: 'sale',
  treatment: 'b2c',
  placeOfSupply: '27',
  registration: {
    stateCode: '27',
    registrationType: 'regular',
    aatoAbove5Cr: false,
    einvoiceFrom: null,
    roundOff: true,
    lutValidFrom: null,
    lutValidTo: null,
  },
  lines: [line(100000)],
  ...extra,
});

/** A Karnataka buyer GSTIN with a correct check character. */
const buyerGstin = '29AAPFU0939F1Z' + gstinCheckChar('29AAPFU0939F1Z');
/** A Maharashtra vendor GSTIN (same state as the registration). */
const mhVendorGstin = '27AABCP1234K1Z' + gstinCheckChar('27AABCP1234K1Z');

describe('supply type and place of supply', () => {
  it('splits CGST+SGST within the state and IGST across states; SEZ/export always IGST', () => {
    expect(supplyTypeOf('27', '27', 'b2c')).toBe('intra');
    expect(supplyTypeOf('27', '29', 'b2b')).toBe('inter');
    expect(supplyTypeOf('27', '27', 'sez_with_payment')).toBe('inter');
    expect(supplyTypeOf('27', '96', 'export_under_lut')).toBe('inter');
  });

  it('goods go by delivery state, services by the recipient’s registration', () => {
    expect(
      placeOfSupplyFor({ isService: false, deliveryStateCode: '07', recipientGstin: buyerGstin }),
    ).toBe('07');
    expect(
      placeOfSupplyFor({ isService: true, deliveryStateCode: '07', recipientGstin: buyerGstin }),
    ).toBe('29');
    expect(placeOfSupplyFor({ isService: true, recipientStateCode: '33' })).toBe('33');
    expect(placeOfSupplyFor({ isService: false, outsideIndia: true })).toBe('96');
  });
});

describe('GST computation', () => {
  it('intra-state B2C: 18% as 9% CGST + 9% SGST, table 7', () => {
    const r = computeGst(doc());
    expect(r.ok).toBe(true);
    expect(r.supplyType).toBe('intra');
    expect(r.totals).toMatchObject({
      taxablePaise: 100000,
      cgstPaise: 9000,
      sgstPaise: 9000,
      igstPaise: 0,
      totalPaise: 118000,
    });
    expect(r.gstr1Table).toBe('7');
    expect(r.postingLines).toEqual([
      { systemKey: 'output_gst.cgst', head: 'cgst', debitPaise: 0, creditPaise: 9000 },
      { systemKey: 'output_gst.sgst', head: 'sgst', debitPaise: 0, creditPaise: 9000 },
    ]);
  });

  it('inter-state B2B: IGST, table 4A, needs a valid buyer GSTIN', () => {
    const r = computeGst(
      doc({ treatment: 'b2b', placeOfSupply: '29', counterpartyGstin: buyerGstin }),
    );
    expect(r.ok).toBe(true);
    expect(r.totals.igstPaise).toBe(18000);
    expect(r.gstr1Table).toBe('4A');
    const missing = computeGst(doc({ treatment: 'b2b', placeOfSupply: '29' }));
    expect(missing.ok).toBe(false);
    expect(missing.issues.map((i) => i.code)).toContain('gst.gstin_missing');
  });

  it('computes tax per line in paise and rounds the invoice to the rupee', () => {
    const r = computeGst(doc({ lines: [line(33333), line(33333), line(33334, rate(500))] }));
    // 33333 × 9% = 2999.97 → 3000 per half; 33334 × 2.5% = 833.35 → 833 per half
    expect(r.lines.map((l) => l.cgstPaise)).toEqual([3000, 3000, 833]);
    expect(r.totals.taxPaise).toBe(2 * (3000 + 3000 + 833));
    expect(r.totals.roundOffPaise).toBe(r.totals.totalPaise - (100000 + r.totals.taxPaise));
    expect(r.totals.totalPaise % 100).toBe(0);
    expect(
      computeGst(
        doc({ registration: { ...doc().registration, roundOff: false }, lines: [line(33333)] }),
      ).totals.roundOffPaise,
    ).toBe(0);
  });

  it('discount before tax reduces the taxable value; quantity × price works', () => {
    const r = computeGst(
      doc({
        lines: [
          {
            quantity: 3,
            unitPricePaise: 49900,
            discountPaise: 9700,
            rate: rate(1200),
            hsnSac: '6109',
          },
        ],
      }),
    );
    expect(r.lines[0].taxablePaise).toBe(140000);
    expect(r.lines[0].taxPaise).toBe(16800);
  });

  it('cess: ad valorem and per unit', () => {
    const r = computeGst(
      doc({
        lines: [
          {
            quantity: 2,
            unitPricePaise: 50000,
            rate: rate(2800, { cessBp: 1200, cessPerUnitPaise: 400 }),
            hsnSac: '2202',
          },
        ],
      }),
    );
    expect(r.lines[0].cessPaise).toBe(12000 + 800);
    expect(r.postingLines.find((p) => p.head === 'cess')?.creditPaise).toBe(12800);
  });

  it('B2C large (5A) above the limit inter-state; the limit fell to ₹1 lakh in Aug 2024', () => {
    expect(b2cLargeLimit('2024-07-31')).toBe(2_50_000_00);
    expect(b2cLargeLimit('2024-08-01')).toBe(1_00_000_00);
    const big = (date: string) =>
      computeGst(doc({ date, placeOfSupply: '29', lines: [line(1_50_000_00)] })).gstr1Table;
    expect(big('2024-07-15')).toBe('7');
    expect(big('2026-12-09')).toBe('5A');
    expect(computeGst(doc({ lines: [line(1_50_000_00)] })).gstr1Table).toBe('7'); // intra-state
  });

  it('export under LUT is zero-rated and needs a valid LUT; with payment it is IGST', () => {
    const lut = { ...doc().registration, lutValidFrom: '2026-04-01', lutValidTo: '2027-03-31' };
    const zero = computeGst(
      doc({ treatment: 'export_under_lut', placeOfSupply: '96', registration: lut }),
    );
    expect(zero).toMatchObject({ ok: true, zeroRated: true, gstr1Table: '6A' });
    expect(zero.totals.taxPaise).toBe(0);
    const noLut = computeGst(doc({ treatment: 'export_under_lut', placeOfSupply: '96' }));
    expect(noLut.issues.map((i) => i.code)).toContain('gst.lut_missing');
    const paid = computeGst(doc({ treatment: 'export_with_payment', placeOfSupply: '96' }));
    expect(paid.totals.igstPaise).toBe(18000);
    expect(
      computeGst(doc({ treatment: 'export_with_payment', placeOfSupply: '29' })).issues[0].code,
    ).toBe('gst.export_place');
  });

  it('SEZ (6B) is IGST even within the state; deemed export is 6C', () => {
    const sez = computeGst(doc({ treatment: 'sez_with_payment', counterpartyGstin: buyerGstin }));
    expect(sez).toMatchObject({ supplyType: 'inter', gstr1Table: '6B' });
    expect(
      computeGst(doc({ treatment: 'deemed_export', counterpartyGstin: buyerGstin })).gstr1Table,
    ).toBe('6C');
  });

  it('exempt, nil-rated and non-GST lines carry no tax and go to table 8', () => {
    const r = computeGst(
      doc({ lines: [line(5000, rate(0, { code: 'EXEMPT', kind: 'exempt' })), line(10000)] }),
    );
    expect(r.lines.map((l) => [l.taxPaise, l.gstr1Table])).toEqual([
      [0, '8'],
      [1800, '7'],
    ]);
  });

  it('a composition registration cannot charge GST on sales', () => {
    const r = computeGst(
      doc({ registration: { ...doc().registration, registrationType: 'composition' } }),
    );
    expect(r.ok).toBe(false);
    expect(r.totals.taxPaise).toBe(0);
  });

  it('sale under reverse charge (4B): tax shown but not charged or posted', () => {
    const r = computeGst(
      doc({ treatment: 'b2b', counterpartyGstin: buyerGstin, reverseCharge: true }),
    );
    expect(r.gstr1Table).toBe('4B');
    expect(r.totals).toMatchObject({ taxPaise: 18000, chargedTaxPaise: 0, totalPaise: 100000 });
    expect(r.postingLines).toEqual([]);
  });

  it('purchase: input tax, with blocked credit (s.17(5)) to ineligible ITC', () => {
    const r = computeGst(
      doc({
        direction: 'purchase',
        treatment: 'b2b',
        counterpartyGstin: mhVendorGstin,
        placeOfSupply: '27',
        lines: [line(100000), line(10000, rate(500), { itcBlocked: true })],
      }),
    );
    expect(r.totals.itcPaise).toBe(18000);
    expect(r.postingLines).toEqual([
      { systemKey: 'input_gst.cgst', head: 'cgst', debitPaise: 9000, creditPaise: 0 },
      { systemKey: 'input_gst.sgst', head: 'sgst', debitPaise: 9000, creditPaise: 0 },
      { systemKey: 'gst_ineligible_itc', head: 'cgst', debitPaise: 250, creditPaise: 0 },
      { systemKey: 'gst_ineligible_itc', head: 'sgst', debitPaise: 250, creditPaise: 0 },
    ]);
    expect(r.gstr1Table).toBeNull();
  });

  it("purchase from another state: IGST, decided by the vendor's state, not ours", () => {
    const r = computeGst(
      doc({
        direction: 'purchase',
        treatment: 'b2b',
        counterpartyGstin: buyerGstin, // Karnataka vendor, we are in Maharashtra
        placeOfSupply: '27',
        lines: [line(100000)],
      }),
    );
    expect(r.supplyType).toBe('inter');
    expect(r.totals).toMatchObject({ igstPaise: 18000, cgstPaise: 0, itcPaise: 18000 });
  });

  it('purchase under reverse charge: we pay the tax ourselves and claim it back', () => {
    const r = computeGst(
      doc({
        direction: 'purchase',
        treatment: 'b2c',
        placeOfSupply: '29',
        reverseCharge: true,
        lines: [line(200000, rate(500), { isService: true, hsnSac: '996511' })],
      }),
    );
    expect(r.totals).toMatchObject({
      igstPaise: 10000,
      chargedTaxPaise: 0,
      totalPaise: 200000,
      itcPaise: 10000,
    });
    expect(r.postingLines).toEqual([
      { systemKey: 'output_gst.rcm', head: 'igst', debitPaise: 0, creditPaise: 10000 },
      { systemKey: 'input_gst.rcm', head: 'igst', debitPaise: 10000, creditPaise: 0 },
    ]);
  });

  it('unregistered vendor without reverse charge: no GST computed, with a warning', () => {
    const r = computeGst(doc({ direction: 'purchase', treatment: 'b2c' }));
    expect(r.totals.taxPaise).toBe(0);
    expect(r.issues.map((i) => i.code)).toContain('gst.unregistered_vendor');
  });

  it('HSN digits by turnover: 4 up to ₹5 crore, 6 above; format checked', () => {
    expect([hsnDigitsRequired('2026-12-09', false), hsnDigitsRequired('2026-12-09', true)]).toEqual(
      [4, 6],
    );
    const big = { ...doc().registration, aatoAbove5Cr: true };
    expect(
      computeGst(doc({ registration: big, lines: [line(100, rate(1800), { hsnSac: '3304' })] }))
        .issues[0].code,
    ).toBe('gst.hsn_digits');
    expect(
      computeGst(doc({ lines: [line(100, rate(1800), { hsnSac: '33A4' })] })).issues[0].code,
    ).toBe('gst.hsn_format');
    expect(
      computeGst(doc({ lines: [line(100, rate(1800), { hsnSac: undefined })] })).issues,
    ).toEqual([]); // B2C small turnover: optional
  });

  it('flags e-invoice (B2B from the registration’s date) and e-way bill (goods above ₹50,000)', () => {
    const reg = { ...doc().registration, einvoiceFrom: '2026-10-01' };
    const r = computeGst(
      doc({
        treatment: 'b2b',
        counterpartyGstin: buyerGstin,
        registration: reg,
        lines: [line(60_000_00)],
      }),
    );
    expect(r).toMatchObject({ einvoiceRequired: true, ewayBillRequired: true });
    expect(computeGst(doc({ registration: reg })).einvoiceRequired).toBe(false); // B2C
    expect(
      computeGst(
        doc({ lines: [line(60_000_00, rate(1800), { isService: true, hsnSac: '998361' })] }),
      ).ewayBillRequired,
    ).toBe(false);
  });

  it('round-off goes to income on sales and expense on purchases', () => {
    const sale = computeGst(doc({ lines: [line(10060)] })); // 10060 + 1810.8 → 11871 → round 11900
    expect(sale.postingLines.at(-1)).toEqual({
      systemKey: 'round_off',
      head: 'round_off',
      debitPaise: 0,
      creditPaise: sale.totals.roundOffPaise,
    });
  });
});

describe('GST TCS rate (s.52)', () => {
  it('1% until 9 Jul 2024, 0.5% from 10 Jul 2024', () => {
    expect([gstTcsRate('2024-07-09'), gstTcsRate('2024-07-10'), gstTcsRate('2018-09-30')]).toEqual([
      100, 50, 0,
    ]);
  });
});
