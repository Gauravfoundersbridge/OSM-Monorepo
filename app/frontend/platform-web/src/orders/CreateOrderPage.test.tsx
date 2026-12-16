import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { CreateOrderPage } from './CreateOrderPage';
import { CreateOrderInput, Order } from './types';

// A plain function (not vi.fn) so a rejected promise from the fake API is not
// also reported by Vitest's spy result tracking.
const calls: CreateOrderInput[] = [];
let respond: () => Promise<Order> = () => Promise.resolve({ id: 'o-1' } as Order);

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  createOrder: (input: CreateOrderInput) => {
    calls.push(input);
    return respond();
  },
  listLocations: () => Promise.resolve([]),
  searchSkus: () => Promise.resolve([]),
  lookupPincode: (pincode: string) =>
    pincode === '411001'
      ? Promise.resolve({ pincode, city: 'Pune', state: 'Maharashtra' })
      : Promise.reject(new Error('not found')),
}));

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/orders/new']}>
      <Routes>
        <Route path="/orders/new" element={<CreateOrderPage />} />
        <Route path="/orders/:id" element={<p>detail page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function fillForm() {
  type('Name', 'Asha Verma');
  type('Mobile', '9876543210');
  type('Address line 1', '12 MG Road');
  type('City', 'Pune');
  type('State', 'MH');
  type('Pincode', '411001');
  type('SKU 1', 'MUG-1');
  type('Name 1', 'Mug');
  type('Quantity 1', '2');
  type('Unit price 1', '250');
}

describe('CreateOrderPage', () => {
  beforeEach(() => {
    calls.length = 0;
    respond = () => Promise.resolve({ id: 'o-1' } as Order);
  });

  it('shows live totals as items are entered', () => {
    renderPage();
    fillForm();
    type('Shipping charge (₹)', '60');
    // 2 × 250 = 500, 18% tax = 90, + 60 shipping
    expect(screen.getByTestId('grand-total')).toHaveTextContent('650.00');
  });

  it('submits the order and opens its detail page', async () => {
    renderPage();
    fillForm();
    fireEvent.change(screen.getByLabelText('Payment mode'), { target: { value: 'cod' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create order' }));
    await screen.findByText('detail page');
    expect(calls).toEqual([
      expect.objectContaining({
        paymentMode: 'cod',
        customerPhone: '9876543210',
        shippingAddress: expect.objectContaining({ pincode: '411001' }),
        lines: [
          expect.objectContaining({ sku: 'MUG-1', quantity: 2, unitPrice: 250, taxRate: 18 }),
        ],
      }),
    ]);
  });

  it('shows server validation errors', async () => {
    respond = () => Promise.reject(new Error('customerPhone must be a 10-digit Indian mobile'));
    renderPage();
    fillForm();
    fireEvent.click(screen.getByRole('button', { name: 'Create order' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Mobile must be a 10-digit Indian mobile',
      ),
    );
  });

  it('accepts a mobile typed with +91 and spaces', async () => {
    renderPage();
    fillForm();
    type('Mobile', '+91 98765 43210');
    fireEvent.click(screen.getByRole('button', { name: 'Create order' }));
    await screen.findByText('detail page');
    expect(calls[0].customerPhone).toBe('9876543210');
  });

  it('stops before sending when the mobile is wrong and says why', async () => {
    renderPage();
    fillForm();
    type('Mobile', '12345');
    fireEvent.click(screen.getByRole('button', { name: 'Create order' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Mobile must be a 10-digit');
    expect(screen.getByRole('status')).toHaveTextContent('Please fix 1 problem');
    expect(calls).toEqual([]);
  });

  it('fills city and state from the pincode', async () => {
    renderPage();
    type('Pincode', '411001');
    expect(await screen.findByText('Pune, Maharashtra')).toBeInTheDocument();
    expect(screen.getByLabelText('City')).toHaveValue('Pune');
    expect(screen.getByLabelText('State')).toHaveValue('Maharashtra');
  });

  it('sends B2B purchase order fields and requires the PO number', async () => {
    renderPage();
    fillForm();
    fireEvent.click(screen.getByLabelText('B2B order'));
    fireEvent.click(screen.getByRole('button', { name: 'Create order' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the PO number');
    type('PO number', 'PO-77');
    type('Payment terms (days)', '30');
    fireEvent.change(screen.getByLabelText('Payment mode'), { target: { value: 'credit' } });
    fireEvent.click(screen.getByLabelText('Priority order'));
    type('Tags (comma separated)', 'VIP, Wholesale');
    fireEvent.click(screen.getByRole('button', { name: 'Create order' }));
    await screen.findByText('detail page');
    expect(calls[0]).toEqual(
      expect.objectContaining({
        isB2b: true,
        poNumber: 'PO-77',
        paymentTermsDays: 30,
        paymentMode: 'credit',
        priority: true,
        tags: ['VIP', 'Wholesale'],
      }),
    );
  });

  it('adds and removes item rows', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    expect(screen.getByLabelText('SKU 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove item 2' }));
    expect(screen.queryByLabelText('SKU 2')).not.toBeInTheDocument();
  });
});
