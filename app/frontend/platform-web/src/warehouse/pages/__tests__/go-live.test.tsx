import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { parseOpeningCsv, serverErrors } from '../inventory/opening-stock-utils';
import { LOC, MANAGER, READER, httpError, lastCall, renderWarehouse } from './harness';

const upload = async (csv: string, name = 'file.csv'): Promise<void> => {
  const file = new File([csv], name, { type: 'text/csv' });
  fireEvent.change(await screen.findByLabelText('CSV file'), { target: { files: [file] } });
};

const USER_ID = '77777777-7777-4777-8777-777777777777';
const ASSIGNMENT = '88888888-8888-4888-8888-888888888888';
const ravi = {
  userId: USER_ID,
  employeeCode: 'ravi.k',
  displayName: 'Ravi Kumar',
  isActive: true,
  pinSet: true,
  assignments: [
    { id: ASSIGNMENT, roleCode: 'floor', locationId: LOC, locationCode: 'BLR-01', isActive: true },
  ],
};

describe('Users & roles', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists users with their roles and warehouses', async () => {
    renderWarehouse('/warehouse/setup/users', { 'GET /wms/users': () => [ravi] });
    const row = (await screen.findByText('Ravi Kumar')).closest('tr')!;
    expect(within(row).getByText('Floor associate · BLR-01')).toBeInTheDocument();
    expect(within(row).getByText('Set')).toBeInTheDocument();
  });

  it('adds a user with one role at one warehouse', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/users', {
      'GET /wms/users': () => [],
      'POST /wms/users': () => ({ ...ravi, displayName: 'Asha Rao' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add user' }));
    fireEvent.change(screen.getByLabelText('Employee code *'), { target: { value: 'Asha.R' } });
    fireEvent.change(screen.getByLabelText('Full name *'), { target: { value: 'Asha Rao' } });
    fireEvent.change(screen.getByLabelText('Role *'), { target: { value: 'qc' } });
    fireEvent.change(screen.getByLabelText('Warehouse *'), { target: { value: LOC } });
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/users')?.data).toEqual({
        employeeCode: 'asha.r',
        displayName: 'Asha Rao',
        assignments: [{ roleCode: 'qc', locationId: LOC }],
      }),
    );
  });

  it('does not offer "All warehouses" for the floor role', async () => {
    renderWarehouse('/warehouse/setup/users', { 'GET /wms/users': () => [] });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add user' }));
    const site = screen.getByLabelText('Warehouse *');
    expect(within(site).queryByText('All warehouses')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Role *'), { target: { value: 'ops_head' } });
    expect(within(site).getByText('All warehouses')).toBeInTheDocument();
  });

  it('removes a role and shows the server refusal for a role the actor cannot grant', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/users', {
      'GET /wms/users': () => [ravi],
      [`PATCH /wms/users/${USER_ID}/assignments/${ASSIGNMENT}`]: () => ravi,
      [`POST /wms/users/${USER_ID}/assignments`]: () => {
        throw httpError(403, 'Your role cannot grant or remove owner');
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Manage Ravi Kumar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove role' }));
    await waitFor(() =>
      expect(
        lastCall(calls, 'PATCH', `/wms/users/${USER_ID}/assignments/${ASSIGNMENT}`)?.data,
      ).toEqual({ isActive: false }),
    );
    fireEvent.change(screen.getByLabelText('Add role'), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText('At warehouse'), { target: { value: LOC } });
    fireEvent.click(screen.getByRole('button', { name: 'Add role' }));
    expect(await screen.findByText('Your role cannot grant or remove owner')).toBeInTheDocument();
  });

  it('is closed to users who cannot manage setup', async () => {
    renderWarehouse(
      '/warehouse/setup/users',
      { 'GET /wms/users': () => [] },
      { permissions: READER },
    );
    expect(await screen.findByText('Your role cannot manage users.')).toBeInTheDocument();
  });
});

describe('Product CSV import', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is reachable from the SKU list', async () => {
    renderWarehouse('/warehouse/catalogue/skus', {
      'GET /wms/catalogue/skus': () => ({ data: [], meta: { page: 1, page_size: 50, total: 0 } }),
      'GET /wms/catalogue/categories': () => [],
    });
    expect(await screen.findByRole('link', { name: 'Import CSV' })).toHaveAttribute(
      'href',
      '/warehouse/catalogue/skus/import',
    );
  });

  it('checks first, shows row problems, then imports a clean file', async () => {
    let dirty = true;
    const { calls } = renderWarehouse('/warehouse/catalogue/skus/import', {
      'POST /wms/catalogue/skus/import': () => {
        return dirty
          ? {
              ok: false,
              dryRun: true,
              rows: 2,
              created: 0,
              errors: [{ row: 3, field: 'code', message: 'duplicated in this file' }],
            }
          : { ok: true, dryRun: false, rows: 2, created: 2, errors: [] };
      },
    });
    await upload('code,name,category\nA-1,One,Snacks\nA-1,Two,Snacks\n');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check file' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check file' }));
    expect(await screen.findByText('duplicated in this file')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 2 SKUs' })).toBeDisabled();

    dirty = false;
    await upload('code,name,category\nA-1,One,Snacks\nA-2,Two,Snacks\n');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check file' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check file' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 SKUs' }));
    expect(await screen.findByRole('heading', { name: 'Import complete' })).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/catalogue/skus/import')?.data).toMatchObject({
      dryRun: false,
    });
  });
});

describe('Opening stock', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads the file in the browser and reports format problems by row', () => {
    const { lines, errors } = parseOpeningCsv(
      'sku_code,bin_code,qty,unit_cost,batch_no,expires_on\n' +
        'ser-100,a-01,120,310,B1,2027-06-30\n' +
        'SNK-200,,0,9.555,,30/06/2027\n',
    );
    expect(lines).toEqual([
      {
        skuCode: 'SER-100',
        binCode: 'A-01',
        batchNo: 'B1',
        expiresOn: '2027-06-30',
        manufacturedOn: undefined,
        state: undefined,
        qty: 120,
        unitCostPaise: '31000',
      },
    ]);
    expect(errors.map((e) => `${e.row}:${e.field}`)).toEqual([
      '3:qty',
      '3:unit_cost',
      '3:expires_on',
    ]);
  });

  it('maps server "line n" errors onto CSV rows', () => {
    expect(serverErrors('line 1: unknown SKU X-1; line 4: unknown bin Z')).toEqual([
      { row: 2, field: '', message: 'unknown SKU X-1' },
      { row: 5, field: '', message: 'unknown bin Z' },
    ]);
  });

  it('checks with a dry run, then posts the same document once', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/opening-stock',
      {
        'POST /wms/inventory/opening-balance': () => ({
          postingId: 'p1',
          replayed: false,
          lines: 1,
          batchesCreated: 1,
          dryRun: (calls.at(-1)?.data as { dryRun: boolean }).dryRun || undefined,
        }),
      },
      { permissions: [...MANAGER, 'wms.stock.adjust'] },
    );
    await upload(
      'sku_code,bin_code,qty,unit_cost,batch_no,expires_on\nSER-100,A-01,120,310,B1,2027-06-30\n',
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check file' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Post 1 lines' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check file' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Post 1 lines' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Post 1 lines' }));
    expect(
      await screen.findByRole('heading', { name: 'Opening stock posted' }),
    ).toBeInTheDocument();
    const posts = calls.filter((c) => c.url === '/wms/inventory/opening-balance');
    expect(posts.map((c) => (c.data as { dryRun: boolean }).dryRun)).toEqual([true, false]);
    const [check, real] = posts.map((c) => c.data as { documentId: string; locationId: string });
    expect(real.documentId).toBe(check.documentId);
    expect(real.locationId).toBe(LOC);
  });

  it('shows unknown SKUs from the server check against their row', async () => {
    renderWarehouse(
      '/warehouse/inventory/opening-stock',
      {
        'POST /wms/inventory/opening-balance': () => {
          throw httpError(400, 'line 1: unknown SKU NOPE-1');
        },
      },
      { permissions: [...MANAGER, 'wms.stock.adjust'] },
    );
    await upload('sku_code,qty,unit_cost\nNOPE-1,5,10\n');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check file' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check file' }));
    const row = (await screen.findByText('unknown SKU NOPE-1')).closest('tr')!;
    expect(within(row).getByText('2')).toBeInTheDocument();
  });

  it('is closed to roles that cannot adjust stock', async () => {
    renderWarehouse('/warehouse/inventory/opening-stock', {}, { permissions: MANAGER });
    expect(await screen.findByText('Your role cannot load opening stock.')).toBeInTheDocument();
  });
});
