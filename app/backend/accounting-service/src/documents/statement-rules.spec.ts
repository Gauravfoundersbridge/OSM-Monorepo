import { ageing, buildStatement, StatementEntry } from './statement-rules';

const e = (
  date: string,
  type: StatementEntry['type'],
  debit: number,
  credit: number,
  number = `${type}-${date}`,
): StatementEntry => ({
  date,
  type,
  number,
  detail: '',
  debitPaise: debit,
  creditPaise: credit,
  documentId: number,
});

describe('buildStatement', () => {
  const entries = [
    e('2026-10-05', 'invoice', 10_000, 0),
    e('2026-10-20', 'payment', 0, 4_000),
    e('2026-11-02', 'payment', 0, 1_000),
    e('2026-11-02', 'invoice', 5_000, 0),
    e('2026-11-10', 'credit_note', 0, 500),
    e('2026-11-15', 'refund', 200, 0),
    e('2026-11-20', 'write_off', 0, 700),
    e('2026-12-05', 'invoice', 9_999, 0),
  ];

  it('opening from earlier entries, rows in date order with a running balance', () => {
    const s = buildStatement(entries, '2026-11-01', '2026-11-30');
    expect(s.openingPaise).toBe(6_000);
    expect(s.rows.map((r) => [r.type, r.balancePaise])).toEqual([
      ['invoice', 11_000], // invoice before money on the same day
      ['payment', 10_000],
      ['credit_note', 9_500],
      ['refund', 9_700],
      ['write_off', 9_000],
    ]);
    expect(s).toMatchObject({ invoicedPaise: 5_200, receivedPaise: 2_200, closingPaise: 9_000 });
  });

  it('a quiet period still shows the balance', () => {
    expect(buildStatement(entries, '2026-12-10', '2026-12-31')).toMatchObject({
      openingPaise: 18_999,
      rows: [],
      closingPaise: 18_999,
    });
    expect(() => buildStatement(entries, '2026-12-31', '2026-12-01')).toThrow(RangeError);
  });
});

describe('ageing', () => {
  it('puts unpaid balances in Zoho buckets by days past due', () => {
    expect(
      ageing(
        [
          { dueDate: '2026-12-10', balancePaise: 100 }, // due today: current
          { dueDate: '2026-12-01', balancePaise: 200 }, // 9 days
          { dueDate: '2026-11-25', balancePaise: 300 }, // 15 days
          { dueDate: '2026-11-20', balancePaise: 400 }, // 20 days
          { dueDate: '2026-10-30', balancePaise: 500 }, // 41 days
          { dueDate: '2026-08-01', balancePaise: 600 }, // long overdue
          { dueDate: '2026-08-01', balancePaise: 0 },
        ],
        '2026-12-10',
      ),
    ).toEqual([
      ['Current', 100],
      ['1-15 days', 500],
      ['16-30 days', 400],
      ['31-45 days', 500],
      ['Over 45 days', 600],
    ]);
  });
});
