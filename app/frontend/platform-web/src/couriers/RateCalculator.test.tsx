import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import * as api from './api';
import { RateCalculator } from './RateCalculator';
import { RateQuote } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  quoteRates: vi.fn(),
}));
vi.mock('../orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../orders/api')>()),
  listLocations: vi.fn(() =>
    Promise.resolve([{ id: 'loc-1', name: 'Bhiwandi WH', pincode: '421302', isDefault: true }]),
  ),
}));

const quote = (over: Partial<RateQuote>): RateQuote => ({
  courierAccountId: 'x',
  label: 'x',
  provider: 'delhivery',
  mode: 'surface',
  zone: 'D',
  serviceable: true,
  preferred: false,
  chargeableWeightG: 1000,
  volumetricWeightG: 600,
  freightPaise: 9700,
  fuelPaise: 1164,
  codFeePaise: 0,
  gstPaise: 1956,
  totalPaise: 12820,
  rtoPaise: 12820,
  reversePaise: 7670,
  tatDays: 4,
  rateCardId: 'rc',
  rateCardVersion: 3,
  ...over,
});

describe('RateCalculator', () => {
  it('sends the request and shows quotes in API order with cheapest and fastest marked', async () => {
    vi.mocked(api.quoteRates).mockResolvedValue({
      quotes: [
        quote({
          courierAccountId: 'xb',
          label: 'Xpressbees Surface',
          provider: 'xpressbees',
          totalPaise: 11500,
          tatDays: 5,
        }),
        quote({ courierAccountId: 'dl', label: 'Delhivery B2C', totalPaise: 12820, tatDays: 4 }),
        quote({
          courierAccountId: 'bd',
          label: 'Bluedart Air',
          provider: 'bluedart',
          mode: 'air',
          totalPaise: 17900,
          tatDays: 2,
          preferred: true,
        }),
        quote({
          courierAccountId: 'sr',
          label: 'Shiprocket',
          provider: 'shiprocket',
          serviceable: false,
          reason: 'Blocked: Repeated RTO',
          totalPaise: null,
          tatDays: null,
        }),
      ],
    });
    render(
      <MemoryRouter>
        <RateCalculator />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByLabelText('Location')).toHaveValue('loc-1'));
    fireEvent.change(screen.getByLabelText('To pincode'), { target: { value: '110001' } });
    fireEvent.change(screen.getByLabelText('Dead weight (kg)'), { target: { value: '0.8' } });
    fireEvent.change(screen.getByLabelText('Length (cm)'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Width (cm)'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Height (cm)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Payment mode'), { target: { value: 'cod' } });
    fireEvent.change(screen.getByLabelText('COD amount (₹)'), { target: { value: '1299' } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare couriers' }));

    await waitFor(() => expect(api.quoteRates).toHaveBeenCalled());
    expect(api.quoteRates).toHaveBeenCalledWith({
      shipFromLocationId: 'loc-1',
      toPincode: '110001',
      weightG: 800,
      lengthCm: 20,
      widthCm: 15,
      heightCm: 10,
      paymentMode: 'cod',
      codAmountPaise: 129900,
      mode: undefined,
    });

    const rows = await screen.findAllByTestId('quote-row');
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual([
      'Xpressbees SurfaceXpressbees',
      'Delhivery B2CDelhivery',
      'Bluedart AirBluedart',
      'ShiprocketShiprocket',
    ]);
    expect(rows[0]).toHaveClass('best');
    expect(within(rows[0]).getByText('Cheapest')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Fastest')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Preferred')).toBeInTheDocument();
    expect(within(rows[3]).getByText('Blocked: Repeated RTO')).toBeInTheDocument();
    expect(screen.getAllByText('Cheapest')).toHaveLength(1);

    // Expandable breakdown.
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Breakdown' }));
    expect(screen.getByText('Fuel surcharge')).toBeInTheDocument();
    expect(screen.getByText('Reverse pickup')).toBeInTheDocument();
  });

  it('validates pincodes before calling the API', async () => {
    vi.mocked(api.quoteRates).mockClear();
    render(
      <MemoryRouter>
        <RateCalculator />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('To pincode'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare couriers' }));
    expect(await screen.findByText('Enter a valid 6-digit to pincode.')).toBeInTheDocument();
    expect(api.quoteRates).not.toHaveBeenCalled();
  });
});
