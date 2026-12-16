import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import * as api from './api';
import { RateCardDetailPage } from './RateCardDetailPage';
import { CourierAccount, RateCard } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getRateCard: vi.fn(),
  saveSlabs: vi.fn(),
  activateRateCard: vi.fn(),
  listCourierAccounts: vi.fn(),
}));

const card: RateCard = {
  id: 'rc-1',
  courierAccountId: 'ca-1',
  name: 'Delhivery 2027',
  version: 4,
  effectiveFrom: '2027-01-01',
  effectiveTo: null,
  status: 'draft',
  zoneScheme: 'standard',
  volumetricDivisor: 5000,
  minChargeableG: 500,
  fuelSurchargePct: 12,
  codFeeFixedPaise: 3500,
  codFeePct: 1.75,
  codFeeRule: 'higher',
  rtoRule: 'same',
  rtoFixedPaise: 0,
  reversePickupPaise: 6500,
  gstPct: 18,
  slabs: [
    {
      mode: 'surface',
      zone: 'A',
      slabFromG: 0,
      slabToG: 500,
      chargePaise: 2900,
      additionalPerG: 500,
      additionalChargePaise: 2700,
      tatDays: 1,
    },
  ],
  zoneRules: [],
};

const account = {
  id: 'ca-1',
  provider: 'delhivery',
  kind: 'direct',
  label: 'Delhivery B2C',
  modes: ['surface'],
  services: ['cod'],
  registeredLocations: [],
  credentialsStatus: 'ok',
  status: 'active',
  version: 1,
} as unknown as CourierAccount;

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/orders/couriers/rate-cards/rc-1']}>
      <Routes>
        <Route path="/orders/couriers/rate-cards/:cardId" element={<RateCardDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe('RateCardDetailPage', () => {
  beforeEach(() => {
    vi.mocked(api.getRateCard).mockResolvedValue(card);
    vi.mocked(api.listCourierAccounts).mockResolvedValue([account]);
  });

  it('edits the slab grid and PUTs the slabs in paise', async () => {
    vi.mocked(api.saveSlabs).mockImplementation((_id, slabs) =>
      Promise.resolve({ ...card, slabs }),
    );
    renderPage();
    const charge = await screen.findByLabelText('Zone A Surface base charge (₹)');
    expect(charge).toHaveValue(29);
    fireEvent.change(charge, { target: { value: '31.5' } });
    fireEvent.change(screen.getByLabelText('Zone B Surface base charge (₹)'), {
      target: { value: '35' },
    });
    fireEvent.change(screen.getByLabelText('Zone B Surface additional charge (₹)'), {
      target: { value: '32' },
    });
    fireEvent.change(screen.getByLabelText('Zone B Surface TAT (days)'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save rates' }));

    await waitFor(() => expect(api.saveSlabs).toHaveBeenCalled());
    expect(api.saveSlabs).toHaveBeenCalledWith('rc-1', [
      {
        mode: 'surface',
        zone: 'A',
        slabFromG: 0,
        slabToG: 500,
        chargePaise: 3150,
        additionalPerG: 500,
        additionalChargePaise: 2700,
        tatDays: 1,
      },
      {
        mode: 'surface',
        zone: 'B',
        slabFromG: 0,
        slabToG: 500,
        chargePaise: 3500,
        additionalPerG: 500,
        additionalChargePaise: 3200,
        tatDays: 2,
      },
    ]);
    expect(await screen.findByText('Rates saved.')).toBeInTheDocument();
  });

  it('shows the API validation messages when activation is refused', async () => {
    const { AxiosError, AxiosHeaders } = await import('axios');
    vi.mocked(api.activateRateCard).mockRejectedValue(
      new AxiosError('Bad Request', '400', undefined, undefined, {
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { errors: ['Mode surface is missing zones C, D, E.'] },
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Activate' }));
    expect(await screen.findByText('Mode surface is missing zones C, D, E.')).toBeInTheDocument();
  });
});
