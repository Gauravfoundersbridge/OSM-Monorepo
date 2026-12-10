import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { vi } from 'vitest';
import * as accountingApi from '../../api';
import * as contactsApi from '../../contacts/contactsApi';
import { Contact } from '../../contacts/contactTypes';
import { renderWithEntity } from '../../test/renderWithEntity';
import { Account } from '../../types';
import * as api from '../purchasesApi';
import { Bill, BillView, PaymentRunView, PurchaseOrderView } from '../purchaseTypes';
import { BillDetailPage } from './BillDetailPage';
import { BillsPage } from './BillsPage';
import { PaymentMadeFormPage } from './PaymentMadeFormPage';
import { PaymentRunDetailPage } from './PaymentRunDetailPage';
import { PurchaseOrderDetailPage } from './PurchaseOrderDetailPage';

vi.mock('../purchasesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../purchasesApi')>()),
  listBills: vi.fn(),
  getBill: vi.fn(),
  postBill: vi.fn(),
  vendorCreditsAvailable: vi.fn(),
  createPaymentMade: vi.fn(),
  getPurchaseOrder: vi.fn(),
  receivePurchaseOrder: vi.fn(),
  getPaymentRun: vi.fn(),
  payPaymentRun: vi.fn(),
}));
vi.mock('../../contacts/contactsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contacts/contactsApi')>()),
  listContacts: vi.fn(),
}));
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api')>()),
  listAccounts: vi.fn(),
}));

const packaging = { id: 'v1', displayName: 'Packwell Industries', isActive: true } as Contact;
const doc = {
  vendorId: 'v1',
  vendorName: 'Packwell Industries',
  gstTreatment: 'b2b',
  placeOfSupply: '27',
  vendorGstin: '27AABCP1234K1Z5',
  reverseCharge: false,
  subtotalPaise: 12_000_00,
  discountPaise: 0,
  overallDiscountPaise: 0,
  taxablePaise: 12_000_00,
  cgstPaise: 1_080_00,
  sgstPaise: 1_080_00,
  igstPaise: 0,
  cessPaise: 0,
  roundOffPaise: 0,
  totalPaise: 14_160_00,
  version: 1,
};
const bill = (over: Partial<BillView> = {}): BillView =>
  ({
    ...doc,
    id: 'b1',
    billNo: 'PK-91',
    billDate: '2026-11-06',
    dueDate: '2026-12-06',
    status: 'posted',
    displayStatus: 'open',
    tdsSection: null,
    tdsPaise: 0,
    payablePaise: 14_160_00,
    appliedPaise: 0,
    balancePaise: 14_160_00,
    matchStatus: 'not_applicable',
    lines: [],
    applications: [],
    receiveMatches: [],
    landedCost: [],
    issues: [],
    ...over,
  }) as BillView;
const refusal = (errors: string[]) =>
  new AxiosError('422', '422', undefined, undefined, {
    status: 422,
    data: { errors },
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

beforeEach(() => {
  vi.mocked(contactsApi.listContacts).mockResolvedValue({
    items: [packaging],
    total: 1,
    page: 1,
    pageSize: 500,
  });
  vi.mocked(accountingApi.listAccounts).mockResolvedValue([
    {
      id: 'bank',
      code: '1100',
      name: 'HDFC Current',
      isBank: true,
      accountType: 'bank',
      isActive: true,
    },
  ] as Account[]);
  vi.mocked(api.vendorCreditsAvailable).mockResolvedValue({
    payments: [],
    vendorCredits: [],
    totalPaise: 0,
  });
});

describe('B4 purchase screens', () => {
  it('bills list shows what we owe and the status tabs', async () => {
    vi.mocked(api.listBills).mockResolvedValue({
      items: [bill()],
      total: 1,
      page: 1,
      pageSize: 50,
      counts: { all: 1, draft: 0, open: 1, overdue: 0, partially_paid: 0, paid: 0, void: 0 },
      outstandingPaise: 14_160_00,
    });
    renderWithEntity(<BillsPage />);
    expect(await screen.findByText('PK-91')).toBeInTheDocument();
    expect(screen.getByText('₹14,160.00', { selector: 'strong' })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('MSME vendors only'));
    await waitFor(() =>
      expect(api.listBills).toHaveBeenLastCalledWith(
        'ent-1',
        expect.objectContaining({ msme: 'true' }),
      ),
    );
  });

  it('a bill that does not match its order can be posted accepting the differences, with a note', async () => {
    vi.mocked(api.getBill).mockResolvedValue(
      bill({
        status: 'draft',
        displayStatus: 'draft',
        purchaseOrderId: 'po1',
        purchaseOrderNo: 'PO/26-27/00001',
      }),
    );
    vi.mocked(api.postBill)
      .mockRejectedValueOnce(
        refusal([
          'Line 1 (Amber bottle 30 ml): rate ₹21.00 is above the order rate ₹20.00',
          'Correct the bill, or post it accepting the differences (with a note)',
        ]),
      )
      .mockResolvedValueOnce(
        bill({ matchStatus: 'variance_accepted', matchNote: 'Freight hike agreed' }),
      );
    renderWithEntity(<BillDetailPage />, { path: '/:id', route: '/b1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Post' }));
    expect(await screen.findByText(/does not match the purchase order/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Post accepting differences' }));
    const dialog = screen.getByRole('dialog', { name: 'Post accepting differences' });
    expect(within(dialog).getByText(/rate ₹21.00 is above/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Note*'), {
      target: { value: 'Freight hike agreed' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Post bill' }));
    await waitFor(() =>
      expect(api.postBill).toHaveBeenLastCalledWith('b1', { varianceNote: 'Freight hike agreed' }),
    );
    expect(await screen.findByText('Differences accepted')).toBeInTheDocument();
  });

  it('"Record payment" from a bill pays that bill in full', async () => {
    vi.mocked(api.listBills).mockResolvedValue({
      items: [bill() as Bill],
      total: 1,
      page: 1,
      pageSize: 500,
      counts: { all: 1, draft: 0, open: 1, overdue: 0, partially_paid: 0, paid: 0, void: 0 },
      outstandingPaise: 14_160_00,
    });
    vi.mocked(api.createPaymentMade).mockResolvedValue({ id: 'pm1' } as never);
    renderWithEntity(<PaymentMadeFormPage />, { route: '/?vendorId=v1&billId=b1' });
    await waitFor(() => expect(screen.getByLabelText('Amount paid ₹*')).toHaveValue('14160'));
    expect(screen.getByLabelText('Payment for PK-91')).toHaveValue('14160');
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() =>
      expect(api.createPaymentMade).toHaveBeenCalledWith(
        'ent-1',
        expect.objectContaining({
          vendorId: 'v1',
          amountPaise: 14_160_00,
          paidThroughAccountId: 'bank',
          allocations: [{ billId: 'b1', amountPaise: 14_160_00 }],
        }),
      ),
    );
    expect(await screen.findByText('navigated away')).toBeInTheDocument();
  });

  it('receiving goods on an order starts with what is left to receive', async () => {
    vi.mocked(api.getPurchaseOrder).mockResolvedValue({
      ...doc,
      id: 'po1',
      poNo: 'PO/26-27/00001',
      poDate: '2026-11-01',
      status: 'issued',
      displayStatus: 'partially_received',
      actions: ['receive', 'bill', 'close'],
      receives: [],
      bills: [],
      issues: [],
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          itemId: 'i1',
          description: 'Amber bottle 30 ml',
          isService: false,
          quantity: 1000,
          receivedQuantity: 600,
          billedQuantity: 0,
          unitPricePaise: 20_00,
          taxablePaise: 20_000_00,
          amountPaise: 23_600_00,
        },
      ],
    } as unknown as PurchaseOrderView);
    vi.mocked(api.receivePurchaseOrder).mockResolvedValue({ id: 'r2' } as never);
    renderWithEntity(<PurchaseOrderDetailPage />, { path: '/:id', route: '/po1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Receive goods' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Quantity for line 1')).toHaveValue('400');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record goods received' }));
    await waitFor(() =>
      expect(api.receivePurchaseOrder).toHaveBeenCalledWith(
        'po1',
        expect.objectContaining({ lines: [{ lineId: 'l1', quantity: 400 }] }),
      ),
    );
  });

  it('a payment run lists missing bank details and is marked paid', async () => {
    const run = {
      id: 'run1',
      runNo: 'PRUN/26-27/00001',
      paymentDate: '2026-12-10',
      status: 'approved',
      totalPaise: 14_160_00,
      createdBy: 'maker',
      approvedBy: 'checker',
      approvedAt: '2026-12-10T05:00:00Z',
      vendors: 1,
      problems: ['Packwell Industries: no bank account number or IFSC'],
      items: [
        {
          id: 'it1',
          billId: 'b1',
          vendorId: 'v1',
          vendorName: 'Packwell Industries',
          billNo: 'PK-91',
          dueDate: '2026-12-06',
          balancePaise: 14_160_00,
          amountPaise: 14_160_00,
          paymentId: null,
          paymentNo: null,
        },
      ],
    } as unknown as PaymentRunView;
    vi.mocked(api.getPaymentRun).mockResolvedValue(run);
    vi.mocked(api.payPaymentRun).mockResolvedValue({ ...run, status: 'paid' });
    renderWithEntity(<PaymentRunDetailPage />, { path: '/:id', route: '/run1' });
    expect(await screen.findByText(/no bank account number or IFSC/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as paid' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Bank batch reference'), {
      target: { value: 'HDFC-B-77' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Record 1 payment/ }));
    await waitFor(() =>
      expect(api.payPaymentRun).toHaveBeenCalledWith('run1', {
        date: '2026-12-10',
        referenceNo: 'HDFC-B-77',
      }),
    );
    expect(await screen.findByText('Paid')).toBeInTheDocument();
  });
});
