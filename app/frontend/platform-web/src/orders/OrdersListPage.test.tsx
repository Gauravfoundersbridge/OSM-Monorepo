import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import { OrdersListPage } from './OrdersListPage';
import * as api from './api';
import { resetSampleOrders } from './sampleOrders';
import { Order, OrderPage } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listOrders: vi.fn(),
  listOrderExceptions: vi.fn(),
  listLocations: vi.fn(() => Promise.resolve([{ id: 'loc-1', name: 'Bhiwandi WH' }])),
  bulkOrderAction: vi.fn(),
  getReasons: vi.fn(() =>
    Promise.resolve({
      cancel: [{ code: 'customer_request', label: 'Customer asked to cancel' }],
      hold: [{ code: 'address_verification', label: 'Address needs verification' }],
    }),
  ),
}));

vi.mock('../shipments/api', () => ({
  listShipments: vi.fn(() =>
    Promise.resolve({
      items: [
        { orderId: 'o-2', courierLabel: 'Delhivery Surface', status: 'in_transit', attempts: 0 },
      ],
      total: 1,
      nextCursor: null,
    }),
  ),
}));

const make = (n: number, status: Order['status'] = 'received'): Order =>
  ({
    id: `o-${n}`,
    orderNo: `ORD-${n}`,
    channel: 'shopify',
    channelOrderId: `SH-${n}`,
    source: 'channel',
    status,
    orderDate: '2026-12-06T10:00:00.000Z',
    paymentMode: n % 2 ? 'cod' : 'prepaid',
    totalPaise: 100000 * n,
    customerName: `Customer ${n}`,
    customerPhone: '9876543210',
    shippingAddress: { line1: 'x', city: 'Pune', state: 'MH', pincode: '411001' },
    priority: n === 1,
    isB2b: false,
    isGift: false,
    tags: [],
    exceptions: [],
    lineCount: 2,
    shipFromLocationId: 'loc-1',
  }) as unknown as Order;

const page = (items: Order[], extra: Partial<OrderPage> = {}): OrderPage => ({
  items,
  total: items.length,
  nextCursor: null,
  facets: { status: { received: 7, on_hold: 2, shipped: 5 } },
  ...extra,
});

let location = '';
function LocationProbe() {
  location = useLocation().search;
  return null;
}

function renderPage(path = '/orders/all') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/orders/all"
          element={
            <>
              <OrdersListPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('OrdersListPage', () => {
  beforeEach(() => {
    resetSampleOrders();
    vi.mocked(api.listOrders).mockReset();
    vi.mocked(api.bulkOrderAction).mockReset();
    vi.mocked(api.listOrderExceptions).mockResolvedValue(page([], { total: 3, facets: {} }));
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });

  it('shows status tabs with live counts from facets and keeps the tab in the URL', async () => {
    vi.mocked(api.listOrders).mockResolvedValue(page([make(1), make(2)]));
    renderPage();
    const tabs = await screen.findByRole('tablist', { name: 'Order status' });
    await waitFor(() =>
      expect(within(tabs).getByRole('tab', { name: /^All/ })).toHaveTextContent('All 14'),
    );
    expect(within(tabs).getByRole('tab', { name: /^To confirm/ })).toHaveTextContent('7');
    expect(within(tabs).getByRole('tab', { name: /^Ready to ship/ })).toHaveTextContent('0');
    expect(within(tabs).getByRole('tab', { name: /^Exceptions/ })).toHaveTextContent('3');

    fireEvent.click(within(tabs).getByRole('tab', { name: /^To confirm/ }));
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenCalledWith(
        expect.objectContaining({
          statusIn: 'received,pending_confirmation',
          limit: 50,
          sort: '-order_date',
        }),
      ),
    );
    expect(location).toBe('?tab=to_confirm');

    // Every other status is one pick away in the Status filter.
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'on_hold' } });
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'on_hold', limit: 50 }),
      ),
    );
    expect(location).toBe('?tab=on_hold');
  });

  it('renders the client columns with pincode, payment, status pill and courier', async () => {
    vi.mocked(api.listOrders).mockResolvedValue(page([make(1), make(2, 'shipped')]));
    renderPage();
    const row = (await screen.findByRole('link', { name: 'ORD-1' })).closest('tr')!;
    expect(within(row).getByText('Pune 411001')).toBeInTheDocument();
    expect(within(row).getByText('Shopify')).toBeInTheDocument();
    expect(within(row).getByText('COD')).toBeInTheDocument();
    expect(within(row).getByText('Priority')).toBeInTheDocument();
    expect(within(row).getByText('To confirm')).toBeInTheDocument();
    const shipped = screen.getByRole('link', { name: 'ORD-2' }).closest('tr')!;
    expect(await within(shipped).findByText('Delhivery')).toHaveAttribute(
      'title',
      'Delhivery Surface',
    );
    expect(within(shipped).getByText('In transit')).toBeInTheDocument();
  });

  it('passes filters from the URL to the API', async () => {
    vi.mocked(api.listOrders).mockResolvedValue(page([make(1)]));
    renderPage('/orders/all?payment=cod&b2b=1&min=500&pincode=411&q=asha');
    await screen.findByRole('link', { name: 'ORD-1' });
    expect(api.listOrders).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMode: 'cod',
        isB2b: true,
        minTotalPaise: 50000,
        pincode: '411',
        search: 'asha',
      }),
    );
  });

  it('loads the next page with the cursor', async () => {
    vi.mocked(api.listOrders)
      .mockResolvedValueOnce(page([make(1)], { total: 2, nextCursor: 'abc' }))
      .mockResolvedValue(page([make(2)], { total: 2 }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: 'ORD-2' })).toBeInTheDocument();
    expect(api.listOrders).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'abc' }));
  });

  it('holds selected orders with a reason and lists per-order results', async () => {
    vi.mocked(api.listOrders).mockResolvedValue(page([make(1), make(2, 'shipped')]));
    vi.mocked(api.bulkOrderAction).mockResolvedValue({
      results: [
        { id: 'o-1', ok: true, status: 'on_hold' },
        { id: 'o-2', ok: false, error: 'Cannot hold an order that is Shipped' },
      ],
      succeeded: 1,
      failed: 1,
    });
    renderPage();
    fireEvent.click(await screen.findByLabelText('Select all'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hold 2 order(s)' });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'address_verification' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hold orders' }));
    const results = await screen.findByRole('region', { name: 'Bulk action results' });
    expect(results).toHaveTextContent('Hold: 1 done, 1 not changed');
    expect(results).toHaveTextContent('ORD-2: Cannot hold an order that is Shipped');
    expect(api.bulkOrderAction).toHaveBeenCalledWith(
      'hold',
      ['o-1', 'o-2'],
      'address_verification',
      undefined,
      {},
    );
  });

  it('saves the current view to local storage', async () => {
    vi.mocked(api.listOrders).mockResolvedValue(page([make(1)]));
    renderPage('/orders/all?tab=received&payment=cod');
    await screen.findByRole('link', { name: 'ORD-1' });
    fireEvent.click(screen.getByRole('button', { name: '+ Save view' }));
    fireEvent.change(screen.getByLabelText('View name'), { target: { value: 'COD to confirm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'COD to confirm' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('oms.orders.savedViews') ?? '[]')).toEqual([
      { name: 'COD to confirm', query: 'tab=received&payment=cod' },
    ]);
  });

  it('supports keyboard shortcuts j, x and ?', async () => {
    vi.mocked(api.listOrders).mockResolvedValue(page([make(1), make(2)]));
    renderPage();
    await screen.findByRole('link', { name: 'ORD-1' });
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'x' });
    expect(screen.getByLabelText('Select ORD-1')).toBeChecked();
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('falls back to marked sample orders when the API fails and sample data is on', async () => {
    vi.mocked(api.listOrders).mockRejectedValue(new Error('down'));
    renderPage();
    expect(await screen.findByText('Sample data.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /^SO-/ }).length).toBeGreaterThan(0);
  });
});
