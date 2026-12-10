import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { LOCATION_STORAGE_KEY } from '../../location';
import {
  LOC,
  LOC2,
  READER,
  httpError,
  lastCall,
  profile,
  renderWarehouse,
  warehouseRow,
  zoneRow,
} from './harness';

const detail = { ...warehouseRow, profile };

describe('Warehouses & locations (P2-FE-01)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists locations with counts and filters by kind through the URL', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/locations');
    const main = await screen.findByRole('main');
    expect(await within(main).findByRole('link', { name: 'BLR-1' })).toHaveAttribute(
      'href',
      `/warehouse/setup/locations/${LOC}`,
    );
    expect(within(main).getByText('480 (2)')).toBeInTheDocument();
    expect(within(main).getByText('Default ship-from')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'in_transit' } });
    await waitFor(() =>
      expect(
        calls.some((c) => c.url === '/wms/warehouses' && c.params?.kind === 'in_transit'),
      ).toBe(true),
    );
  });

  it('hides create for read-only users', async () => {
    renderWarehouse('/warehouse/setup/locations', {}, { permissions: READER });
    await screen.findByRole('link', { name: 'BLR-1' });
    expect(screen.queryByRole('link', { name: 'New location' })).not.toBeInTheDocument();
  });

  it('validates the create form before calling the API, then posts and opens the detail', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/locations/new', {
      'POST /wms/warehouses': () => ({ ...warehouseRow, id: LOC2, code: 'DEL-1' }),
      [`GET /wms/warehouses/${LOC2}`]: () => ({ ...detail, id: LOC2, code: 'DEL-1' }),
      'GET /wms/zones': () => [],
    });
    await screen.findByRole('heading', { name: 'New location' });
    fireEvent.change(screen.getByLabelText('Pincode'), { target: { value: '012' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create location' }));
    expect(
      await screen.findByText('Use 1–32 capital letters, digits or dashes.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Six-digit pincode.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'del-1' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Delhi' } });
    fireEvent.change(screen.getByLabelText('Pincode'), { target: { value: '110001' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'New Delhi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create location' }));
    expect(
      await screen.findByRole('heading', { name: 'DEL-1 · Bengaluru Main' }),
    ).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/warehouses')?.data).toMatchObject({
      code: 'DEL-1',
      name: 'Delhi',
      kind: 'warehouse',
      pincode: '110001',
      address: { city: 'New Delhi' },
    });
  });

  it('edits with the optimistic-lock version', async () => {
    const { calls } = renderWarehouse(`/warehouse/setup/locations/${LOC}/edit`, {
      [`GET /wms/warehouses/${LOC}`]: () => detail,
      [`PATCH /wms/warehouses/${LOC}`]: () => warehouseRow,
      'GET /wms/zones': () => [zoneRow],
    });
    const name = await screen.findByDisplayValue('Bengaluru Main');
    expect(screen.getByLabelText('Code')).toBeDisabled();
    fireEvent.change(name, { target: { value: 'Bengaluru Central' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/warehouses/${LOC}`)?.data).toMatchObject({
        version: 3,
        name: 'Bengaluru Central',
      }),
    );
  });

  it('shows detail KPIs, thresholds and zones; closing surfaces the server refusal', async () => {
    const { calls } = renderWarehouse(`/warehouse/setup/locations/${LOC}`, {
      [`GET /wms/warehouses/${LOC}`]: () => detail,
      'GET /wms/zones': () => [zoneRow],
      [`POST /wms/warehouses/${LOC}/close`]: () => {
        throw httpError(422, 'LOCATION_HAS_STOCK: 12 units are picked or packed here');
      },
    });
    expect(
      await screen.findByRole('heading', { name: 'BLR-1 · Bengaluru Main' }),
    ).toBeInTheDocument();
    expect(screen.getByText('₹5,000.00')).toBeInTheDocument();
    expect(await screen.findByText('Pick face')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const dialog = await screen.findByRole('dialog', { name: 'Close this location?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close location' }));
    expect(await screen.findByText(/LOCATION_HAS_STOCK/)).toBeInTheDocument();
    expect(lastCall(calls, 'POST', `/wms/warehouses/${LOC}/close`)).toBeDefined();
  });

  it('clones with a new code and name', async () => {
    const { calls } = renderWarehouse(`/warehouse/setup/locations/${LOC}`, {
      [`GET /wms/warehouses/${LOC}`]: () => detail,
      [`GET /wms/warehouses/${LOC2}`]: () => ({
        ...detail,
        id: LOC2,
        code: 'BLR-2',
        name: 'Bengaluru 2',
      }),
      'GET /wms/zones': () => [zoneRow],
      [`POST /wms/warehouses/${LOC}/clone`]: () => ({ ...warehouseRow, id: LOC2, code: 'BLR-2' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Clone' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clone BLR-1' });
    fireEvent.change(within(dialog).getByLabelText('New code'), { target: { value: 'blr-2' } });
    fireEvent.change(within(dialog).getByLabelText('New name'), {
      target: { value: 'Bengaluru 2' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clone' }));
    expect(await screen.findByRole('heading', { name: 'BLR-2 · Bengaluru 2' })).toBeInTheDocument();
    expect(lastCall(calls, 'POST', `/wms/warehouses/${LOC}/clone`)?.data).toEqual({
      code: 'BLR-2',
      name: 'Bengaluru 2',
    });
  });
});

describe('Location switcher', () => {
  afterEach(() => vi.restoreAllMocks());

  it('falls back to the default ship-from and remembers the choice', async () => {
    renderWarehouse(
      '/warehouse/setup/locations',
      {
        'GET /wms/warehouses': () => ({
          data: [
            { ...warehouseRow, id: LOC2, code: 'AAA-1', isDefaultShipFrom: false },
            warehouseRow,
          ],
          meta: { page: 1, page_size: 200, total: 2 },
        }),
      },
      { location: '' },
    );
    const select = await screen.findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(select).toHaveValue(LOC));
    expect(localStorage.getItem(LOCATION_STORAGE_KEY)).toBe(LOC);
    fireEvent.change(select, { target: { value: LOC2 } });
    expect(localStorage.getItem(LOCATION_STORAGE_KEY)).toBe(LOC2);
  });

  it('asks for a warehouse on location-scoped screens when none exist', async () => {
    renderWarehouse(
      '/warehouse/setup/zones',
      { 'GET /wms/warehouses': () => ({ data: [], meta: { page: 1, page_size: 200, total: 0 } }) },
      { location: '' },
    );
    expect(await screen.findByText('Choose a warehouse')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a warehouse' })).toBeInTheDocument();
  });
});
