import {
  addMonths,
  Candidate,
  DocumentCandidate,
  emiAmount,
  emiSchedule,
  firstRule,
  reconSummary,
  ruleMatches,
  suggest,
} from './banking-rules';

const line = (
  over: Partial<{
    narration: string;
    debitPaise: number;
    creditPaise: number;
    reference: string | null;
    txnDate: string;
    bankAccountId: string;
  }>,
) => ({
  narration: '',
  debitPaise: 0,
  creditPaise: 0,
  reference: null,
  txnDate: '2026-04-05',
  bankAccountId: 'hdfc',
  ...over,
});
const settings = { amountTolerancePaise: 200, dateWindowDays: 3 };

describe('bank rules', () => {
  const rule = (over: object) => ({
    name: 'r',
    priority: 100,
    direction: 'any' as const,
    bankAccountId: null,
    isActive: true,
    conditions: {},
    ...over,
  });

  it('narration words, pattern, amount range and direction', () => {
    const rent = rule({ direction: 'debit', conditions: { narrationContains: ['rent'] } });
    expect(ruleMatches(rent, line({ narration: 'RENT APRIL', debitPaise: 5000000 }))).toBe(true);
    expect(ruleMatches(rent, line({ narration: 'RENT REFUND', creditPaise: 100 }))).toBe(false);
    const big = rule({ conditions: { narrationPattern: '^chrg', maxPaise: 10000 } });
    expect(ruleMatches(big, line({ narration: 'CHRG: SMS', debitPaise: 2360 }))).toBe(true);
    expect(ruleMatches(big, line({ narration: 'CHRG: SMS', debitPaise: 20000 }))).toBe(false);
    expect(
      ruleMatches(
        rule({ conditions: { narrationPattern: '(' } }),
        line({ narration: 'x', debitPaise: 1 }),
      ),
    ).toBe(false);
    // An empty rule never catches everything; another account's rule does not apply.
    expect(ruleMatches(rule({}), line({ narration: 'x', debitPaise: 1 }))).toBe(false);
    expect(
      ruleMatches(
        rule({ bankAccountId: 'icici', conditions: { narrationContains: ['x'] } }),
        line({ narration: 'x', debitPaise: 1 }),
      ),
    ).toBe(false);
  });

  it('the first rule by priority wins', () => {
    const a = rule({ name: 'general', priority: 200, conditions: { narrationContains: ['chrg'] } });
    const b = rule({ name: 'sms', priority: 10, conditions: { narrationContains: ['sms'] } });
    expect(firstRule([a, b], line({ narration: 'CHRG: SMS', debitPaise: 1 }))?.name).toBe('sms');
  });
});

describe('matching suggestions (Spec 3 §14 confidence)', () => {
  const entry = (over: object): Candidate => ({
    kind: 'entry',
    journalLineId: 'jl',
    journalId: 'j',
    journalNo: 'PAY/26-27/00001',
    date: '2026-04-04',
    amountPaise: -1486800,
    reference: null,
    label: 'Payment PAY/26-27/00001',
    ...over,
  });

  it('exact reference 1.0, amount and date 0.8, amount only 0.5, wrong direction never', () => {
    const txn = line({
      debitPaise: 1486800,
      narration: 'IMPS-PACKRIGHT-PAY 26-27 00001',
      reference: '609512345678',
    });
    expect(suggest(txn, [entry({})], settings)[0].confidence).toBe(1);
    expect(suggest(line({ debitPaise: 1486800 }), [entry({})], settings)[0].confidence).toBe(0.8);
    expect(
      suggest(line({ debitPaise: 1486800 }), [entry({ date: '2026-03-01' })], settings)[0]
        .confidence,
    ).toBe(0.5);
    expect(suggest(line({ creditPaise: 1486800 }), [entry({})], settings)).toEqual([]);
    // Within ₹2 and the window: suggested; outside the tolerance: not.
    expect(suggest(line({ debitPaise: 1486900 }), [entry({})], settings)[0].confidence).toBe(0.8);
    expect(suggest(line({ debitPaise: 1487100 }), [entry({})], settings)).toEqual([]);
  });

  it("invoices: one by number or name; all of a customer's when they add up", () => {
    const inv = (
      id: string,
      number: string,
      balancePaise: number,
      date: string,
    ): DocumentCandidate => ({
      kind: 'invoice',
      id,
      number,
      contactId: 'bm',
      contactName: 'Beauty Mart Pvt Ltd',
      date,
      balancePaise,
    });
    const txn = line({
      creditPaise: 7080000,
      narration: 'NEFT CR-BEAUTY MART PVT LTD-INV 26-27 00001',
    });
    const one = suggest(txn, [inv('i1', 'INV/26-27/00001', 7080000, '2026-03-20')], settings);
    expect(one[0]).toMatchObject({ kind: 'invoice', confidence: 1, contactId: 'bm' });
    const many = suggest(
      line({ creditPaise: 300000, narration: 'NEFT BEAUTY MART' }),
      [inv('a', 'INV-1', 100000, '2026-03-01'), inv('b', 'INV-2', 200000, '2026-03-05')],
      settings,
    );
    expect(many[0]).toMatchObject({ confidence: 0.8, label: '2 invoices of Beauty Mart Pvt Ltd' });
    expect(many[0].targets.map((t) => t.id)).toEqual(['a', 'b']);
    // A bill is never suggested for money in.
    expect(
      suggest(txn, [{ ...inv('x', 'B-1', 7080000, '2026-03-01'), kind: 'bill' }], settings),
    ).toEqual([]);
  });

  it('transfers between own accounts and loan EMIs', () => {
    const t = suggest(
      line({ debitPaise: 10000000, txnDate: '2026-04-10' }),
      [
        {
          kind: 'transfer',
          bankTransactionId: 'icici-line',
          bankAccountId: 'icici',
          bankAccountName: 'ICICI current',
          date: '2026-04-10',
          amountPaise: 10000000,
          reference: null,
        },
        {
          kind: 'loan_emi',
          loanId: 'l',
          loanName: 'Term loan',
          installmentNo: 1,
          dueDate: '2026-04-15',
          emiPaise: 10000000,
        },
      ],
      settings,
    );
    expect(t.map((s) => s.kind).sort()).toEqual(['loan_emi', 'transfer']);
    expect(t.find((s) => s.kind === 'transfer')).toMatchObject({
      confidence: 0.8,
      bankAccountId: 'icici',
      targets: [{ id: 'icici-line' }],
    });
    expect(t.find((s) => s.kind === 'loan_emi')?.confidence).toBe(0.5);
  });
});

describe('loans', () => {
  it('EMI on a reducing balance, rounded up to the rupee', () => {
    expect(emiAmount(50000000, 1200, 24)).toBe(2353700);
    expect(emiAmount(1200000, 0, 12)).toBe(100000);
  });

  it('schedule: interest on the balance left, the last EMI closes the loan', () => {
    const s = emiSchedule(50000000, 1200, 24, '2026-04-15');
    expect(s).toHaveLength(24);
    expect(s[0]).toMatchObject({
      dueDate: '2026-04-15',
      interestPaise: 500000,
      principalPaise: 1853700,
      emiPaise: 2353700,
    });
    expect(s[23].balanceAfterPaise).toBe(0);
    expect(s.reduce((a, i) => a + i.principalPaise, 0)).toBe(50000000);
    for (const i of s) expect(i.principalPaise + i.interestPaise).toBe(i.emiPaise);
  });

  it('month arithmetic keeps the day or the month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
  });
});

describe('reconciliation', () => {
  it('cleared balance, difference and the uncleared items', () => {
    const r = reconSummary(
      50000000,
      [
        { id: 'a', amountPaise: 7080000, ticked: true },
        { id: 'b', amountPaise: -5000000, ticked: true },
        { id: 'c', amountPaise: -354000, ticked: false },
        { id: 'd', amountPaise: 100000, ticked: false },
      ],
      52080000,
    );
    expect(r).toEqual({
      openingPaise: 50000000,
      clearedPaise: 52080000,
      differencePaise: 0,
      unclearedInPaise: 100000,
      unclearedOutPaise: 354000,
      booksClosingPaise: 51826000,
    });
  });
});
