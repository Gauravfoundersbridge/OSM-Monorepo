import { BookDoc, matchGstr2b, normaliseDocNo, parseGstr2b } from './gstr2b-rules';

const PACK = '27AABCP1234K1ZX';
const json = JSON.stringify({
  chksum: 'x',
  data: {
    gstin: '27AAACG1234K1ZM',
    rtnprd: '112026',
    gendt: '14-12-2026',
    docdata: {
      b2b: [
        {
          ctin: PACK,
          trdnm: 'PackRight Bottles',
          supfildt: '11-12-2026',
          supprd: '112026',
          inv: [
            {
              inum: 'PRB/0118',
              dt: '01-11-2026',
              val: 14868,
              pos: '27',
              rev: 'N',
              itcavl: 'Y',
              rsn: '',
              typ: 'R',
              txval: 12600,
              igst: 0,
              cgst: 1134,
              sgst: 1134,
              cess: 0,
            },
            {
              inum: 'PRB-120',
              dt: '05-11-2026',
              val: 1180,
              pos: '27',
              rev: 'N',
              itcavl: 'N',
              rsn: 'P',
              typ: 'R',
              txval: 1000,
              igst: 0,
              cgst: 90,
              sgst: 90,
              cess: 0,
            },
            { inum: '', dt: '05-11-2026', val: 1 },
          ],
        },
      ],
      cdnr: [
        {
          ctin: PACK,
          trdnm: 'PackRight Bottles',
          nt: [
            {
              ntnum: 'CN-7',
              dt: '20-11-2026',
              typ: 'C',
              val: 590,
              rev: 'N',
              itcavl: 'Y',
              txval: 500,
              igst: 0,
              cgst: 45,
              sgst: 45,
              cess: 0,
            },
          ],
        },
      ],
      b2ba: [{ ctin: PACK }],
    },
  },
});

const bill = (over: Partial<BookDoc> = {}): BookDoc => ({
  id: 'b1',
  kind: 'bill',
  vendorGstin: PACK,
  vendorName: 'PackRight',
  docNo: 'PRB-118',
  docDate: '2026-11-01',
  taxablePaise: 12_600_00,
  igstPaise: 0,
  cgstPaise: 1_134_00,
  sgstPaise: 1_134_00,
  cessPaise: 0,
  itcPaise: 2_268_00,
  ...over,
});

describe('GSTR-2B', () => {
  it('reads the portal JSON: period, invoices, credit notes, ITC availability', () => {
    const p = parseGstr2b(json);
    expect(p).toMatchObject({
      gstin: '27AAACG1234K1ZM',
      period: '2026-11',
      generatedOn: '2026-12-14',
    });
    expect(p.docs).toHaveLength(3);
    expect(p.docs[0]).toMatchObject({
      docType: 'inv',
      supplierGstin: PACK,
      supplierName: 'PackRight Bottles',
      supplierFiledOn: '2026-12-11',
      invoiceNo: 'PRB/0118',
      invoiceDate: '2026-11-01',
      invoiceValuePaise: 14_868_00,
      taxablePaise: 12_600_00,
      cgstPaise: 1_134_00,
      itcAvailable: true,
    });
    expect(p.docs[1]).toMatchObject({ itcAvailable: false, itcReason: 'P' });
    expect(p.docs[2]).toMatchObject({ docType: 'cn', invoiceNo: 'CN-7' });
    expect(p.problems).toEqual([
      `${PACK}: a document without number or date was skipped`,
      expect.stringContaining('b2ba'),
    ]);
  });

  it('refuses files that are not 2B JSON', () => {
    expect(parseGstr2b('date,amount').problems[0]).toMatch(/not a JSON/);
    expect(parseGstr2b('{"data":{"gstin":"x"}}').problems[0]).toMatch(/docdata/);
  });

  it('normalises numbers written differently', () => {
    expect(normaliseDocNo('PRB/0118')).toBe('PRB118');
    expect(normaliseDocNo('prb-118')).toBe('PRB118');
    expect(normaliseDocNo('PRB0118')).toBe('PRB118');
    expect(normaliseDocNo('INV/2026/001')).toBe(normaliseDocNo('INV-2026-1'));
  });

  it('matches by GSTIN and number, flags amount differences, leaves the rest as not in books', () => {
    const p = parseGstr2b(json);
    const [first, second, credit] = matchGstr2b(p.docs, [
      bill(),
      bill({
        id: 'b2',
        docNo: 'PRB120',
        docDate: '2026-11-05',
        taxablePaise: 1_000_00,
        cgstPaise: 180_00,
        sgstPaise: 180_00,
      }),
      bill({ id: 'b3', vendorGstin: '29AABCX1234K1ZX', docNo: 'CN-7', kind: 'vendor_credit' }),
    ]);
    expect(first).toEqual({ status: 'matched', bookId: 'b1', bookKind: 'bill', differences: [] });
    expect(second).toMatchObject({
      status: 'mismatch',
      bookId: 'b2',
      differences: ['CGST: 2B ₹90.00, books ₹180.00', 'SGST: 2B ₹90.00, books ₹180.00'],
    });
    expect(credit).toEqual({
      status: 'not_in_books',
      bookId: null,
      bookKind: null,
      differences: [],
    });
  });

  it('falls back to date and amounts when the number is written another way; amounts within ₹1 are equal', () => {
    const [m] = matchGstr2b(parseGstr2b(json).docs.slice(0, 1), [
      bill({ docNo: '118', cgstPaise: 1_134_50 }),
    ]);
    expect(m).toMatchObject({
      status: 'matched',
      bookId: 'b1',
      differences: ['Number: 2B PRB/0118, books 118'],
    });
  });

  it('uses each bill once', () => {
    const docs = parseGstr2b(json).docs.slice(0, 1);
    const results = matchGstr2b([docs[0], { ...docs[0], invoiceNo: 'PRB/118' }], [bill()]);
    expect(results.map((r) => r.status)).toEqual(['matched', 'not_in_books']);
  });
});
