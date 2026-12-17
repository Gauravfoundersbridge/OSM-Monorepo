import { anyDate, build26q, match26as, nameKey, parse26as } from './tds-return-rules';

describe('Form 26Q data', () => {
  const challan = {
    id: 'c1',
    section: '194C',
    bsrCode: '0510308',
    challanDate: '2026-12-05',
    challanSerial: '12345',
    taxPaise: 3_000_00,
    surchargePaise: 0,
    cessPaise: 0,
    interestPaise: 0,
    feePaise: 0,
    otherPaise: 0,
    totalPaise: 3_000_00,
  };
  const row = (over = {}) => ({
    challanId: 'c1',
    section: '194C',
    pan: 'AABCP1234K',
    deducteeName: 'PackRight Bottles',
    deducteeKind: 'company',
    txnDate: '2026-11-10',
    basePaise: 1_50_000_00,
    rateBp: 200,
    tdsPaise: 3_000_00,
    reason: 'normal',
    certificateNo: null,
    ...over,
  });

  it('writes challans and deductee rows with the RPU section codes', () => {
    const r = build26q({
      tan: 'PNEG12345F',
      fy: '2026-27',
      quarter: 3,
      challans: [challan],
      deductees: [row()],
    });
    expect(r.problems).toEqual([]);
    const challans = r.challansCsv.replace(/^\uFEFF/, '').split('\r\n');
    expect(challans[1]).toBe('1,94C,3000,0,0,0,0,0,3000,0510308,05/12/2026,12345,200');
    const deductees = r.deducteesCsv.replace(/^\uFEFF/, '').split('\r\n');
    expect(deductees[1]).toBe(
      '1,01,AABCP1234K,PackRight Bottles,94C,10/11/2026,150000,3000,0,0,3000,10/11/2026,2,,',
    );
  });

  it('flags a missing TAN, unallocated TDS, missing PAN and over-allocated challans', () => {
    const r = build26q({
      tan: null,
      fy: '2026-27',
      quarter: 3,
      challans: [{ ...challan, taxPaise: 1_000_00, totalPaise: 1_000_00 }],
      deductees: [row(), row({ challanId: null, pan: null })],
    });
    expect(r.problems.map((p) => p.message)).toEqual([
      'TAN missing: enter it in TDS settings',
      'PackRight Bottles 194C 2026-11-10: TDS not allocated to a challan',
      'PackRight Bottles: PAN missing (deduction at 20% under s.206AA)',
      expect.stringContaining('more than its tax'),
    ]);
  });
});

describe('Form 26AS', () => {
  const csv = [
    'Name of Deductor,TAN of Deductor,Section,Transaction Date,Status of Booking,Amount Paid / Credited,Tax Deducted,TDS Deposited',
    'BEAUTY MART PRIVATE LIMITED,BLRB12345C,194C,15-Nov-2026,F,"1,00,000.00",2000.00,2000.00',
    'Nykaa Retail Ltd,MUMN54321D,194Q,20/11/2026,F,500000,500,500',
    'Unknown Co,DELU11111E,194J,2026-11-21,U,10000,1000,1000',
    'Bad row,XYZ,194C,,F,1,1,1',
  ].join('\n');

  it('reads dates in any of the usual forms and Indian amounts', () => {
    expect(anyDate('15-Nov-2026')).toBe('2026-11-15');
    expect(anyDate('5/1/2027')).toBe('2027-01-05');
    const { rows, problems } = parse26as(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      deductorTan: 'BLRB12345C',
      section: '194C',
      txnDate: '2026-11-15',
      amountPaidPaise: 1_00_000_00,
      taxPaise: 2_000_00,
      bookingStatus: 'F',
    });
    expect(problems).toEqual(['Row 5: needs a TAN, a transaction date and the tax deducted']);
  });

  it('matches by a known TAN or by name, per quarter', () => {
    expect(nameKey('Beauty Mart Private Limited')).toBe(nameKey('BEAUTY MART PVT. LTD.'));
    const { rows } = parse26as(csv);
    const results = match26as(
      rows.map((r) => ({ ...r, quarter: 3 })),
      [
        {
          contactId: 'beauty',
          name: 'Beauty Mart Pvt Ltd',
          tans: [],
          quarter: 3,
          tdsPaise: 2_000_00,
        },
        { contactId: 'nykaa', name: 'Nykaa', tans: ['MUMN54321D'], quarter: 3, tdsPaise: 400_00 },
      ],
    );
    expect(results.map((r) => r.status)).toEqual(['matched', 'mismatch', 'not_in_books']);
    expect(results[1]).toMatchObject({ contactId: 'nykaa', note: 'Q3: 26AS ₹500, books ₹400' });
  });
});
