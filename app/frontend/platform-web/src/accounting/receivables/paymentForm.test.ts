import { Invoice } from '../invoices/invoiceTypes';
import { Account } from '../types';
import {
  allocationsFrom,
  autoAllocate,
  blankPayment,
  moneyAccounts,
  openInvoices,
  paymentInput,
} from './paymentForm';

const inv = (id: string, due: string, balance: number, date = due) =>
  ({
    id,
    invoiceNo: `INV/26-27/${id}`,
    invoiceDate: date,
    dueDate: due,
    status: 'posted',
    totalPaise: balance,
    balancePaise: balance,
  }) as Invoice;

describe('autoAllocate', () => {
  it('oldest due first, then invoice date, as the service does', () => {
    const open = [
      inv('3', '2026-12-30', 500),
      inv('1', '2026-12-01', 1000),
      inv('2', '2026-12-01', 300, '2026-11-01'),
    ];
    expect(autoAllocate(open, 1200)).toEqual({ '2': 300, '1': 900 });
  });
});

describe('openInvoices and moneyAccounts', () => {
  it('keeps posted invoices with a balance, and active bank or cash accounts', () => {
    expect(
      openInvoices([
        inv('1', '2026-12-01', 10),
        { ...inv('2', '2026-12-01', 0) },
        { ...inv('3', '2026-12-01', 10), status: 'draft' } as Invoice,
      ]).map((i) => i.id),
    ).toEqual(['1']);
    const accounts = [
      { id: 'b', isBank: true, accountType: 'bank', isActive: true },
      { id: 'c', isBank: false, accountType: 'cash', isActive: true },
      { id: 's', isBank: false, accountType: 'income', isActive: true },
      { id: 'x', isBank: true, accountType: 'bank', isActive: false },
    ] as Account[];
    expect(moneyAccounts(accounts).map((a) => a.id)).toEqual(['b', 'c']);
  });
});

describe('paymentInput', () => {
  const open = [inv('1', '2026-12-01', 59_000_00), inv('2', '2026-12-10', 59_000_00)];
  const form = {
    ...blankPayment('2026-12-10', 'c1'),
    depositAccountId: 'bank',
    amount: '80000',
    bankCharges: '50',
    tds: '1000',
    allocations: { '1': '59000', '2': '22000' },
  };

  it('builds the payment with TDS counted as paid and the bank getting amount − charges', () => {
    const { input, summary, problems } = paymentInput(form, open);
    expect(problems).toEqual([]);
    expect(input).toMatchObject({
      amountPaise: 80_000_00,
      bankChargesPaise: 50_00,
      tdsPaise: 1_000_00,
      allocations: [
        { invoiceId: '1', amountPaise: 59_000_00 },
        { invoiceId: '2', amountPaise: 22_000_00 },
      ],
    });
    expect(summary).toEqual({
      creditPaise: 81_000_00,
      appliedPaise: 81_000_00,
      excessPaise: 0,
      depositPaise: 79_950_00,
    });
  });

  it('lists every problem', () => {
    const { input, problems } = paymentInput(
      {
        ...form,
        customerId: '',
        mode: 'cheque',
        depositAccountId: '',
        amount: '10',
        bankCharges: '20',
        tds: 'x',
        allocations: { '1': '60000' },
      },
      open,
    );
    expect(input).toBeNull();
    expect(problems).toEqual([
      'Choose a customer',
      'TDS must be rupees with up to 2 decimals',
      'Bank charges are more than the amount',
      'Choose the account the money went into',
      'Enter the cheque number',
      'INV/26-27/1: more than its balance of ₹59,000.00',
    ]);
  });

  it('extra money is an advance', () => {
    const { summary } = paymentInput({ ...form, tds: '', allocations: { '1': '59000' } }, open);
    expect(summary.excessPaise).toBe(21_000_00);
  });
});

describe('allocationsFrom', () => {
  it('refuses more than available and empty input', () => {
    const open = [inv('1', '2026-12-01', 1000_00)];
    expect(allocationsFrom({ '1': '500' }, open, 400_00).problems).toEqual([
      '₹500.00 is more than the ₹400.00 available',
    ]);
    expect(allocationsFrom({}, open, 400_00).problems).toEqual([
      'Enter an amount against an invoice',
    ]);
    expect(allocationsFrom({ '1': '300' }, open, 400_00)).toEqual({
      allocations: [{ invoiceId: '1', amountPaise: 300_00 }],
      problems: [],
      totalPaise: 300_00,
    });
  });
});
