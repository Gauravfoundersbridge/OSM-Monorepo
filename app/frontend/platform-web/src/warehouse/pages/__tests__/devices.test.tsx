import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { LOC, READER, lastCall, renderWarehouse } from './harness';

const DEV = '99999999-9999-4999-8999-999999999999';
const device = {
  id: DEV,
  locationId: LOC,
  label: 'HH-01',
  stationId: null,
  stationCode: null,
  status: 'online',
  os: 'Android 13',
  model: 'TC52',
  appVersion: '0.6.0',
  batteryPct: 64,
  pendingEvents: 3,
  lastSeenAt: '2026-12-14T09:00:00Z',
  lastSyncAt: '2026-12-14T09:00:00Z',
  lastUserName: 'Picker 1',
  tokenExpiresAt: '2027-03-01T00:00:00Z',
  registrationExpiresAt: null,
  trusted: true,
  isCertified: false,
  revokedAt: null,
  revokeReason: null,
  version: 1,
};
const hardware = {
  'GET /wms/devices': () => [device],
  'GET /wms/stations': () => [],
  'GET /wms/printers': () => [],
  'GET /wms/scales': () => [],
};

describe('Devices & hardware (P6-FE-01)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows device health: status, battery, unsynced scans, last user', async () => {
    renderWarehouse('/warehouse/setup/stations', hardware);
    const row = (await screen.findByText('HH-01')).closest('tr')!;
    expect(within(row).getByText('Online')).toBeInTheDocument();
    expect(within(row).getByText('64%')).toBeInTheDocument();
    expect(within(row).getByText('Picker 1')).toBeInTheDocument();
    expect(screen.getByText('Unsynced scans').nextElementSibling).toHaveTextContent('3');
  });

  it('adds a handheld and shows its one-time registration code', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/stations', {
      ...hardware,
      'POST /wms/devices': () => ({
        deviceId: DEV,
        label: 'HH-02',
        registrationCode: 'AB12C-DE34F',
        registrationExpiresAt: '2026-12-15T09:00:00Z',
        qrPayload: 'wms-device:AB12C-DE34F',
      }),
    });
    fireEvent.change(await screen.findByLabelText('Device label'), { target: { value: 'HH-02' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add device and get code' }));
    expect(await screen.findByText('AB12C-DE34F')).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/devices')?.data).toEqual({
      locationId: LOC,
      label: 'HH-02',
    });
  });

  it('revokes a device with a reason', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/stations', {
      ...hardware,
      [`POST /wms/devices/${DEV}/revoke`]: () => ({ ...device, status: 'revoked' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke HH-01' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'lost' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke device' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/devices/${DEV}/revoke`)?.data).toEqual({
        reason: 'Device lost',
      }),
    );
  });

  it('adds a label printer on the Printers tab', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/stations', {
      ...hardware,
      'POST /wms/printers': () => ({ id: 'p1', name: 'Zebra 1' }),
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Printers' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Zebra 1' } });
    fireEvent.change(screen.getByLabelText('Address (IP:port)'), {
      target: { value: '192.168.1.50:9100' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add printer' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/printers')?.data).toEqual({
        locationId: LOC,
        name: 'Zebra 1',
        kind: 'thermal_4x6_zpl',
        connection: 'print_agent',
        address: '192.168.1.50:9100',
      }),
    );
  });

  it('hides add and revoke from read-only users', async () => {
    renderWarehouse('/warehouse/setup/stations', hardware, { permissions: READER });
    expect(await screen.findByText('HH-01')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke HH-01' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Device label')).not.toBeInTheDocument();
  });
});

describe('Lookup (P6-BE-05 on the web)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads a GS1 scan and shows where the product is', async () => {
    const { calls } = renderWarehouse('/warehouse/inventory/lookup', {
      'GET /wms/lookup': () => ({
        kind: 'sku',
        scan: {
          raw: '(01)04006381333931(10)B1',
          symbology: 'gs1',
          gs1: { gtin: '04006381333931', batch: 'B1' },
        },
        sku: {
          id: 's1',
          code: 'SER-100',
          name: 'Serum',
          uom: 'each',
          barcodeKind: 'unit',
          qtyPer: 1,
        },
        positions: [{ bin: 'A-01', state: 'available', batchNo: 'B1', expiresOn: null, qty: 12 }],
        recent: [],
      }),
    });
    fireEvent.change(await screen.findByLabelText('Scan or type a code'), {
      target: { value: '(01)04006381333931(10)B1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(await screen.findByText('SER-100 · Serum')).toBeInTheDocument();
    expect(screen.getByText('GS1')).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'Stock' })).getByText('A-01'),
    ).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/lookup')?.params).toEqual({
      location_id: LOC,
      code: '(01)04006381333931(10)B1',
    });
  });
});
