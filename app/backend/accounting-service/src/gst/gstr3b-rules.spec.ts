import {
  computeGstr3b,
  Gstr3bInput,
  Heads,
  isQuarterEnd,
  monthEnd,
  noHeads,
  noTaxable,
  periodRange,
  setOff,
} from './gstr3b-rules';

const h = (igst: number, cgst = 0, sgst = 0, cess = 0): Heads => ({
  igstPaise: igst,
  cgstPaise: cgst,
  sgstPaise: sgst,
  cessPaise: cess,
});
const input = (over: Partial<Gstr3bInput> = {}): Gstr3bInput => ({
  outwardTaxable: noTaxable(),
  outwardZeroRated: noTaxable(),
  outwardNilExemptPaise: 0,
  inwardRcm: noTaxable(),
  outwardNonGstPaise: 0,
  interStateUnregistered: [],
  itc: {
    importGoods: noHeads(),
    importServices: noHeads(),
    rcm: noHeads(),
    isd: noHeads(),
    other: noHeads(),
  },
  reversals: { rules: noHeads(), others: noHeads() },
  ineligible: { section17_5: noHeads(), others: noHeads() },
  exemptInward: { interPaise: 0, intraPaise: 0 },
  openingCredit: noHeads(),
  interest: noHeads(),
  lateFee: noHeads(),
  ...over,
});

describe('GSTR-3B set-off (s.49, rule 88A)', () => {
  it('IGST credit pays IGST first, then CGST and SGST where their own credit falls short', () => {
    const { used, left } = setOff(h(100, 300, 300), h(500, 100, 300));
    expect(used.igst).toMatchObject({ igst: 100 });
    // 400 IGST credit left: CGST is 200 short of its own credit, SGST not short.
    expect(used.cgst).toMatchObject({ igst: 300, cgst: 0 });
    expect(used.sgst).toMatchObject({ igst: 100, sgst: 200 });
    expect(left).toEqual(h(0, 100, 100));
  });

  it('CGST credit never pays SGST; both may pay IGST', () => {
    const { used, left } = setOff(h(150, 0, 200), h(0, 300, 0));
    expect(used.sgst).toEqual({ igst: 0, cgst: 0, sgst: 0, cess: 0 });
    expect(used.igst.cgst).toBe(150);
    expect(left.cgstPaise).toBe(150);
  });

  it('cess credit only pays cess', () => {
    const { used } = setOff(h(100, 0, 0, 50), h(0, 0, 0, 500));
    expect(used.igst.cess).toBe(0);
    expect(used.cess.cess).toBe(50);
  });
});

describe('GSTR-3B workings', () => {
  it('nets ITC, uses it, and adds reverse charge, interest and late fee to the cash', () => {
    const r = computeGstr3b(
      input({
        outwardTaxable: { taxablePaise: 100_000_00, ...h(9_000_00, 4_500_00, 4_500_00) },
        inwardRcm: { taxablePaise: 10_000_00, ...h(1_800_00) },
        itc: {
          importGoods: noHeads(),
          importServices: noHeads(),
          rcm: h(1_800_00),
          isd: noHeads(),
          other: h(0, 2_000_00, 2_000_00),
        },
        reversals: { rules: h(0, 500_00, 500_00), others: noHeads() },
        openingCredit: h(1_000_00),
        interest: h(0, 10_00, 10_00),
        lateFee: h(0, 50_00, 50_00),
      }),
    );
    expect(r.netItc).toEqual(h(1_800_00, 1_500_00, 1_500_00));
    expect(r.creditAvailable).toEqual(h(2_800_00, 1_500_00, 1_500_00));
    // CGST and SGST credit pay their own head first; IGST takes the rest in cash.
    expect(r.utilisation[0]).toMatchObject({
      head: 'igst',
      liabilityPaise: 9_000_00,
      fromIgstPaise: 2_800_00,
      fromCgstPaise: 0,
      fromSgstPaise: 0,
      cashPaise: 6_200_00,
    });
    expect(r.utilisation[1]).toMatchObject({
      head: 'cgst',
      fromCgstPaise: 1_500_00,
      cashPaise: 3_000_00,
    });
    expect(r.cashForTax).toEqual(h(6_200_00, 3_000_00, 3_000_00));
    expect(r.cashForRcm).toEqual(h(1_800_00));
    expect(r.totalCashPaise).toBe(12_200_00 + 1_800_00 + 20_00 + 100_00);
    expect(r.closingCredit).toEqual(noHeads());
  });

  it('uses IGST credit before CGST and SGST credit (rule 88A) and carries the rest forward', () => {
    const r = computeGstr3b(
      input({
        outwardTaxable: { taxablePaise: 1_000_00, ...h(0, 90_00, 90_00) },
        itc: {
          importGoods: noHeads(),
          importServices: noHeads(),
          rcm: noHeads(),
          isd: noHeads(),
          other: h(500_00, 200_00, 200_00),
        },
      }),
    );
    expect(r.cashForTax).toEqual(noHeads());
    expect(r.closingCredit).toEqual(h(320_00, 200_00, 200_00));
  });

  it('reversals above the credit become cash, with a warning', () => {
    const r = computeGstr3b(
      input({ reversals: { rules: noHeads(), others: h(0, 100_00, 100_00) } }),
    );
    expect(r.cashForTax).toEqual(h(0, 100_00, 100_00));
    expect(r.warnings[0]).toMatch(/CGST credit is negative/);
  });
});

describe('periods', () => {
  it('gives month and quarter ranges', () => {
    expect(monthEnd('2026-02')).toBe('2026-02-28');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    expect(periodRange('2026-11', 'monthly')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodRange('2026-12', 'quarterly')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(periodRange('2027-03', 'quarterly')).toEqual({ from: '2027-01-01', to: '2027-03-31' });
    expect(isQuarterEnd('2026-12')).toBe(true);
    expect(isQuarterEnd('2026-11')).toBe(false);
  });
});
