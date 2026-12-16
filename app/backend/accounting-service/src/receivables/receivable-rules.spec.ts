import {
  applyJournalLines,
  autoAllocate,
  checkAllocations,
  creditNoteGstr1Table,
  creditNoteJournalLines,
  gstCreditNoteDeadline,
  OpenInvoice,
  paymentJournalLines,
  refundJournalLines,
  unapplyJournalLines,
  writeOffJournalLines,
} from './receivable-rules';

const inv = (id: string, due: string, balance: number, date = due): OpenInvoice => ({
  id,
  invoiceNo: `INV/26-27/${id}`,
  invoiceDate: date,
  dueDate: due,
  balancePaise: balance,
});

const balanced = (lines: Array<{ debitPaise: number; creditPaise: number }>) =>
  lines.reduce((a, l) => a + l.debitPaise - l.creditPaise, 0);

describe('autoAllocate', () => {
  const open = [
    inv('3', '2026-06-30', 500),
    inv('1', '2026-05-31', 1000),
    inv('2', '2026-05-31', 300, '2026-05-02'),
  ];

  it('pays the oldest due first, then by invoice date', () => {
    expect(autoAllocate(open, 1200)).toEqual([
      { invoiceId: '2', amountPaise: 300 },
      { invoiceId: '1', amountPaise: 900 },
    ]);
  });

  it('stops when invoices run out (the rest is an advance)', () => {
    expect(autoAllocate(open, 5000).reduce((a, x) => a + x.amountPaise, 0)).toBe(1800);
  });

  it('gives nothing for zero', () => {
    expect(autoAllocate(open, 0)).toEqual([]);
  });
});

describe('checkAllocations', () => {
  const open = [inv('1', '2026-05-31', 1000), inv('2', '2026-06-30', 300)];

  it('accepts a valid split', () => {
    expect(
      checkAllocations(
        [
          { invoiceId: '1', amountPaise: 1000 },
          { invoiceId: '2', amountPaise: 100 },
        ],
        open,
        1100,
      ),
    ).toEqual([]);
  });

  it('lists every problem', () => {
    const problems = checkAllocations(
      [
        { invoiceId: '1', amountPaise: 1001 },
        { invoiceId: '2', amountPaise: 0 },
        { invoiceId: '9', amountPaise: 5 },
        { invoiceId: '1', amountPaise: 1 },
      ],
      open,
      500,
    );
    expect(problems).toEqual([
      'INV/26-27/1: ₹10.01 is more than its balance of ₹10.00',
      'INV/26-27/2: amount must be above zero',
      'Invoice 9 is not an open invoice of this customer',
      'INV/26-27/1 is listed twice',
      'Applying ₹10.02 is more than the ₹5.00 available',
    ]);
  });
});

describe('paymentJournalLines', () => {
  const base = {
    paymentId: 'p1',
    customerId: 'c1',
    depositAccountId: 'bank',
    receivableAccountId: 'ar',
    advancesAccountId: 'adv',
    bankChargesAccountId: 'chg',
    tdsAccountId: 'tds',
  };

  it('bank charges and TDS: customer is credited with amount + TDS, bank gets amount − charges', () => {
    const lines = paymentJournalLines({
      ...base,
      amountPaise: 98_000,
      bankChargesPaise: 500,
      tdsPaise: 2_000,
      allocations: [{ invoiceId: 'i1', amountPaise: 100_000 }],
    });
    expect(lines.map((l) => [l.accountId, l.debitPaise, l.creditPaise, l.subLedgerId])).toEqual([
      ['bank', 97_500, 0, undefined],
      ['chg', 500, 0, undefined],
      ['tds', 2_000, 0, undefined],
      ['ar', 0, 100_000, 'i1'],
    ]);
    expect(balanced(lines)).toBe(0);
  });

  it('left over money becomes an advance on the payment open item', () => {
    const lines = paymentJournalLines({
      ...base,
      amountPaise: 1_500,
      bankChargesPaise: 0,
      tdsPaise: 0,
      allocations: [{ invoiceId: 'i1', amountPaise: 1_000 }],
    });
    expect(lines.at(-1)).toMatchObject({
      accountId: 'adv',
      creditPaise: 500,
      subLedgerKind: 'payment',
      subLedgerId: 'p1',
      partyId: 'c1',
    });
    expect(balanced(lines)).toBe(0);
  });
});

describe('creditNoteJournalLines', () => {
  it('turns the sale around; applied part clears the invoice, the rest stays as credit', () => {
    const lines = creditNoteJournalLines({
      creditNoteId: 'cn1',
      customerId: 'c1',
      gstRegistrationId: 'g1',
      receivableAccountId: 'ar',
      totalPaise: 11_800,
      appliedToInvoice: { invoiceId: 'i1', amountPaise: 5_000 },
      income: [
        { accountId: 'ret', taxablePaise: 6_000, taxCode: 'GST18' },
        { accountId: 'ret', taxablePaise: 4_000, taxCode: 'GST18' },
      ],
      tax: [{ accountId: 'igst', debitPaise: 0, creditPaise: 1_800, head: 'igst' }],
    });
    expect(lines.map((l) => [l.accountId, l.debitPaise, l.creditPaise, l.subLedgerKind])).toEqual([
      ['ret', 10_000, 0, undefined],
      ['igst', 1_800, 0, undefined],
      ['ar', 0, 5_000, 'invoice'],
      ['ar', 0, 6_800, 'credit_note'],
    ]);
    expect(balanced(lines)).toBe(0);
  });

  it('round-off down on the invoice becomes a credit on the note', () => {
    const lines = creditNoteJournalLines({
      creditNoteId: 'cn1',
      customerId: 'c1',
      gstRegistrationId: 'g1',
      receivableAccountId: 'ar',
      totalPaise: 1_000,
      appliedToInvoice: null,
      income: [{ accountId: 'ret', taxablePaise: 1_002, taxCode: 'GST0' }],
      tax: [{ accountId: 'ro', debitPaise: 2, creditPaise: 0, head: 'round_off' }],
    });
    expect(lines[1]).toMatchObject({ accountId: 'ro', debitPaise: 0, creditPaise: 2 });
    expect(balanced(lines)).toBe(0);
  });
});

describe('apply, unapply, refund, write-off', () => {
  const source = { kind: 'payment' as const, id: 'p1', accountId: 'adv' };

  it('apply moves credit onto the invoice; unapply is the exact opposite', () => {
    const a = applyJournalLines(source, 'c1', 'ar', { invoiceId: 'i1', amountPaise: 700 });
    const u = unapplyJournalLines(source, 'c1', 'ar', { invoiceId: 'i1', amountPaise: 700 });
    expect(a[0]).toMatchObject({ accountId: 'adv', debitPaise: 700, subLedgerId: 'p1' });
    expect(a[1]).toMatchObject({ accountId: 'ar', creditPaise: 700, subLedgerId: 'i1' });
    expect(u[0]).toMatchObject({ accountId: 'adv', creditPaise: 700, debitPaise: 0 });
    expect(balanced([...a, ...u])).toBe(0);
  });

  it('refund pays out of bank', () => {
    const r = refundJournalLines(
      { kind: 'credit_note', id: 'cn1', accountId: 'ar' },
      'c1',
      'bank',
      250,
    );
    expect(r).toEqual([
      expect.objectContaining({ accountId: 'ar', debitPaise: 250, subLedgerKind: 'credit_note' }),
      { accountId: 'bank', debitPaise: 0, creditPaise: 250 },
    ]);
  });

  it('write-off goes to bad debts', () => {
    const w = writeOffJournalLines({
      invoiceId: 'i1',
      customerId: 'c1',
      receivableAccountId: 'ar',
      badDebtsAccountId: 'bd',
      amountPaise: 999,
    });
    expect(balanced(w)).toBe(0);
    expect(w[1]).toMatchObject({ subLedgerKind: 'invoice', subLedgerId: 'i1' });
  });
});

describe('gstCreditNoteDeadline', () => {
  it('is 30 November after the end of the invoice financial year', () => {
    expect(gstCreditNoteDeadline('2026-04-01')).toBe('2027-11-30');
    expect(gstCreditNoteDeadline('2027-03-31')).toBe('2027-11-30');
    expect(gstCreditNoteDeadline('2027-01-15', 1)).toBe('2027-11-30');
  });
});

describe('creditNoteGstr1Table', () => {
  it('B2B, exports and large B2C go to 9B; small B2C stays in 7', () => {
    expect(creditNoteGstr1Table('4A')).toBe('9B');
    expect(creditNoteGstr1Table('6A')).toBe('9B');
    expect(creditNoteGstr1Table('5A')).toBe('9B');
    expect(creditNoteGstr1Table('7')).toBe('7');
    expect(creditNoteGstr1Table(null)).toBeNull();
  });
});
