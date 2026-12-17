import {
  buildGstr1,
  Gstr1Document,
  Gstr1Line,
  portalDate,
  portalPeriod,
  seriesOf,
  uqcFor,
} from './gstr1-rules';

const line = (over: Partial<Gstr1Line> = {}): Gstr1Line => ({
  hsnSac: '33049910',
  description: 'Face serum',
  isService: false,
  quantity: 10,
  unit: 'pcs',
  kind: 'gst',
  rateBp: 1800,
  taxablePaise: 50_000_00,
  igstPaise: 0,
  cgstPaise: 4_500_00,
  sgstPaise: 4_500_00,
  cessPaise: 0,
  ...over,
});
const igst = (taxable: number, rateBp = 1800): Partial<Gstr1Line> => ({
  taxablePaise: taxable,
  rateBp,
  igstPaise: (taxable * rateBp) / 10000,
  cgstPaise: 0,
  sgstPaise: 0,
});
let n = 0;
const doc = (over: Partial<Gstr1Document> = {}): Gstr1Document => ({
  id: `d${++n}`,
  kind: 'invoice',
  number: `INV/26-27/${String(n).padStart(5, '0')}`,
  date: '2026-11-07',
  status: 'posted',
  treatment: 'b2b',
  reverseCharge: false,
  placeOfSupply: '27',
  counterpartyGstin: '27AABCB5678M1ZX',
  counterpartyName: 'Beauty Mart',
  supplyType: 'intra',
  gstr1Table: '4A',
  totalPaise: 59_000_00,
  lines: [line()],
  ...over,
});
const build = (documents: Gstr1Document[]) =>
  buildGstr1({
    gstin: '27AAACG1234K1ZM',
    stateCode: '27',
    period: '2026-11',
    hsnDigits: 4,
    documents,
  });
const section = (r: ReturnType<typeof build>, key: string) =>
  r.sections.find((s) => s.key === key)!;

describe('GSTR-1', () => {
  beforeEach(() => (n = 0));

  it('formats portal values', () => {
    expect(portalDate('2026-11-07')).toBe('07-11-2026');
    expect(portalPeriod('2026-11')).toBe('112026');
    expect(seriesOf('INV/26-27/00012')).toEqual({ prefix: 'INV/26-27/', n: 12 });
    expect(uqcFor('Pcs', false)).toBe('PCS');
    expect(uqcFor('tube', false)).toBe('OTH');
    expect(uqcFor(null, true)).toBe('NA');
  });

  it('B2B invoices go to 4A per buyer with items by rate; reverse charge is 4B with rchrg Y', () => {
    const r = build([
      doc({
        lines: [
          line(),
          line({ rateBp: 500, taxablePaise: 10_000_00, cgstPaise: 250_00, sgstPaise: 250_00 }),
        ],
        totalPaise: 70_500_00,
      }),
      doc({ reverseCharge: true, gstr1Table: '4B' }),
    ]);
    const b2b = r.json.b2b as Array<{ ctin: string; inv: Array<Record<string, unknown>> }>;
    expect(b2b).toHaveLength(1);
    expect(b2b[0].ctin).toBe('27AABCB5678M1ZX');
    expect(b2b[0].inv[0]).toMatchObject({
      inum: 'INV/26-27/00001',
      idt: '07-11-2026',
      val: 70500,
      pos: '27',
      rchrg: 'N',
      inv_typ: 'R',
    });
    expect(b2b[0].inv[0].itms).toEqual([
      { num: 1, itm_det: { rt: 5, txval: 10000, iamt: 0, camt: 250, samt: 250, csamt: 0 } },
      { num: 2, itm_det: { rt: 18, txval: 50000, iamt: 0, camt: 4500, samt: 4500, csamt: 0 } },
    ]);
    expect(b2b[0].inv[1]).toMatchObject({ rchrg: 'Y' });
    expect(section(r, 'b2b').totals).toMatchObject({
      count: 2,
      taxablePaise: 110_000_00,
      cgstPaise: 9_250_00,
    });
  });

  it('SEZ and deemed exports are in b2b with their invoice type', () => {
    const r = build([
      doc({
        treatment: 'sez_without_payment',
        supplyType: 'inter',
        lines: [line({ ...igst(50_000_00), igstPaise: 0 })],
      }),
      doc({ treatment: 'deemed_export', supplyType: 'inter', lines: [line(igst(50_000_00))] }),
    ]);
    const inv = (r.json.b2b as Array<{ inv: Array<{ inv_typ: string }> }>)[0].inv;
    expect(inv.map((i) => i.inv_typ)).toEqual(['SEWOP', 'DE']);
  });

  it('B2C large is 5A by state; B2C small is summed by type, state and rate, net of credit notes', () => {
    const r = build([
      doc({
        treatment: 'b2c',
        counterpartyGstin: null,
        placeOfSupply: '29',
        supplyType: 'inter',
        gstr1Table: '5A',
        totalPaise: 1_18_000_00,
        lines: [line(igst(1_00_000_00))],
      }),
      doc({
        treatment: 'b2c',
        counterpartyGstin: null,
        gstr1Table: '7',
        totalPaise: 1_180_00,
        lines: [line({ taxablePaise: 1_000_00, cgstPaise: 90_00, sgstPaise: 90_00 })],
      }),
      doc({
        treatment: 'b2c',
        counterpartyGstin: null,
        gstr1Table: '7',
        totalPaise: 2_360_00,
        lines: [line({ taxablePaise: 2_000_00, cgstPaise: 180_00, sgstPaise: 180_00 })],
      }),
      doc({
        kind: 'credit_note',
        number: 'CN/26-27/00001',
        treatment: 'b2c',
        counterpartyGstin: null,
        gstr1Table: '7',
        totalPaise: 590_00,
        lines: [line({ taxablePaise: 500_00, cgstPaise: 45_00, sgstPaise: 45_00 })],
      }),
    ]);
    expect(r.json.b2cl).toEqual([
      {
        pos: '29',
        inv: [
          {
            inum: 'INV/26-27/00001',
            idt: '07-11-2026',
            val: 118000,
            itms: [{ num: 1, itm_det: { rt: 18, txval: 100000, iamt: 18000, csamt: 0 } }],
          },
        ],
      },
    ]);
    expect(r.json.b2cs).toEqual([
      {
        sply_ty: 'INTRA',
        pos: '27',
        typ: 'OE',
        rt: 18,
        txval: 2500,
        iamt: 0,
        camt: 225,
        samt: 225,
        csamt: 0,
      },
    ]);
    expect(section(r, 'cdnur').rows).toHaveLength(0);
  });

  it('exports are 6A with or without payment; their credit notes are cdnur EXPWP/EXPWOP', () => {
    const r = build([
      doc({
        treatment: 'export_under_lut',
        placeOfSupply: '96',
        supplyType: 'inter',
        counterpartyGstin: null,
        lines: [line({ ...igst(80_000_00), igstPaise: 0 })],
        totalPaise: 80_000_00,
      }),
      doc({
        kind: 'credit_note',
        number: 'CN/26-27/00001',
        treatment: 'export_with_payment',
        placeOfSupply: '96',
        supplyType: 'inter',
        counterpartyGstin: null,
        lines: [line(igst(10_000_00))],
        totalPaise: 11_800_00,
      }),
    ]);
    expect(r.json.exp).toEqual([
      {
        exp_typ: 'WOPAY',
        inv: [
          {
            inum: 'INV/26-27/00001',
            idt: '07-11-2026',
            val: 80000,
            itms: [{ rt: 18, txval: 80000, iamt: 0, csamt: 0 }],
          },
        ],
      },
    ]);
    expect((r.json.cdnur as Array<{ typ: string }>)[0].typ).toBe('EXPWP');
    expect(r.issues.filter((i) => i.code === 'gstr1.place_of_supply')).toHaveLength(0);
  });

  it('credit notes to registered buyers are cdnr; output tax is net of credit notes', () => {
    const r = build([
      doc(),
      doc({
        kind: 'credit_note',
        number: 'CN/26-27/00001',
        totalPaise: 11_800_00,
        lines: [line({ taxablePaise: 10_000_00, cgstPaise: 900_00, sgstPaise: 900_00 })],
        original: { number: 'INV/26-27/00001', date: '2026-11-07', gstr1Table: '4A' },
      }),
    ]);
    const cdnr = r.json.cdnr as Array<{ ctin: string; nt: Array<Record<string, unknown>> }>;
    expect(cdnr[0].nt[0]).toMatchObject({
      ntty: 'C',
      nt_num: 'CN/26-27/00001',
      nt_dt: '07-11-2026',
      val: 11800,
      inv_typ: 'R',
    });
    expect(r.totals).toMatchObject({
      taxablePaise: 40_000_00,
      cgstPaise: 3_600_00,
      sgstPaise: 3_600_00,
    });
  });

  it('nil, exempt and non-GST lines go to table 8 by inter/intra and B2B/B2C', () => {
    const r = build([
      doc({
        lines: [
          line(),
          line({ kind: 'exempt', rateBp: 0, taxablePaise: 3_000_00, cgstPaise: 0, sgstPaise: 0 }),
        ],
      }),
      doc({
        treatment: 'b2c',
        counterpartyGstin: null,
        gstr1Table: '7',
        lines: [
          line({
            kind: 'nil_rated',
            rateBp: 0,
            taxablePaise: 1_000_00,
            cgstPaise: 0,
            sgstPaise: 0,
          }),
        ],
      }),
    ]);
    expect(r.json.nil).toEqual({
      inv: [
        { sply_ty: 'INTRAB2B', expt_amt: 3000, nil_amt: 0, ngsup_amt: 0 },
        { sply_ty: 'INTRAB2C', expt_amt: 0, nil_amt: 1000, ngsup_amt: 0 },
      ],
    });
    // A document with only nil lines is not in table 7.
    expect(r.json.b2cs).toBeUndefined();
  });

  it('HSN summary is split B2B / B2C with quantities, credit notes subtracted', () => {
    const r = build([
      doc(),
      doc({
        treatment: 'b2c',
        counterpartyGstin: null,
        gstr1Table: '7',
        lines: [line({ quantity: 2, taxablePaise: 1_000_00, cgstPaise: 90_00, sgstPaise: 90_00 })],
      }),
      doc({
        kind: 'credit_note',
        number: 'CN/26-27/00001',
        lines: [
          line({ quantity: 1, taxablePaise: 5_000_00, cgstPaise: 450_00, sgstPaise: 450_00 }),
        ],
      }),
    ]);
    const hsn = r.json.hsn as {
      hsn_b2b: Array<Record<string, unknown>>;
      hsn_b2c: Array<Record<string, unknown>>;
    };
    expect(hsn.hsn_b2b).toEqual([
      {
        num: 1,
        hsn_sc: '33049910',
        desc: 'Face serum',
        uqc: 'PCS',
        qty: 9,
        rt: 18,
        txval: 45000,
        iamt: 0,
        camt: 4050,
        samt: 4050,
        csamt: 0,
      },
    ]);
    expect(hsn.hsn_b2c[0]).toMatchObject({ qty: 2, txval: 1000 });
  });

  it('documents issued count every number per series, void ones as cancelled', () => {
    const r = build([
      doc(),
      doc({ status: 'void' }),
      doc(),
      doc({ kind: 'credit_note', number: 'CN/26-27/00001' }),
    ]);
    expect(r.json.doc_issue).toEqual({
      doc_det: [
        {
          doc_num: 1,
          doc_typ: 'Invoices for outward supply',
          docs: [
            {
              num: 1,
              from: 'INV/26-27/00001',
              to: 'INV/26-27/00003',
              totnum: 3,
              cancel: 1,
              net_issue: 2,
            },
          ],
        },
        {
          doc_num: 5,
          doc_typ: 'Credit Note',
          docs: [
            {
              num: 1,
              from: 'CN/26-27/00001',
              to: 'CN/26-27/00001',
              totnum: 1,
              cancel: 0,
              net_issue: 1,
            },
          ],
        },
      ],
    });
    // A void invoice is in no tax table.
    expect(section(r, 'b2b').totals.count).toBe(2);
  });

  it('flags missing GSTIN, invalid place of supply and short HSN', () => {
    const r = build([
      doc({ counterpartyGstin: null }),
      doc({ placeOfSupply: '99' }),
      doc({ lines: [line({ hsnSac: '33' })] }),
    ]);
    expect(r.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['gstr1.gstin_missing', 'gstr1.place_of_supply', 'gstr1.hsn_digits']),
    );
    expect(r.issues.find((i) => i.code === 'gstr1.gstin_missing')).toMatchObject({
      level: 'error',
      documentNo: 'INV/26-27/00001',
    });
  });
});
