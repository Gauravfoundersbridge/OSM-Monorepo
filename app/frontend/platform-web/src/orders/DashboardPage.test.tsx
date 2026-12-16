import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { DashboardPage } from './DashboardPage';
import * as api from './api';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getOrderStats: vi.fn(),
  listOrders: vi.fn(),
  listOrderExceptions: vi.fn(),
}));

describe('DashboardPage', () => {
  it('shows live KPIs, status breakdown and recent orders', async () => {
    vi.mocked(api.getOrderStats).mockResolvedValue({
      totalOrders: 3,
      byStatus: { received: 2, cancelled: 1 },
      byPaymentMode: { cod: 2, prepaid: 1 },
      bookedPaise: 150000,
      codPendingPaise: 90000,
      averageOrderPaise: 75000,
      ordersToday: 1,
      daily: [
        { date: '2026-12-05', orders: 2, valuePaise: 90000 },
        { date: '2026-12-06', orders: 1, valuePaise: 60000 },
      ],
    });
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [
        {
          id: 'o-1',
          orderNo: 'ORD-1',
          customerName: 'Asha Verma',
          customerPhone: '9876543210',
          shippingAddress: {
            line1: '12 MG Road',
            city: 'Pune',
            state: 'Maharashtra',
            pincode: '411001',
          },
          orderDate: '2026-12-06T10:00:00.000Z',
          paymentMode: 'cod',
          status: 'received',
          totalPaise: 60000,
        } as never,
      ],
      total: 1,
      nextCursor: null,
      facets: { status: { received: 2, cancelled: 1 } },
    });
    vi.mocked(api.listOrderExceptions).mockResolvedValue({
      items: [],
      total: 4,
      nextCursor: null,
      facets: { exception: { unmapped_sku: 3, invalid_address: 1 } },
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
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
    // Status strip: each count links to the filtered list.
    const strip = screen.getByRole('navigation', { name: 'Orders by status' });
    expect(within(strip).getByRole('link', { name: /Received\s*2/ })).toHaveAttribute(
      'href',
      '/orders/all?tab=received',
    );
    // Exceptions card links to the exceptions list.
    const card = screen.getByRole('region', { name: 'Exceptions' });
    expect(await within(card).findByText('4')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Unmapped SKU' })).toHaveAttribute(
      'href',
      '/orders/exceptions?exception=unmapped_sku',
    );
    expect(screen.queryByText(/Sample data/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ORD-1' })).toHaveAttribute('href', '/orders/o-1');
  });
});
