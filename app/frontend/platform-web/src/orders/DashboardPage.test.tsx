import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { DashboardPage } from './DashboardPage';
import * as api from './api';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getOrderStats: vi.fn(),
  listOrders: vi.fn(),
}));

describe('DashboardPage', () => {
  it('shows live KPIs, status breakdown and recent orders', async () => {
    vi.mocked(api.getOrderStats).mockResolvedValue({
      totalOrders: 3,
      byStatus: { new: 2, cancelled: 1 },
      byPaymentMode: { cod: 2, prepaid: 1 },
      bookedValue: '1500.00',
      codPendingValue: '900.00',
      averageOrderValue: '750.00',
      ordersToday: 1,
      daily: [
        { date: '2026-12-05', orders: 2, value: '900.00' },
        { date: '2026-12-06', orders: 1, value: '600.00' },
      ],
    });
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [
        {
          id: 'o-1',
          orderNumber: 'ORD-1',
          customerName: 'Asha Verma',
          customerPhone: '9876543210',
          shippingAddress: {
            line1: '12 MG Road',
            city: 'Pune',
            state: 'Maharashtra',
            pincode: '411001',
          },
          orderedAt: '2026-12-06T10:00:00.000Z',
          paymentMode: 'cod',
          status: 'new',
          totalAmount: '600.00',
        } as never,
      ],
      total: 1,
      page: 1,
      pageSize: 6,
    });
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('₹1,500.00')).toBeInTheDocument();
    expect(screen.getByText('₹900.00')).toBeInTheDocument();
    expect(screen.getByText('Pune, Maharashtra')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Orders per day/ })).toBeInTheDocument();
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ORD-1' })).toHaveAttribute('href', '/orders/o-1');
  });
});
