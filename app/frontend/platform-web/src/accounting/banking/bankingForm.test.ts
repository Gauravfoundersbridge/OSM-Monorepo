import { describe, expect, it } from 'vitest';
import {
  blankAccountForm,
  blankLoan,
  blankRule,
  blankSplit,
  buildAccount,
  buildCategorise,
  buildLoan,
  buildRule,
  confidenceLabel,
  describeConditions,
  liveSummary,
  parseSignedRupees,
  parserForBank,
  percentToBp,
  splitLeft,
} from './bankingForm';
import { BankAccount, BankRule } from './bankingTypes';

describe('bank account form', () => {
  it('keeps only the last 4 digits and checks the IFSC', () => {
    const form = {
      ...blankAccountForm('2026-04-01'),
      name: 'HDFC',
      accountNoLast4: '50100012345678',
    };
    expect(buildAccount(form).problems).toContain('Account number: enter only its last 4 digits');
    const bad = { ...form, accountNoLast4: '1234', ifsc: 'hdfc12' };
    expect(buildAccount(bad).problems).toContain('IFSC must look like HDFC0001234');
    const good = {
      ...form,
      accountNoLast4: '1234',
      ifsc: 'hdfc0000001',
      statementParser: 'hdfc' as const,
    };
    expect(buildAccount(good)).toEqual({
      problems: [],
      input: expect.objectContaining({
        accountNoLast4: '1234',
        ifsc: 'HDFC0000001',
        type: 'current',
      }),
    });
  });

  it('opening balance: signed amount with its date; locked once recorded', () => {
    const form = {
      ...blankAccountForm('2026-04-01'),
      name: 'OD account',
      type: 'od' as const,
      openingBalance: '-2,50,000',
    };
    expect(buildAccount(form).input).toMatchObject({
      openingBalancePaise: -2_50_000_00,
      openingDate: '2026-04-01',
    });
    const existing = { version: 3, openingDate: '2026-04-01' } as BankAccount;
    expect(buildAccount(form, existing).input).not.toHaveProperty('openingBalancePaise');
    expect(buildAccount(form, existing).input).toMatchObject({ version: 3 });
  });

  it('a generic statement layout needs the date, narration and amount columns once any is named', () => {
    const form = blankAccountForm('2026-04-01');
    form.name = 'Axis';
    expect(buildAccount(form).problems).toEqual([]);
    form.mapping.date = 'Txn Date';
    expect(buildAccount(form).problems).toEqual([
      'Name the narration column of the statement',
      'Name the debit and credit columns, or a single amount column',
    ]);
    form.mapping.narration = 'Particulars';
    form.mapping.amount = 'Amount';
    expect(buildAccount(form).input).toMatchObject({
      csvMapping: {
        date: 'Txn Date',
        narration: 'Particulars',
        amount: 'Amount',
        dateFormat: 'dd/mm/yyyy',
      },
    });
  });

  it('a gateway account links to its chart account', () => {
    const form = {
      ...blankAccountForm('2026-04-01'),
      name: 'Razorpay',
      type: 'gateway_nodal' as const,
    };
    expect(buildAccount(form).problems[0]).toContain('gateway account');
    expect(buildAccount({ ...form, accountId: 'acc-1231' }).input).toMatchObject({
      accountId: 'acc-1231',
    });
  });

  it('suggests the statement layout from the bank name', () => {
    expect(parserForBank('HDFC Bank Ltd')).toBe('hdfc');
    expect(parserForBank('icici')).toBe('icici');
    expect(parserForBank('Axis')).toBeNull();
  });
});

describe('amounts and labels', () => {
  it('signed rupees', () => {
    expect(parseSignedRupees('-1,250.50')).toBe(-125050);
    expect(parseSignedRupees('500')).toBe(50000);
    expect(parseSignedRupees('abc')).toBeNull();
  });
  it('confidence', () => {
    expect(confidenceLabel(1).text).toBe('Exact match');
    expect(confidenceLabel(0.9).text).toBe('Rule');
    expect(confidenceLabel(0.8).text).toBe('Likely');
    expect(confidenceLabel(0.5).text).toBe('Amount only');
  });
  it('rate percent to basis points', () => {
    expect(percentToBp('10.5')).toBe(1050);
    expect(percentToBp('12')).toBe(1200);
    expect(percentToBp('101')).toBeNull();
    expect(percentToBp('ten')).toBeNull();
  });
});

describe('categorise (split)', () => {
  it('must add up to the bank line; GST only on money out', () => {
    const rows = [
      { ...blankSplit(), accountId: 'rent', amount: '40000' },
      { ...blankSplit(), accountId: 'maint', amount: '5000', taxCode: 'GST18' },
    ];
    expect(splitLeft(rows, 50_000_00)).toBe(5_000_00);
    expect(buildCategorise(rows, 50_000_00, false, '', '').problems).toEqual([
      '₹5000 of the line is not allocated yet',
    ]);
    expect(buildCategorise(rows, 45_000_00, true, '', '').problems).toEqual([
      'Line 2: GST on money received belongs on an invoice',
    ]);
    const ok = buildCategorise(rows, 45_000_00, false, 'v1', ' April ');
    expect(ok.input).toEqual({
      contactId: 'v1',
      notes: 'April',
      lines: [
        expect.objectContaining({ accountId: 'rent', amountPaise: 40_000_00, taxCode: undefined }),
        expect.objectContaining({
          accountId: 'maint',
          amountPaise: 5_000_00,
          taxCode: 'GST18',
          isService: true,
        }),
      ],
    });
  });
});

describe('rules', () => {
  it('needs words or a pattern, and an account', () => {
    expect(buildRule({ ...blankRule(), name: 'Rent' }).problems).toEqual([
      'Give words the narration contains (or a pattern), so the rule cannot match every line',
      'Choose the account',
    ]);
    const r = buildRule({
      ...blankRule(),
      name: 'Rent',
      words: 'RENT, sharma ',
      accountId: 'a1',
      min: '40,000',
    });
    expect(r.input).toMatchObject({
      direction: 'debit',
      priority: 100,
      conditions: { narrationContains: ['RENT', 'sharma'], minPaise: 40_000_00 },
      action: { kind: 'categorise', accountId: 'a1' },
    });
    expect(
      buildRule({ ...blankRule(), name: 'x', pattern: '(', accountId: 'a' }).problems,
    ).toContain('The narration pattern is not a valid regular expression');
  });
  it('describes its conditions', () => {
    const rule = {
      direction: 'debit',
      conditions: {
        narrationContains: ['RENT', 'LEASE'],
        minPaise: 40_000_00,
        maxPaise: 60_000_00,
      },
    } as BankRule;
    expect(describeConditions(rule)).toBe(
      'Narration contains RENT or LEASE · money out · ₹40000 to ₹60000',
    );
  });
});

describe('reconciliation', () => {
  it('difference = statement closing − (last reconciled + ticked entries)', () => {
    const entries = [
      { journalLineId: 'a', amountPaise: 70_800_00 },
      { journalLineId: 'b', amountPaise: -50_000_00 },
      { journalLineId: 'c', amountPaise: -3_540_00 },
    ];
    const s = liveSummary(5_00_000_00, entries, new Set(['a', 'b']), 5_20_800_00);
    expect(s).toEqual({
      openingPaise: 5_00_000_00,
      clearedPaise: 5_20_800_00,
      differencePaise: 0,
      unclearedInPaise: 0,
      unclearedOutPaise: 3_540_00,
      booksClosingPaise: 5_17_260_00,
    });
  });
});

describe('loans', () => {
  it('checks the loan and the money received', () => {
    const form = {
      ...blankLoan('2026-04-15'),
      name: 'Term loan',
      principal: '5,00,000',
      rate: '12',
      tenure: '24',
    };
    expect(buildLoan(form).input).toMatchObject({
      principalPaise: 5_00_000_00,
      annualRateBp: 1200,
      tenureMonths: 24,
      emiPaise: undefined,
    });
    const received = { ...form, recordDisbursement: true, disbursedOn: '2026-05-01' };
    expect(buildLoan(received).problems).toEqual([
      'Choose the bank account the loan was paid into',
      'The first EMI cannot be before the loan was received',
    ]);
  });
});
