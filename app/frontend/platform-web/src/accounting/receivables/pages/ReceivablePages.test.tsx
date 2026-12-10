import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import * as accountingApi from '../../api';
import * as contactsApi from '../../contacts/contactsApi';
import { Contact } from '../../contacts/contactTypes';
import * as invoicesApi from '../../invoices/invoicesApi';
import { Invoice, InvoiceView } from '../../invoices/invoiceTypes';
import { InvoiceDetailPage } from '../../invoices/pages/InvoiceDetailPage';
import { renderWithEntity } from '../../test/renderWithEntity';
import { Account } from '../../types';
import * as api from '../receivablesApi';
import { PaymentView } from '../receivableTypes';
import { PaymentDetailPage } from './PaymentDetailPage';
import { PaymentFormPage } from './PaymentFormPage';

vi.mock('../receivablesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../receivablesApi')>()),
  createPayment: vi.fn(),
  getPayment: vi.fn(),
  applyPayment: vi.fn(),
  customerCredits: vi.fn(),
  writeOffInvoice: vi.fn(),
}));
vi.mock('../../invoices/invoicesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../invoices/invoicesApi')>()),
  listInvoices: vi.fn(),
  getInvoice: vi.fn(),
}));
vi.mock('../../contacts/contactsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contacts/contactsApi')>()),
  listContacts: vi.fn(),
}));
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api')>()),
  listAccounts: vi.fn(),
}));

const nykaa = { id: 'c1', displayName: 'Nykaa Retail', isActive: true } as Contact;
const invoice = (id: string, no: string, date: string, balance: number): Invoice =>
  ({
    id,
    invoiceNo: no,
    invoiceDate: date,
    dueDate: date,
    status: 'posted',
    displayStatus: 'unpaid',
    customerId: 'c1',
    customerName: 'Nykaa Retail',
    totalPaise: balance,
    balancePaise: balance,
  }) as Invoice;
const inv1 = invoice('inv1', 'INV/26-27/00001', '2026-11-02', 59_000_00);
const inv2 = invoice('inv2', 'INV/26-27/00002', '2026-11-10', 59_000_00);
const payment = {
  id: 'p1',
  paymentNo: 'RCPT/26-27/00001',
  paymentDate: '2026-11-25',
  status: 'posted',
  mode: 'upi',
  customerId: 'c1',
  customerName: 'Nykaa Retail',
  amountPaise: 50_000_00,
  bankChargesPaise: 0,
  tdsPaise: 0,
  appliedPaise: 37_000_00,
  refundedPaise: 0,
  unappliedPaise: 13_000_00,
  depositAccountName: '1100 Bank accounts',
  journalId: 'j1',
  journalNo: 'JV/26-27/000009',
  applications: [],
} as unknown as PaymentView;

beforeEach(() => {
  vi.mocked(contactsApi.listContacts).mockResolvedValue({
    items: [nykaa],
    total: 1,
    page: 1,
    pageSize: 500,
  });
  vi.mocked(accountingApi.listAccounts).mockResolvedValue([
    {
      id: 'bank',
      code: '1100',
      name: 'Bank accounts',
      isBank: true,
      accountType: 'bank',
      isActive: true,
    },
    {
      id: 'sales',
      code: '4000',
      name: 'Sales',
      isBank: false,
      accountType: 'income',
      isActive: true,
    },
  ] as Account[]);
  vi.mocked(invoicesApi.listInvoices).mockResolvedValue({
    items: [inv2, inv1],
    total: 2,
    page: 1,
    pageSize: 500,
    counts: {} as never,
  });
  vi.mocked(api.customerCredits).mockResolvedValue({
    payments: [],
    creditNotes: [],
    totalPaise: 0,
  });
  vi.mocked(api.createPayment).mockReset().mockResolvedValue(payment);
  vi.mocked(api.applyPayment).mockReset().mockResolvedValue(payment);
  vi.mocked(api.getPayment).mockResolvedValue(payment);
});

describe('Record payment', () => {
  it('spreads the amount oldest first, keeps the rest as advance, and saves', async () => {
    renderWithEntity(<PaymentFormPage />);
    fireEvent.change(await screen.findByRole('combobox', { name: /^Customer\*/ }), {
      target: { value: 'c1' },
    });
    expect(await screen.findByLabelText('Payment for INV/26-27/00001')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Payment date*'), { target: { value: '2026-11-25' } });
    fireEvent.change(screen.getByLabelText('Amount received ₹*'), {
      target: { value: '70000' },
    });
    expect(screen.getByLabelText('Payment for INV/26-27/00001')).toHaveValue('59000');
    expect(screen.getByLabelText('Payment for INV/26-27/00002')).toHaveValue('11000');
    // Only the first invoice paid by hand: the rest becomes an advance.
    fireEvent.change(screen.getByLabelText('Payment for INV/26-27/00002'), {
      target: { value: '' },
    });
    const summary = screen.getByRole('region', { name: 'Payment summary' });
    expect(within(summary).getByText('₹11,000.00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(api.createPayment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createPayment).mock.calls[0][1]).toMatchObject({
      customerId: 'c1',
      paymentDate: '2026-11-25',
      depositAccountId: 'bank',
      amountPaise: 70_000_00,
      allocations: [{ invoiceId: 'inv1', amountPaise: 59_000_00 }],
    });
    expect(await screen.findByText('navigated away')).toBeInTheDocument();
  });

  it('from an invoice: starts with its balance on that invoice', async () => {
    renderWithEntity(<PaymentFormPage />, {
      path: '/new',
      route: '/new?customerId=c1&invoiceId=inv2',
    });
    await waitFor(() => expect(screen.getByLabelText('Amount received ₹*')).toHaveValue('59000'));
    expect(screen.getByLabelText('Payment for INV/26-27/00002')).toHaveValue('59000');
    expect(screen.getByLabelText('Payment for INV/26-27/00001')).toHaveValue('');
  });
});

describe('Payment view', () => {
  it('applies the advance to invoices oldest first', async () => {
    renderWithEntity(<PaymentDetailPage />, { path: '/:id', route: '/p1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Apply to invoices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply RCPT/26-27/00001' });
    await within(dialog).findByLabelText('Payment for INV/26-27/00001');
    fireEvent.click(within(dialog).getByRole('button', { name: 'fill oldest first' }));
    expect(within(dialog).getByLabelText('Payment for INV/26-27/00001')).toHaveValue('13000');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply ₹13,000.00/ }));
    await waitFor(() => expect(api.applyPayment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.applyPayment).mock.calls[0].slice(0, 2)).toEqual([
      'p1',
      [{ invoiceId: 'inv1', amountPaise: 13_000_00 }],
    ]);
  });
});

describe('Invoice view (B3c)', () => {
  it('offers record payment and credit note, and writes off the balance', async () => {
    const posted = {
      ...inv1,
      lines: [],
      issues: [],
      applications: [],
      gstTreatment: 'b2b',
      placeOfSupply: '07',
      subtotalPaise: 50_000_00,
      discountPaise: 0,
      overallDiscountPaise: 0,
      taxablePaise: 50_000_00,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 9_000_00,
      cessPaise: 0,
      roundOffPaise: 0,
    } as unknown as InvoiceView;
    vi.mocked(invoicesApi.getInvoice).mockResolvedValue(posted);
    vi.mocked(api.customerCredits).mockResolvedValue({
      payments: [
        {
          id: 'p1',
          paymentNo: 'RCPT/26-27/00001',
          paymentDate: '2026-11-25',
          unappliedPaise: 13_000_00,
        },
      ],
      creditNotes: [],
      totalPaise: 13_000_00,
    });
    vi.mocked(api.writeOffInvoice).mockResolvedValue({
      ...posted,
      balancePaise: 0,
      displayStatus: 'paid',
    });
    renderWithEntity(<InvoiceDetailPage />, { path: '/:id', route: '/inv1' });
    expect(await screen.findByRole('link', { name: 'Record payment' })).toHaveAttribute(
      'href',
      '/accounting/payments-received/new?customerId=c1&invoiceId=inv1',
    );
    expect(screen.getByRole('link', { name: 'Create credit note' })).toHaveAttribute(
      'href',
      '/accounting/credit-notes/new?invoiceId=inv1',
    );
    expect(await screen.findByText(/has ₹13,000.00 of unused credit/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Write off' }));
    const dialog = await screen.findByRole('dialog', { name: 'Write off INV/26-27/00001' });
    fireEvent.change(within(dialog).getByLabelText('Reason*'), {
      target: { value: 'Customer closed' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Write off ₹59,000.00' }));
    await waitFor(() => expect(api.writeOffInvoice).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.writeOffInvoice).mock.calls[0][0]).toBe('inv1');
    expect(vi.mocked(api.writeOffInvoice).mock.calls[0][2]).toBe('Customer closed');
    expect(await screen.findByText('Paid')).toBeInTheDocument();
  });
});
