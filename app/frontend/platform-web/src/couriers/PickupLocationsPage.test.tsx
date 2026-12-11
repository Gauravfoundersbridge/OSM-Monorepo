import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { BrandSwitcher } from '../layout/BrandSwitcher';
import * as api from './api';
import * as pickup from './pickupLocations';
import { PickupLocationsPage } from './PickupLocationsPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  registerLocation: vi.fn(() => Promise.resolve({})),
}));
vi.mock('./pickupLocations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pickupLocations')>()),
  listPickupLocations: vi.fn(),
  updatePickupLocation: vi.fn(),
  createPickupLocation: vi.fn(),
}));

const surat: pickup.PickupLocation = {
  id: 'loc-1',
  code: 'WH-SUR-01',
  name: 'Surat fulfilment centre',
  type: 'warehouse',
  address: { line1: 'Sachin GIDC', city: 'Surat', state: 'Gujarat', pincode: '394230' },
  pincode: '394230',
  gstin: '24AAACU1234F1Z6',
  isActive: true,
  isDefault: true,
  contactName: 'Hetal Shah',
  contactPhone: '+91 98250 44110',
  contactEmail: null,
  version: 2,
  registrations: [
    {
      courierAccountId: 'a-del',
      courierLabel: 'Delhivery',
      provider: 'delhivery',
      providerName: 'Delhivery',
      status: 'registered',
      courierCode: 'DEL-WH',
      registeredAt: '2026-12-11T10:00:00Z',
    },
    {
      courierAccountId: 'a-sr',
      courierLabel: 'Shiprocket',
      provider: 'shiprocket',
      providerName: 'Shiprocket',
      status: 'not_registered',
      courierCode: null,
      registeredAt: null,
    },
  ],
};

describe('PickupLocationsPage', () => {
  it('shows each location with contact, default badge and courier registration', async () => {
    vi.mocked(pickup.listPickupLocations).mockResolvedValue([surat]);
    render(
      <MemoryRouter>
        <PickupLocationsPage />
      </MemoryRouter>,
    );
    const card = await screen.findByRole('article', { name: 'Surat fulfilment centre' });
    expect(within(card).getByText('Default')).toBeInTheDocument();
    expect(within(card).getByText(/Hetal Shah/)).toBeInTheDocument();
    expect(within(card).getByText('Registered')).toBeInTheDocument();
    expect(within(card).getByText('Not registered')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Register' }));
    await waitFor(() =>
      expect(api.registerLocation).toHaveBeenCalledWith('a-sr', 'loc-1', 'WH-SUR-01'),
    );
  });

  it('edits a location and sends the version for the conflict check', async () => {
    vi.mocked(pickup.listPickupLocations).mockResolvedValue([surat]);
    vi.mocked(pickup.updatePickupLocation).mockResolvedValue(surat);
    render(
      <MemoryRouter>
        <PickupLocationsPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Surat fulfilment centre' });
    fireEvent.change(within(dialog).getByLabelText('Contact name'), {
      target: { value: 'Neha Desai' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(pickup.updatePickupLocation).toHaveBeenCalledWith(
        'loc-1',
        expect.objectContaining({ contactName: 'Neha Desai', version: 2 }),
      ),
    );
  });
});

describe('BrandSwitcher', () => {
  it('lists the brands and stores the choice', () => {
    const onSwitch = vi.fn();
    render(<BrandSwitcher onSwitch={onSwitch} />);
    const select = screen.getByRole('combobox', { name: 'Brand' });
    expect(within(select).getByRole('option', { name: 'Urban Threads' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: '00000000-0000-4000-8000-000000000002' } });
    expect(onSwitch).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000002');
    expect(localStorage.getItem('oms-brand')).toBe('00000000-0000-4000-8000-000000000002');
    localStorage.clear();
  });
});
