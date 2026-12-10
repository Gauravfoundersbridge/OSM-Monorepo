import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import {
  BIN,
  LOC,
  ZONE,
  binRow,
  binTypeRow,
  httpError,
  lastCall,
  renderWarehouse,
  zoneRow,
} from './harness';

const tree = [
  {
    key: ZONE,
    id: ZONE,
    label: 'PICK · Pick face',
    level: 'zone',
    binCount: 1,
    blockedCount: 0,
    fullCount: 0,
    utilisationPct: 84,
    children: [
      {
        key: `${ZONE}/01`,
        label: 'Aisle 01',
        level: 'aisle',
        binCount: 1,
        blockedCount: 0,
        fullCount: 0,
        utilisationPct: 84,
        children: [
          {
            key: BIN,
            id: BIN,
            label: 'PICK-01-01-A-1',
            level: 'bin',
            binCount: 1,
            blockedCount: 0,
            fullCount: 0,
            utilisationPct: 84,
            status: 'active',
          },
        ],
      },
    ],
  },
];

const listRoutes = {
  'GET /wms/bins': () => ({ data: [binRow], meta: { page: 1, page_size: 50, total: 1 } }),
  'GET /wms/bins/tree': () => tree,
  'GET /wms/zones': () => [zoneRow],
  'GET /wms/bin-types': () => [binTypeRow],
};

const binDetail = {
  ...binRow,
  contents: [
    {
      skuId: 'sku-1',
      skuCode: 'SER-100',
      skuName: 'Vitamin C Serum',
      batchId: 'b1',
      batchNo: 'B2401',
      expiresOn: '2020-01-01',
      batchStatus: 'released',
      state: 'available',
      qty: 42,
      lastMovementAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  history: [
    {
      action: 'bin.created',
      reason: null,
      occurredAt: '2026-12-01T09:00:00.000Z',
      before: null,
      after: {},
    },
  ],
};

describe('Bins tree + list (P2-FE-03)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('renders the layout tree and the list with capacity bars and pick order', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/bins', listRoutes);
    const tree = await screen.findByRole('complementary', { name: 'Bin tree' });
    expect(await within(tree).findByText('PICK · Pick face')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'PICK-01-01-A-1' })).toHaveAttribute(
      'href',
      `/warehouse/setup/bins/${BIN}`,
    );
    expect(screen.getByText('84%')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/bins')?.params).toMatchObject({
      location_id: LOC,
      sort: 'pick_sequence:asc',
      page: 1,
    });
  });

  it('filters by zone when a zone is chosen in the tree, and by utilisation band', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/bins', listRoutes);
    const tree = await screen.findByRole('complementary', { name: 'Bin tree' });
    fireEvent.click(await within(tree).findByText('PICK · Pick face'));
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/bins')?.params).toMatchObject({ zone_id: ZONE }),
    );
    fireEvent.change(screen.getByLabelText('Utilisation'), { target: { value: '80to99' } });
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/bins')?.params).toMatchObject({
        zone_id: ZONE,
        util: '80to99',
      }),
    );
  });

  it('prints labels for the selected bins', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:labels'), revokeObjectURL: vi.fn() });
    const { calls } = renderWarehouse('/warehouse/setup/bins', {
      ...listRoutes,
      'POST /wms/bins/labels': () => '<html>labels</html>',
    });
    const print = await screen.findByRole('button', { name: 'Print labels (0)' });
    expect(print).toBeDisabled();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select PICK-01-01-A-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Print labels (1)' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:labels', '_blank', 'noopener'));
    expect(lastCall(calls, 'POST', '/wms/bins/labels')?.data).toEqual({
      binIds: [BIN],
      format: 'html',
    });
  });
});

describe('Bin detail (P2-FE-03)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows contents with expiry and history', async () => {
    renderWarehouse(`/warehouse/setup/bins/${BIN}`, {
      [`GET /wms/bins/${BIN}`]: () => binDetail,
      'GET /wms/bin-types': () => [binTypeRow],
      'GET /wms/reason-codes': () => [],
    });
    expect(await screen.findByRole('heading', { name: 'Bin PICK-01-01-A-1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'SER-100' })).toBeInTheDocument();
    expect(screen.getByText(/Expired/)).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
  });

  it('blocks only after a block reason is chosen', async () => {
    const { calls } = renderWarehouse(`/warehouse/setup/bins/${BIN}`, {
      [`GET /wms/bins/${BIN}`]: () => binDetail,
      'GET /wms/bin-types': () => [binTypeRow],
      'GET /wms/reason-codes': () => [
        {
          id: 'r1',
          kind: 'block',
          code: 'damaged_rack',
          label: 'Damaged rack',
          requiresPhoto: false,
          requiresApproval: false,
          isActive: true,
          version: 1,
        },
      ],
      [`POST /wms/bins/${BIN}/block`]: () => ({ ...binRow, status: 'blocked' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Block' }));
    const dialog = await screen.findByRole('dialog', { name: 'Block PICK-01-01-A-1?' });
    const confirm = within(dialog).getByRole('button', { name: 'Block bin' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'damaged_rack' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/bins/${BIN}/block`)?.data).toEqual({
        reasonCode: 'damaged_rack',
      }),
    );
    expect(lastCall(calls, 'GET', '/wms/reason-codes')?.params).toEqual({ kind: 'block' });
  });

  it('saves edits with the version and reports conflicts', async () => {
    renderWarehouse(`/warehouse/setup/bins/${BIN}`, {
      [`GET /wms/bins/${BIN}`]: () => binDetail,
      'GET /wms/bin-types': () => [binTypeRow],
      'GET /wms/reason-codes': () => [],
      [`PATCH /wms/bins/${BIN}`]: (config) => {
        expect(config.data).toMatchObject({ version: 2, isPickable: false });
        throw httpError(409, 'VERSION_CONFLICT: bin changed since you opened it');
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const drawer = await screen.findByRole('dialog', { name: 'Edit PICK-01-01-A-1' });
    fireEvent.click(within(drawer).getByLabelText('Pickable'));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/VERSION_CONFLICT/)).toBeInTheDocument();
  });
});

describe('Bulk create wizard (P2-FE-04)', () => {
  afterEach(() => vi.restoreAllMocks());

  const report = (dryRun: boolean) => ({
    dryRun,
    requested: 480,
    created: dryRun ? 0 : 478,
    skippedExisting: ['PICK-01-01-A-1', 'PICK-01-01-A-2'],
    conflicts: [],
    preview: [
      { code: 'PICK-01-01-A-3', pickSequence: 1002 },
      { code: 'PICK-01-01-B-1', pickSequence: 1003 },
    ],
    firstCode: 'PICK-01-01-A-3',
    lastCode: 'PICK-04-01-D-3',
  });

  it('goes pattern → preview (dry run) → confirm → result', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/bins/bulk-create', {
      'GET /wms/zones': () => [zoneRow],
      'GET /wms/bin-types': () => [binTypeRow],
      'POST /wms/bins/bulk-create': (config) =>
        report(Boolean((config.data as { dryRun: boolean }).dryRun)),
    });
    await screen.findByRole('option', { name: 'PICK · Pick face' });
    expect(screen.getByText('480')).toBeInTheDocument(); // 4 aisles × 10 racks × 4 shelves × 3 bins

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Choose a zone.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: ZONE } });
    fireEvent.change(screen.getByLabelText('Bin type'), { target: { value: binTypeRow.id } });
    expect(screen.getByText('PICK-01-01-A-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    expect(await screen.findByRole('button', { name: 'Create 478 bins' })).toBeEnabled();
    expect(screen.getByText('PICK-01-01-B-1')).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/bins/bulk-create')?.data).toMatchObject({
      locationId: LOC,
      zoneId: ZONE,
      aisles: { from: 1, to: 4 },
      racks: { from: 1, to: 10 },
      shelves: { from: 'A', to: 'D' },
      bins: { from: 1, to: 3 },
      dryRun: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create 478 bins' }));
    expect(await screen.findByRole('heading', { name: 'Done' })).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/bins/bulk-create')?.data).toMatchObject({ dryRun: false });
    expect(screen.getByRole('link', { name: 'View bins' })).toHaveAttribute(
      'href',
      `/warehouse/setup/bins?zone_id=${ZONE}`,
    );
  });

  it('blocks creation when codes clash with another zone', async () => {
    renderWarehouse('/warehouse/setup/bins/bulk-create', {
      'GET /wms/zones': () => [zoneRow],
      'GET /wms/bin-types': () => [binTypeRow],
      'POST /wms/bins/bulk-create': () => ({ ...report(true), conflicts: ['PICK-01-01-A-1'] }),
    });
    await screen.findByRole('option', { name: 'PICK · Pick face' });
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: ZONE } });
    fireEvent.change(screen.getByLabelText('Bin type'), { target: { value: binTypeRow.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(
      await screen.findByText('These codes are already used by bins in another zone'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create/ })).toBeDisabled();
  });

  it('rejects patterns over the 10,000-bin limit without calling the API', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/bins/bulk-create', {
      'GET /wms/zones': () => [zoneRow],
      'GET /wms/bin-types': () => [binTypeRow],
    });
    await screen.findByRole('option', { name: 'PICK · Pick face' });
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: ZONE } });
    fireEvent.change(screen.getByLabelText('Bin type'), { target: { value: binTypeRow.id } });
    fireEvent.change(screen.getByLabelText('Aisles to'), { target: { value: '99' } });
    fireEvent.change(screen.getByLabelText('Racks to'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/the limit is 10000/)).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/wms/bins/bulk-create')).toBe(false);
  });
});

describe('CSV import (P2-FE-04)', () => {
  afterEach(() => vi.restoreAllMocks());

  const upload = (csv: string): void => {
    const file = new File([csv], 'bins.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
  };

  it('shows the validation report and refuses to import a file with errors', async () => {
    renderWarehouse('/warehouse/setup/bins/import', {
      'POST /wms/bins/import': () => ({
        ok: false,
        dryRun: true,
        rows: 2,
        created: 0,
        errors: [{ row: 3, field: 'zone', message: 'unknown zone "XX"' }],
      }),
    });
    await screen.findByRole('heading', { name: 'Import bins from CSV' });
    upload('code,zone,bin_type\nA-1,PICK,SHELF-S\nA-2,XX,SHELF-S\n');
    const validate = screen.getByRole('button', { name: 'Validate' });
    await waitFor(() => expect(validate).toBeEnabled());
    fireEvent.click(validate);
    const table = await screen.findByRole('table', { name: 'Import errors' });
    expect(within(table).getByText('unknown zone "XX"')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 2 bins/ })).toBeDisabled();
  });

  it('imports a clean file after a dry run', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/bins/import', {
      'POST /wms/bins/import': (config) => {
        const dryRun = (config.data as { dryRun: boolean }).dryRun;
        return { ok: true, dryRun, rows: 1, created: dryRun ? 0 : 1, errors: [] };
      },
    });
    await screen.findByRole('heading', { name: 'Import bins from CSV' });
    upload('code,zone,bin_type\nA-1,PICK,SHELF-S\n');
    const validate = screen.getByRole('button', { name: 'Validate' });
    await waitFor(() => expect(validate).toBeEnabled());
    fireEvent.click(validate);
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 bins/ }));
    expect(await screen.findByRole('heading', { name: 'Import complete' })).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/bins/import')?.data).toEqual({
      locationId: LOC,
      csv: 'code,zone,bin_type\nA-1,PICK,SHELF-S\n',
      dryRun: false,
    });
  });
});
