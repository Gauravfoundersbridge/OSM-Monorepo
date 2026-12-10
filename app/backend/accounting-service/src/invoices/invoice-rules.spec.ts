import {
  displayStatus,
  dueDateFrom,
  invoiceJournalLines,
  invoiceTreatment,
  lineGross,
  spreadDiscount,
} from './invoice-rules';

describe('invoice rules', () => {
  it('maps the customer’s GST treatment to the invoice treatment', () => {
    expect(invoiceTreatment('registered')).toBe('b2b');
    expect(invoiceTreatment('composition')).toBe('b2b');
    expect(invoiceTreatment('consumer')).toBe('b2c');
    expect(invoiceTreatment('unregistered')).toBe('b2c');
    expect(invoiceTreatment('overseas')).toBe('export_under_lut');
    expect(invoiceTreatment('overseas', { withPayment: true })).toBe('export_with_payment');
    expect(invoiceTreatment('sez')).toBe('sez_without_payment');
    expect(invoiceTreatment('deemed_export')).toBe('deemed_export');
  });

  it('due date from payment terms, across months and years', () => {
    expect(dueDateFrom('2026-12-10', 30)).toBe('2027-01-09');
    expect(dueDateFrom('2027-02-15', 15)).toBe('2027-03-02');
    expect(dueDateFrom('2026-12-10', null)).toBe('2026-12-10');
  });

  it('quantity × price in paise', () => {
    expect(lineGross(3, 49900)).toBe(149700);
    expect(lineGross(1.5, 33333)).toBe(50000); // 49999.5 → 50000
  });

  it('spreads an overall discount by value, adding up exactly', () => {
    expect(spreadDiscount([10000, 20000, 30000], 6000)).toEqual([1000, 2000, 3000]);
    const parts = spreadDiscount([3333, 3333, 3334], 1000);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(parts).toEqual([333, 333, 334]);
    expect(spreadDiscount([100, 0], 0)).toEqual([0, 0]);
    expect(spreadDiscount([0, 0], 50)).toEqual([0, 0]);
  });

  it('status from posting, balance and due date', () => {
    const inv = {
      status: 'posted' as const,
      totalPaise: 1000,
      balancePaise: 1000,
      dueDate: '2026-12-31',
    };
    expect(displayStatus(inv, '2026-12-10')).toBe('unpaid');
    expect(displayStatus(inv, '2027-01-01')).toBe('overdue');
    expect(displayStatus({ ...inv, balancePaise: 400 }, '2026-12-10')).toBe('partially_paid');
    expect(displayStatus({ ...inv, balancePaise: 0 }, '2027-01-01')).toBe('paid');
    expect(displayStatus({ ...inv, status: 'draft' }, '2026-12-10')).toBe('draft');
    expect(displayStatus({ ...inv, status: 'void' }, '2026-12-10')).toBe('void');
  });

  it('journal: receivable as an open item, income by account and tax, tax lines; balanced', () => {
    const lines = invoiceJournalLines({
      invoiceId: 'inv',
      customerId: 'cust',
      gstRegistrationId: 'reg',
      receivableAccountId: 'ar',
      totalPaise: 118000,
      income: [
        { accountId: 'sales', taxablePaise: 60000, taxCode: 'GST18' },
        { accountId: 'sales', taxablePaise: 40000, taxCode: 'GST18' },
      ],
      tax: [
        { accountId: 'cgst', debitPaise: 0, creditPaise: 9000, head: 'cgst' },
        { accountId: 'sgst', debitPaise: 0, creditPaise: 9000, head: 'sgst' },
      ],
    });
    expect(lines[0]).toMatchObject({
      accountId: 'ar',
      debitPaise: 118000,
      subLedgerKind: 'invoice',
      subLedgerId: 'inv',
      partyId: 'cust',
    });
    expect(lines.slice(1).map((l) => [l.accountId, l.creditPaise])).toEqual([
      ['sales', 100000],
      ['cgst', 9000],
      ['sgst', 9000],
    ]);
    const dr = lines.reduce((t, l) => t + l.debitPaise, 0);
    const cr = lines.reduce((t, l) => t + l.creditPaise, 0);
    expect(dr).toBe(cr);
  });
});
