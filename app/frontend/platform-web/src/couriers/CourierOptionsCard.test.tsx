import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { OrderDetail } from '../orders/types';
import * as api from './api';
import { CourierOptionsCard } from './CourierOptionsCard';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  quoteRates: vi.fn(),
}));

const order = {
  id: 'o-1',
  paymentMode: 'cod',
  codToCollectPaise: 65000,
  shipFromLocationId: null,
  weightEstimateG: null,
  shippingAddress: { line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' },
} as unknown as OrderDetail;

describe('CourierOptionsCard', () => {
  it('quotes the order lane with the default weight and COD amount, read-only', async () => {
    vi.mocked(api.quoteRates).mockResolvedValue({
      quotes: [
        {
          courierAccountId: 'dl',
          label: 'Delhivery B2C',
          provider: 'delhivery',
          mode: 'surface',
          zone: 'B',
          serviceable: true,
          preferred: false,
          chargeableWeightG: 500,
          volumetricWeightG: 0,
          freightPaise: 3500,
          fuelPaise: 420,
          codFeePaise: 3500,
          gstPaise: 1336,
          totalPaise: 8756,
          rtoPaise: 4626,
          reversePaise: null,
          tatDays: 2,
        },
      ],
    });
    render(
      <MemoryRouter>
        <CourierOptionsCard order={order} />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(api.quoteRates).toHaveBeenCalledWith({
        shipFromLocationId: undefined,
        toPincode: '411001',
        weightG: 500,
        paymentMode: 'cod',
        codAmountPaise: 65000,
      }),
    );
    expect(await screen.findByText('Delhivery B2C')).toBeInTheDocument();
    expect(screen.getByText('Cheapest')).toBeInTheDocument();
    expect(screen.getByText(/Confirm the order to ship it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ship' })).toBeDisabled();
    expect(screen.getByText(/default estimate/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /allocate/i })).not.toBeInTheDocument();
  });

  it('ships a confirmed order with the chosen courier (ClickPost "Ship now")', async () => {
    vi.mocked(api.quoteRates).mockResolvedValue({
      quotes: [
        {
          courierAccountId: 'dl',
          label: 'Delhivery B2C',
          provider: 'delhivery',
          mode: 'surface',
          zone: 'B',
          serviceable: true,
          preferred: false,
          chargeableWeightG: 500,
          volumetricWeightG: 0,
          freightPaise: 3500,
          fuelPaise: 420,
          codFeePaise: 3500,
          gstPaise: 1336,
          totalPaise: 8756,
          rtoPaise: 4626,
          reversePaise: null,
          tatDays: 2,
        },
      ],
    });
    render(
      <MemoryRouter>
        <CourierOptionsCard order={{ ...order, status: 'confirmed', orderNo: 'ORD-9' }} />
      </MemoryRouter>,
    );
    const ship = await screen.findByRole('button', { name: 'Ship' });
    expect(ship).toBeEnabled();
    fireEvent.click(ship);
    expect(screen.getByRole('dialog', { name: 'Ship order ORD-9' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create shipment and label' })).toBeEnabled();
  });
});
