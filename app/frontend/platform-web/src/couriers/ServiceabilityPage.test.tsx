import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import * as api from './api';
import { ServiceabilityPage } from './ServiceabilityPage';
import { CourierAccount } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listCourierAccounts: vi.fn(),
  lookupServiceability: vi.fn(),
  listOverrides: vi.fn(),
  createOverride: vi.fn(),
  deleteOverride: vi.fn(),
  getCoverage: vi.fn(),
}));

const accounts = [
  { id: 'ca-1', provider: 'delhivery', label: 'Delhivery B2C', modes: ['surface'], services: [] },
  {
    id: 'ca-3',
    provider: 'xpressbees',
    label: 'Xpressbees Surface',
    modes: ['surface'],
    services: [],
  },
] as unknown as CourierAccount[];

describe('ServiceabilityPage', () => {
  beforeEach(() => {
    vi.mocked(api.listCourierAccounts).mockResolvedValue(accounts);
    vi.mocked(api.getCoverage).mockResolvedValue({
      pincodesKnown: 1000,
      servedByZero: 40,
      servedByOne: 160,
      servedByMany: 800,
      byAccount: [{ courierAccountId: 'ca-1', label: 'Delhivery B2C', pincodes: 900, cod: 820 }],
    });
    vi.mocked(api.listOverrides).mockResolvedValue([
      {
        id: 'ov-1',
        pincode: '400001',
        courierAccountId: 'ca-3',
        action: 'block',
        reason: 'Repeated RTO',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ]);
  });

  it('looks up a pincode and shows the blocked reason per courier', async () => {
    vi.mocked(api.lookupServiceability).mockResolvedValue({
      pincode: '400001',
      location: { city: 'Mumbai', state: 'Maharashtra' },
      couriers: [
        {
          courierAccountId: 'ca-1',
          label: 'Delhivery B2C',
          provider: 'delhivery',
          mode: 'surface',
          serviceable: true,
          cod: true,
          prepaid: true,
          reverse: true,
          tatDays: 2,
          preferred: true,
        },
        {
          courierAccountId: 'ca-3',
          label: 'Xpressbees Surface',
          provider: 'xpressbees',
          mode: 'surface',
          serviceable: false,
          cod: true,
          prepaid: true,
          reverse: false,
          tatDays: 3,
          reason: 'Blocked: Repeated RTO',
          preferred: false,
        },
      ],
    });
    render(
      <MemoryRouter>
        <ServiceabilityPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Pincode'), { target: { value: '400001' } });
    fireEvent.click(screen.getByLabelText('COD order'));
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    await waitFor(() =>
      expect(api.lookupServiceability).toHaveBeenCalledWith({
        pincode: '400001',
        cod: true,
        mode: undefined,
      }),
    );
    const lookup = screen.getByRole('heading', { name: 'Pincode lookup' }).closest('section')!;
    const row = (await within(lookup).findByText('Blocked: Repeated RTO')).closest('tr')!;
    expect(within(row).getByText('Xpressbees Surface')).toBeInTheDocument();
    expect(row.querySelector('.badge.failed')).toHaveTextContent('No');
    expect(within(lookup).getByText('Preferred')).toBeInTheDocument();
    expect(within(lookup).getByText(/Mumbai, Maharashtra/)).toBeInTheDocument();

    // Coverage report and the overrides list load alongside.
    expect(await screen.findByText('Served by none')).toBeInTheDocument();
    const overrides = screen.getByRole('heading', { name: 'Overrides' }).closest('section')!;
    expect(await within(overrides).findByText('Repeated RTO')).toBeInTheDocument();
  });

  it('adds a block override with a reason', async () => {
    vi.mocked(api.createOverride).mockImplementation((input) =>
      Promise.resolve({ ...input, id: 'ov-2', createdAt: '2026-12-10T10:00:00.000Z' }),
    );
    render(
      <MemoryRouter>
        <ServiceabilityPage />
      </MemoryRouter>,
    );
    await screen.findAllByRole('option', { name: 'Delhivery B2C' });
    fireEvent.change(screen.getByLabelText('Override pincode'), { target: { value: '781001' } });
    fireEvent.change(screen.getByLabelText('Override courier account'), {
      target: { value: 'ca-1' },
    });
    fireEvent.change(screen.getByLabelText('Override reason'), {
      target: { value: 'Lost two parcels' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add override' }));
    await waitFor(() =>
      expect(api.createOverride).toHaveBeenCalledWith({
        pincode: '781001',
        courierAccountId: 'ca-1',
        action: 'block',
        reason: 'Lost two parcels',
        expiresAt: null,
      }),
    );
    expect(await screen.findByText('Lost two parcels')).toBeInTheDocument();
  });
});
