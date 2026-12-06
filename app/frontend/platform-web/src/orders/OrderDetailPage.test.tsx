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
  orderNumber: 'ORD-1',
  channel: 'manual',
  channelOrderId: null,
  status: 'new',
  paymentMode: 'cod',
  currency: 'INR',
  subtotalAmount: '500.00',
  shippingAmount: '60.00',
  discountAmount: '0.00',
  taxAmount: '90.00',
  totalAmount: '650.00',
  codAmount: '650.00',
  customerName: 'Asha Verma',
  customerPhone: '9876543210',
  customerEmail: null,
  shippingAddress: { line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' },
  orderedAt: '2026-12-06T10:00:00.000Z',
  cancelledAt: null,
  cancellationReason: null,
  notes: null,
  lines: [
    {
      id: 'l-1',
      lineNumber: 1,
      sku: 'MUG-1',
      name: 'Mug',
      hsnCode: null,
      quantity: 2,
      unitPrice: '250.00',
      discountAmount: '0.00',
      taxRate: '18.00',
      taxAmount: '90.00',
      lineTotal: '590.00',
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
  });

  it('cancels with a reason', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(order);
    vi.mocked(api.cancelOrder).mockResolvedValue({
      ...order,
      status: 'cancelled',
      cancellationReason: 'customer request',
      lines: undefined,
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const confirm = screen.getByRole('button', { name: 'Confirm cancel' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for cancelling'), {
      target: { value: 'customer request' },
    });
    fireEvent.click(confirm);
    expect(await screen.findByText(/customer request/)).toBeInTheDocument();
    expect(api.cancelOrder).toHaveBeenCalledWith('o-1', 'customer request');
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
