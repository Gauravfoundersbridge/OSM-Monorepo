import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import {
  BIN_TYPE,
  LOC,
  READER,
  ZONE,
  binTypeRow,
  httpError,
  lastCall,
  renderWarehouse,
  zoneRow,
} from './harness';

describe('Setup home', () => {
  afterEach(() => vi.restoreAllMocks());

  it('links every P2 setup screen and the catalogue', async () => {
    renderWarehouse('/warehouse/setup');
    await screen.findByRole('heading', { name: 'Setup' });
    for (const name of [
      /Warehouses & locations/,
      /^Zones/,
      /^Bins/,
      /^Bin types/,
      /Reason codes & QC checklists/,
      /^Thresholds/,
      /SKU catalogue/,
    ])
      // Scoped to the page: the sidebar's Setup menu links the same screens.
      expect(within(screen.getByRole('main')).getByRole('link', { name })).toBeInTheDocument();
  });

  it('adds Catalogue to the sidebar', async () => {
    renderWarehouse('/warehouse/setup');
    const nav = await screen.findByRole('complementary', { name: 'Warehouse navigation' });
    expect(within(nav).getByRole('link', { name: /Catalogue/ })).toHaveAttribute(
      'href',
      '/warehouse/catalogue',
    );
  });
});

describe('Zones (P2-FE-02)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists zones of the selected warehouse with utilisation', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/zones', {
      'GET /wms/zones': () => [zoneRow],
    });
    expect(await screen.findByText('Pick face')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/zones')?.params).toEqual({ location_id: LOC });
  });

  it('creates a zone for the selected location and maps duplicate codes to the field', async () => {
    let attempt = 0;
    const { calls } = renderWarehouse('/warehouse/setup/zones', {
      'GET /wms/zones': () => [zoneRow],
      'POST /wms/zones': () => {
        attempt += 1;
        if (attempt === 1) throw httpError(409, 'DUPLICATE_CODE: zone RCV exists');
        return { ...zoneRow, code: 'RCV' };
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New zone' }));
    const drawer = await screen.findByRole('dialog', { name: 'New zone' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(
      await within(drawer).findByText('Use 1–16 capital letters, digits or dashes.'),
    ).toBeInTheDocument();

    fireEvent.change(within(drawer).getByLabelText('Code'), { target: { value: 'rcv' } });
    fireEvent.change(within(drawer).getByLabelText('Name'), {
      target: { value: 'Receiving dock' },
    });
    fireEvent.change(within(drawer).getByLabelText('Kind'), { target: { value: 'receiving' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(await within(drawer).findByText('That code is already used here.')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New zone' })).not.toBeInTheDocument(),
    );
    expect(lastCall(calls, 'POST', '/wms/zones')?.data).toMatchObject({
      locationId: LOC,
      code: 'RCV',
      name: 'Receiving dock',
      kind: 'receiving',
      isSellableZone: true,
    });
  });

  it('deactivates with the zone version', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/zones', {
      'GET /wms/zones': () => [zoneRow],
      [`PATCH /wms/zones/${ZONE}`]: () => ({ ...zoneRow, status: 'inactive' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/zones/${ZONE}`)?.data).toEqual({
        status: 'inactive',
        version: 1,
      }),
    );
  });

  it('is read-only without wms.setup.manage', async () => {
    renderWarehouse(
      '/warehouse/setup/zones',
      { 'GET /wms/zones': () => [zoneRow] },
      { permissions: READER },
    );
    await screen.findByText('Pick face');
    expect(screen.queryByRole('button', { name: 'New zone' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });
});

describe('Bin types (P2-FE-02)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows dimensions and default capacity', async () => {
    renderWarehouse('/warehouse/setup/bin-types', { 'GET /wms/bin-types': () => [binTypeRow] });
    expect(await screen.findByText('600 × 400 × 300 mm')).toBeInTheDocument();
    expect(screen.getByText('50 units')).toBeInTheDocument();
  });

  it('requires a capacity for the chosen measure and does not send kind on edit', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/bin-types', {
      'GET /wms/bin-types': () => [binTypeRow],
      [`PATCH /wms/bin-types/${BIN_TYPE}`]: () => binTypeRow,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const drawer = await screen.findByRole('dialog', { name: 'Edit SHELF-S' });
    expect(within(drawer).getByLabelText('Kind')).toBeDisabled();
    fireEvent.change(within(drawer).getByLabelText('Capacity measured by'), {
      target: { value: 'weight' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(
      await within(drawer).findByText('Capacity by weight needs a value.'),
    ).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Default capacity (grams)'), {
      target: { value: '25000' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/bin-types/${BIN_TYPE}`)).toBeDefined(),
    );
    const body = lastCall(calls, 'PATCH', `/wms/bin-types/${BIN_TYPE}`)?.data as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      version: 1,
      capacityMeasure: 'weight',
      defaultCapacityWeightG: '25000',
    });
    expect(body).not.toHaveProperty('kind');
  });
});
