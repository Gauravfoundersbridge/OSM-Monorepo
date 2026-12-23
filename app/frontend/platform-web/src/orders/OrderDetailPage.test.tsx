import { fireEvent, render, screen, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { OrderDetailPage } from './OrderDetailPage';
import * as api from './api';
import { OrderDetail } from './types';

vi.mock('../shipments/api', () => ({
  listShipments: vi.fn(() =>
    Promise.resolve({ items: [], nextCursor: null, total: 0, facets: {} }),
  ),
}));

vi.mock('../returns/api', () => ({
  listOrderReturns: vi.fn(() =>
    Promise.resolve([
      {
        id: 'r-1',
        returnNo: 'RET-100001',
        requestedAt: '2026-12-10T10:00:00.000Z',
        reasonCode: 'size',
        reasonLabel: 'Size or fit',
        unitCount: 1,
        status: 'requested',
        reverseAwb: null,
        refundAmountPaise: null,
        refundProposalPaise: 25000,
        refundStatus: null,
      },
    ]),
  ),
  listOrderRefunds: vi.fn(() => Promise.resolve([])),
  checkReturnPolicy: vi.fn(() => new Promise(() => undefined)),
}));

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getOrder: vi.fn(),
  runOrderAction: vi.fn(),
  updateOrder: vi.fn(),
  getReasons: vi.fn(() =>
    Promise.resolve({
      cancel: [{ code: 'customer_request', label: 'Customer asked to cancel' }],
      hold: [{ code: 'address_verification', label: 'Address needs verification' }],
    }),
  ),
  listNotes: vi.fn(() => Promise.resolve([])),
  addNote: vi.fn(),
  getTimeline: vi.fn(() =>
    Promise.resolve([
      {
        at: '2026-12-06T11:00:00.000Z',
        kind: 'status',
        title: 'Received → Confirmed',
        by: 'Riya',
        source: 'user',
      },
      { at: '2026-12-06T10:00:00.000Z', kind: 'event', title: 'Order created', source: 'manual' },
    ]),
  ),
  listLocations: vi.fn(() => Promise.resolve([])),
}));

const order: OrderDetail = {
  id: 'o-1',
  orderNo: 'ORD-1',
  channel: 'manual',
  channelOrderId: null,
  source: 'manual',
  status: 'received',
  orderDate: '2026-12-06T10:00:00.000Z',
  paymentMode: 'cod',
  paymentStatus: 'pending',
  currency: 'INR',
  subtotalPaise: 50000,
  discountPaise: 0,
  shippingChargedPaise: 6000,
  codChargePaise: 0,
  giftwrapPaise: 0,
  taxPaise: 9000,
  totalPaise: 65000,
  paidPaise: 0,
  codToCollectPaise: 65000,
  customerName: 'Asha Verma',
  customerPhone: '9876543210',
  customerEmail: null,
  shippingAddress: { line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' },
  priority: false,
  isB2b: false,
  isGift: false,
  tags: [],
  exceptions: [],
  cancelledAt: null,
  cancelReasonCode: null,
  cancelNote: null,
  notes: null,
  version: 1,
  lines: [
    {
      id: 'l-1',
      lineNo: 1,
      sku: 'MUG-1',
      titleSnapshot: 'Mug',
      hsnCode: null,
      status: 'open',
      qtyOrdered: 2,
      qtyCancelled: 0,
      qtyShipped: 0,
      qtyDelivered: 0,
      qtyReturned: 0,
      unitPricePaise: 25000,
      discountPaise: 0,
      taxRate: '18.00',
      taxPaise: 9000,
      lineTotalPaise: 59000,
    },
  ],
  actions: [
    { action: 'confirm', label: 'Confirm', enabled: true },
    { action: 'hold', label: 'Hold', enabled: true },
    {
      action: 'release',
      label: 'Release',
      enabled: false,
      reason: 'Only held orders can be released',
    },
    { action: 'cancel', label: 'Cancel', enabled: true },
    { action: 'allocate', label: 'Allocate', enabled: true },
  ],
  activeHold: null,
};

function renderPage(path = '/orders/o-1') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/orders/:id" element={<OrderDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const conflict = () =>
  new AxiosError('Conflict', '409', undefined, undefined, {
    status: 409,
    statusText: 'Conflict',
    data: { exceptionMessage: 'version mismatch' },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe('OrderDetailPage', () => {
  it('shows the order with its items and totals', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Order ORD-1' })).toBeInTheDocument();
    expect(screen.getByText('MUG-1')).toBeInTheDocument();
    expect(screen.getByText('Collect on delivery')).toBeInTheDocument();
    expect(screen.getAllByText('₹650.00').length).toBeGreaterThan(0);
  });

  it('shows the record tabs from the spec', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    renderPage();
    const tabs = await screen.findByRole('tablist', { name: 'Order record' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual([
      'Overview',
      'Customer',
      'Payments',
      'Risk',
      'Allocation',
      'Shipments',
      'Invoices',
      'Returns',
      'Refunds',
      'Timeline',
      'Notes',
      'Audit',
    ]);
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Shipments' }));
    expect(await screen.findByText('No shipments yet')).toBeInTheDocument();
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Timeline' }));
    expect(await screen.findByText('Received → Confirmed')).toBeInTheDocument();
  });

  it('builds the action bar from actions and explains disabled ones', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    renderPage();
    const bar = await screen.findByLabelText('Order actions');
    const release = within(bar).getByRole('button', { name: 'Release' });
    expect(release).toBeDisabled();
    expect(release).toHaveAttribute('title', 'Only held orders can be released');
    expect(within(bar).getByRole('button', { name: 'Confirm' })).toBeEnabled();
    // Phase 5: Allocate opens the allocation panel when the machine allows it.
    expect(within(bar).getByRole('button', { name: 'Allocate' })).toBeInTheDocument();
  });

  it('offers Create return on delivered orders and lists the order returns', async () => {
    vi.mocked(api.getOrder).mockResolvedValue({ ...order, status: 'delivered', actions: [] });
    renderPage();
    const bar = await screen.findByLabelText('Order actions');
    const create = within(bar).getByRole('button', { name: 'Create return' });
    expect(create).toBeEnabled();
    expect(within(bar).getByRole('button', { name: 'Issue refund' })).toBeEnabled();
    fireEvent.click(create);
    expect(
      await screen.findByRole('dialog', { name: 'Create return — ORD-1' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Returns' }));
    expect(await screen.findByText('RET-100001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Refunds' }));
    expect(await screen.findByText('No refunds on this order')).toBeInTheDocument();
  });

  it('keeps Create return disabled before delivery', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    renderPage();
    const bar = await screen.findByLabelText('Order actions');
    expect(within(bar).getByRole('button', { name: 'Create return' })).toBeDisabled();
  });

  it('cancels with a reason', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    vi.mocked(api.runOrderAction).mockResolvedValue({
      ...order,
      status: 'cancelled',
      cancelReasonCode: 'customer_request',
      cancelNote: 'called support',
      lines: undefined,
      actions: order.actions?.map((a) => ({ ...a, enabled: false, reason: 'Order is cancelled' })),
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel order ORD-1' });
    const confirm = within(dialog).getByRole('button', { name: 'Confirm cancel' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'customer_request' },
    });
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), {
      target: { value: 'called support' },
    });
    fireEvent.click(confirm);
    expect(
      await screen.findByText(/— Customer asked to cancel \(called support\)/),
    ).toBeInTheDocument();
    expect(api.runOrderAction).toHaveBeenCalledWith('o-1', 'cancel', {
      reasonCode: 'customer_request',
      note: 'called support',
      version: 1,
    });
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeDisabled();
    expect(screen.getByText('MUG-1')).toBeInTheDocument();
  });

  it('says the order changed meanwhile when an edit hits a version conflict', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    vi.mocked(api.updateOrder).mockRejectedValue(conflict());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = screen.getByRole('form', { name: 'Edit order' });
    fireEvent.click(within(form).getByLabelText('Priority order'));
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'changed by someone else meanwhile',
    );
    expect(api.updateOrder).toHaveBeenCalledWith(
      'o-1',
      1,
      expect.objectContaining({ priority: true }),
    );
    expect(within(form).getByRole('button', { name: 'Reload order' })).toBeInTheDocument();
  });

  it('disables editing once shipped', async () => {
    vi.mocked(api.getOrder).mockResolvedValue({ ...order, status: 'shipped' });
    renderPage();
    await screen.findByRole('heading', { name: 'Order ORD-1' });
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  });
});
