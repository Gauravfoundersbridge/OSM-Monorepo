import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { OrderDetailPage } from './OrderDetailPage';
import * as api from './api';
import { Order } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getOrder: vi.fn(),
  cancelOrder: vi.fn(),
}));

const order: Order = {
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
};

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/orders/o-1']}>
      <Routes>
        <Route path="/orders/:id" element={<OrderDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('OrderDetailPage', () => {
  it('shows the order with its items and totals', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Order ORD-1' })).toBeInTheDocument();
    expect(screen.getByText('MUG-1')).toBeInTheDocument();
    expect(screen.getByText('Collect on delivery')).toBeInTheDocument();
    expect(screen.getAllByText('₹650.00').length).toBeGreaterThan(0);
  });

  it('cancels with a reason', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    vi.mocked(api.cancelOrder).mockResolvedValue({
      ...order,
      status: 'cancelled',
      cancelReasonCode: 'customer_request',
      cancelNote: 'called support',
      lines: undefined,
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const confirm = screen.getByRole('button', { name: 'Confirm cancel' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for cancelling'), {
      target: { value: 'customer_request' },
    });
    fireEvent.change(screen.getByLabelText('Note (optional)'), {
      target: { value: 'called support' },
    });
    fireEvent.click(confirm);
    expect(
      await screen.findByText(/— Customer asked to cancel \(called support\)/),
    ).toBeInTheDocument();
    expect(api.cancelOrder).toHaveBeenCalledWith('o-1', 'customer_request', 'called support');
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    expect(screen.getByText('MUG-1')).toBeInTheDocument();
  });

  it('hides cancel for shipped orders', async () => {
    vi.mocked(api.getOrder).mockResolvedValue({ ...order, status: 'shipped' });
    renderPage();
    await screen.findByRole('heading', { name: 'Order ORD-1' });
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });
});
