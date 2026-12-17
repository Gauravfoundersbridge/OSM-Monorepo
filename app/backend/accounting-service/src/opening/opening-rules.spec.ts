import {
  openingTemplate,
  parseOpeningCsv,
  planOpening,
  readDate,
  rupeesToPaise,
} from './opening-rules';

describe('opening balance CSV', () => {
  it('reads Indian-style amounts and dates', () => {
    expect(rupeesToPaise('1,23,456.78')).toBe(12345678);
    expect(rupeesToPaise('₹ 500')).toBe(50000);
    expect(rupeesToPaise('(200.5)')).toBe(-20050);
    expect(rupeesToPaise('')).toBe(0);
    expect(rupeesToPaise('12.345')).toBeNull();
    expect(readDate('2025-03-18')).toBe('2025-03-18');
    expect(readDate('18/03/2025')).toBe('2025-03-18');
    expect(readDate('18-Mar-2025')).toBe('2025-03-18');
    expect(readDate('18-Mar-25')).toBe('2025-03-18');
    expect(readDate('20250318')).toBe('2025-03-18');
    expect(readDate('31-02-2025')).toBeNull();
  });

  it('reads the template it gives out', () => {
    const { rows, problems } = parseOpeningCsv(openingTemplate());
    expect(problems).toEqual([]);
    expect(
      rows.map((r) => [r.accountCode, r.debitPaise, r.creditPaise, r.party, r.docNo, r.docDate]),
    ).toEqual([
      ['1100', 25000000, 0, '', '', ''],
      ['1200', 1180000, 0, 'Acme Retail Pvt Ltd', 'INV-2425-0412', '2025-03-18'],
      ['3000', 0, 26180000, '', '', ''],
    ]);
  });

  it('turns negative amounts to the other side, skips zeros and names bad rows', () => {
    const csv =
      'Account code,Debit,Credit\r\n1100,-50.00,\r\n1200,0,0\r\n1300,10,20\r\n1400,abc,\r\n"1,500",1,';
    const { rows, problems } = parseOpeningCsv(csv);
    expect(rows.map((r) => [r.accountCode, r.debitPaise, r.creditPaise])).toEqual([
      ['1100', 0, 5000],
      ['1,500', 100, 0],
    ]);
    expect(problems).toEqual([
      'Row 4: put the amount in Debit or in Credit, not both',
      'Row 5: the amount is not a number',
    ]);
  });

  it('asks for the template columns', () => {
    expect(parseOpeningCsv('Name,Amount\r\nx,1').problems[0]).toMatch(/Use the template/);
  });
});

describe('opening plan', () => {
  const bank = 'bank';
  const capital = 'capital';
  const ar = 'ar';
  const offset = 'offset';

  it('posts everything the first time, documents separately', () => {
    const plan = planOpening(
      [
        { accountId: bank, partyId: null, netPaise: 25000000, doc: null },
        {
          accountId: ar,
          partyId: 'acme',
          netPaise: 1180000,
          doc: { kind: 'invoice', no: 'INV-1' },
        },
        { accountId: capital, partyId: null, netPaise: -26180000, doc: null },
      ],
      [],
      [],
    );
    expect(plan.problems).toEqual([]);
    expect(plan.lines).toEqual([
      { accountId: bank, partyId: null, netPaise: 25000000 },
      { accountId: capital, partyId: null, netPaise: -26180000 },
    ]);
    expect(plan.newDocs.map((d) => d.doc!.no)).toEqual(['INV-1']);
  });

  it('posts only the difference later, counting a bank opening already set in Banking', () => {
    const plan = planOpening(
      [
        { accountId: bank, partyId: null, netPaise: 25000000, doc: null },
        {
          accountId: ar,
          partyId: 'acme',
          netPaise: 1180000,
          doc: { kind: 'invoice', no: 'INV-1' },
        },
        { accountId: ar, partyId: 'acme', netPaise: 500000, doc: { kind: 'invoice', no: 'INV-2' } },
        { accountId: capital, partyId: null, netPaise: -26680000, doc: null },
      ],
      [
        { accountId: bank, partyId: null, netPaise: 25000000 },
        { accountId: offset, partyId: null, netPaise: -25000000 },
        { accountId: ar, partyId: 'acme', netPaise: 1180000 },
        { accountId: capital, partyId: null, netPaise: -1180000 },
      ],
      [{ kind: 'invoice', partyId: 'acme', no: 'inv-1', netPaise: 1180000 }],
    );
    expect(plan.problems).toEqual([]);
    expect(plan.newDocs.map((d) => d.doc!.no)).toEqual(['INV-2']);
    expect(plan.lines).toEqual([
      { accountId: capital, partyId: null, netPaise: -25500000 },
      { accountId: offset, partyId: null, netPaise: 25000000 },
    ]);
    const total =
      plan.lines.reduce((t, l) => t + l.netPaise, 0) +
      plan.newDocs.reduce((t, d) => t + d.netPaise, 0);
    expect(total).toBe(0);
  });

  it('refuses unbalanced batches, changed documents and repeated numbers', () => {
    expect(
      planOpening([{ accountId: bank, partyId: null, netPaise: 100, doc: null }], [], [])
        .problems[0],
    ).toMatch(/differ by ₹1.00/);
    const changed = planOpening(
      [
        { accountId: ar, partyId: 'acme', netPaise: 900, doc: { kind: 'invoice', no: 'INV-1' } },
        { accountId: capital, partyId: null, netPaise: -900, doc: null },
      ],
      [
        { accountId: ar, partyId: 'acme', netPaise: 1000 },
        { accountId: capital, partyId: null, netPaise: -1000 },
      ],
      [{ kind: 'invoice', partyId: 'acme', no: 'INV-1', netPaise: 1000 }],
    );
    expect(changed.problems.some((p) => /cannot change an opening document/.test(p))).toBe(true);
    const twice = planOpening(
      [
        { accountId: ar, partyId: 'acme', netPaise: 100, doc: { kind: 'invoice', no: 'A' } },
        { accountId: ar, partyId: 'acme', netPaise: 100, doc: { kind: 'invoice', no: 'a' } },
        { accountId: capital, partyId: null, netPaise: -200, doc: null },
      ],
      [],
      [],
    );
    expect(twice.problems).toContain('a appears twice for the same party');
  });
});
