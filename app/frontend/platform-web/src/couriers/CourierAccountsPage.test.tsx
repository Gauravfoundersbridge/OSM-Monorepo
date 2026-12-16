import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import * as api from './api';
import { CourierAccountsPage } from './CourierAccountsPage';
import { CourierAccount, CourierProvider } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listCourierAccounts: vi.fn(),
  listProviders: vi.fn(),
  createCourierAccount: vi.fn(),
  saveCredentials: vi.fn(),
  testCourierAccount: vi.fn(),
  registerLocation: vi.fn(),
  updateCourierAccount: vi.fn(),
}));
vi.mock('../orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../orders/api')>()),
  listLocations: vi.fn(() =>
    Promise.resolve([{ id: 'loc-1', name: 'Bhiwandi WH', pincode: '421302', isDefault: true }]),
  ),
}));

const provider: CourierProvider = {
  code: 'delhivery',
  name: 'Delhivery',
  kind: 'direct',
  modes: ['surface', 'express'],
  services: ['cod', 'prepaid', 'reverse'],
  defaultDivisor: 5000,
  credentialFields: [
    { key: 'apiKey', label: 'API token', secret: true },
    { key: 'clientName', label: 'Client name', secret: false },
  ],
};

const account: CourierAccount = {
  id: 'ca-1',
  provider: 'delhivery',
  kind: 'direct',
  label: 'Delhivery B2C',
  modes: ['surface'],
  services: ['cod', 'prepaid'],
  labelFormat: 'thermal_4x6',
  trackingMethod: 'webhook',
  volumetricDivisor: 5000,
  registeredLocations: [],
  credentialsStatus: 'missing',
  status: 'active',
  version: 4,
  activeRateCard: null,
  serviceablePincodes: 0,
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <CourierAccountsPage />
    </MemoryRouter>,
  );

describe('CourierAccountsPage', () => {
  beforeEach(() => {
    vi.mocked(api.listCourierAccounts).mockResolvedValue([account]);
    vi.mocked(api.listProviders).mockResolvedValue([provider]);
  });

  it('walks the add-account wizard: provider → details → credentials → test → locations', async () => {
    const created = { ...account, id: 'ca-2', label: 'Delhivery Express', version: 1 };
    vi.mocked(api.createCourierAccount).mockResolvedValue(created);
    vi.mocked(api.saveCredentials).mockResolvedValue('untested');
    vi.mocked(api.testCourierAccount).mockResolvedValue({
      ok: true,
      message: 'Credentials look complete.',
    });
    vi.mocked(api.registerLocation).mockResolvedValue({
      ...created,
      registeredLocations: [{ locationId: 'loc-1', status: 'registered', courierCode: 'BHW1' }],
    });

    renderPage();
    expect(await screen.findByText('Delhivery B2C')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add courier account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add courier account' });

    // Step 1: provider from GET /v1/couriers/providers.
    fireEvent.click(within(dialog).getByRole('button', { name: /Delhivery/ }));

    // Step 2: details.
    const label = within(dialog).getByLabelText('Account label');
    fireEvent.change(label, { target: { value: 'Delhivery Express' } });
    fireEvent.change(within(dialog).getByLabelText('Max COD (₹)'), { target: { value: '50000' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Express' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(api.createCourierAccount).toHaveBeenCalled());
    expect(api.createCourierAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'delhivery',
        label: 'Delhivery Express',
        modes: ['surface'],
        maxCodPaise: 5000000,
      }),
    );

    // Step 3: credentials; secret fields are password inputs.
    const secret = await within(dialog).findByLabelText('API token');
    expect(secret).toHaveAttribute('type', 'password');
    expect(within(dialog).getByLabelText('Client name')).toHaveAttribute('type', 'text');
    fireEvent.change(secret, { target: { value: 'tok-123' } });
    fireEvent.change(within(dialog).getByLabelText('Client name'), { target: { value: 'ACME' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save credentials' }));
    await waitFor(() =>
      expect(api.saveCredentials).toHaveBeenCalledWith('ca-2', {
        apiKey: 'tok-123',
        clientName: 'ACME',
      }),
    );

    // Step 4: test call.
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Run test' }));
    expect(await within(dialog).findByText('Credentials look complete.')).toBeInTheDocument();
    expect(within(dialog).getByText('Credentials OK')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));

    // Step 5: register pickup locations from GET /v1/locations.
    fireEvent.change(await within(dialog).findByLabelText('Pickup code for Bhiwandi WH'), {
      target: { value: 'BHW1' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register Bhiwandi WH' }));
    await waitFor(() => expect(api.registerLocation).toHaveBeenCalledWith('ca-2', 'loc-1', 'BHW1'));
    expect(await within(dialog).findByText('Registered')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finish' }));

    // The new account is on the page.
    expect(await screen.findByText('Delhivery Express')).toBeInTheDocument();
  });

  it('pauses an account with its version for If-Match', async () => {
    vi.mocked(api.updateCourierAccount).mockResolvedValue({
      ...account,
      status: 'paused',
      version: 5,
    });
    renderPage();
    const card = await screen.findByRole('article', { name: 'Delhivery B2C' });
    fireEvent.click(within(card).getByRole('button', { name: 'Pause' }));
    await waitFor(() =>
      expect(api.updateCourierAccount).toHaveBeenCalledWith('ca-1', 4, { status: 'paused' }),
    );
    expect(await within(card).findByRole('button', { name: 'Activate' })).toBeInTheDocument();
  });
});
