import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { BIN, LOC, binRow, httpError, lastCall, renderWarehouse } from './harness';

const KITTER = ['wms.read', 'wms.kitting.execute'];
const KIT = 'b1000000-0000-4000-8000-000000000001';

const page = (data: unknown[]) => ({ data, meta: { page: 1, page_size: 50, total: data.length } });

const order = (over: Record<string, unknown> = {}) => ({
  id: KIT,
  orderNo: 'KO-BLR-1-0001',
  locationId: LOC,
  locationCode: 'BLR-1',
  kind: 'build',
  bundleSkuId: 'k1',
  bundleSkuCode: 'GIFT-BOX',
  bundleSkuName: 'Gift box',
  qty: 5,
  outputBinId: BIN,
  outputBinCode: 'PICK-01-01-A-1',
  sourceBinId: null,
  sourceBinCode: null,
  outputBatchId: null,
  outputBatchNo: null,
  outputExpiresOn: null,
  status: 'draft',
  executedBy: null,
  executedByName: null,
  executedAt: null,
  note: null,
  createdAt: '2026-12-19T10:00:00Z',
  version: 1,
  components: [
    {
      skuId: 's1',
      skuCode: 'TEA-250',
      skuName: 'Green tea',
      perKit: 2,
      requiredQty: 10,
      availableQty: 40,
      short: false,
    },
  ],
  lines: [
    {
      id: null,
      componentSkuId: 's1',
      skuCode: 'TEA-250',
      batchId: 'bt1',
      batchNo: 'B1',
      expiresOn: '2027-03-01',
      fromBinId: 'b2',
      fromBinCode: 'PICK-02',
      toBinId: null,
      toBinCode: null,
      qty: 10,
    },
  ],
  ...over,
});

const bundle = {
  bundleSkuId: 'k1',
  code: 'GIFT-BOX',
  name: 'Gift box',
  components: [{ skuId: 's1', code: 'TEA-250', name: 'Green tea', qty: 2 }],
  buildable: 20,
  onHand: 3,
};

describe('Kitting (P9-FE-01)', () => {
  it('lists orders and creates a build order from a bundle', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/kitting',
      {
        'GET /wms/kitting': () => page([order()]),
        'GET /wms/kitting/bundles': () => [bundle],
        'GET /wms/bins': () => page([binRow]),
        'POST /wms/kitting': () => order(),
        [`GET /wms/kitting/${KIT}`]: () => order(),
      },
      { permissions: KITTER },
    );
    expect(await screen.findByRole('link', { name: 'KO-BLR-1-0001' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New kitting order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New kitting order' });
    await within(dialog).findByRole('option', { name: /GIFT-BOX — Gift box \(can build 20/ });
    fireEvent.change(within(dialog).getByLabelText('Bundle'), { target: { value: 'k1' } });
    fireEvent.change(within(dialog).getByLabelText('Quantity (kits)'), { target: { value: '5' } });
    expect(within(dialog).getByRole('table', { name: 'Components' })).toHaveTextContent('10');
    await within(dialog).findByRole('option', { name: /PICK-01-01-A-1/ });
    fireEvent.change(within(dialog).getByLabelText('Output bin (for the bundles)'), {
      target: { value: BIN },
    });
    fireEvent.change(within(dialog).getByLabelText(/Labour cost per kit/), {
      target: { value: '12.5' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create order' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/kitting')?.data).toEqual({
        locationId: LOC,
        kind: 'build',
        bundleSkuId: 'k1',
        qty: 5,
        outputBinId: BIN,
        labourCostPaise: '1250',
      }),
    );
    expect(lastCall(calls, 'GET', '/wms/kitting/bundles')!.params).toEqual({ location_id: LOC });
    expect(
      await screen.findByRole('heading', { name: 'Kitting KO-BLR-1-0001' }),
    ).toBeInTheDocument();
  });

  it('needs a source bin to break bundles', async () => {
    renderWarehouse(
      '/warehouse/kitting',
      {
        'GET /wms/kitting': () => page([]),
        'GET /wms/kitting/bundles': () => [bundle],
        'GET /wms/bins': () => page([binRow]),
      },
      { permissions: KITTER },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'New kitting order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New kitting order' });
    fireEvent.change(within(dialog).getByLabelText('Kind'), { target: { value: 'break' } });
    await within(dialog).findByRole('option', { name: /GIFT-BOX/ });
    fireEvent.change(within(dialog).getByLabelText('Bundle'), { target: { value: 'k1' } });
    fireEvent.change(within(dialog).getByLabelText('Quantity (kits)'), { target: { value: '2' } });
    await within(dialog).findAllByRole('option', { name: /PICK-01-01-A-1/ });
    fireEvent.change(within(dialog).getByLabelText('Output bin (for the components)'), {
      target: { value: BIN },
    });
    expect(within(dialog).queryByLabelText(/Labour cost/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Create order' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Source bin (holding the bundles)'), {
      target: { value: BIN },
    });
    expect(within(dialog).getByRole('button', { name: 'Create order' })).toBeEnabled();
  });

  it('shows components and planned lines, then executes', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/kitting/${KIT}`,
      {
        [`GET /wms/kitting/${KIT}`]: () => order(),
        [`POST /wms/kitting/${KIT}/execute`]: () =>
          order({ status: 'completed', outputBatchNo: 'KIT-0001' }),
      },
      { permissions: KITTER },
    );
    expect(await screen.findByText('Planned lines (FEFO)')).toBeInTheDocument();
    expect(screen.getByText('PICK-02')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Execute' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/kitting/${KIT}/execute`)?.data).toMatchObject({
        clientEventId: expect.stringMatching(/^kit-execute-/),
      }),
    );
  });

  it('shows a components-short refusal loudly', async () => {
    renderWarehouse(
      `/warehouse/kitting/${KIT}`,
      {
        [`GET /wms/kitting/${KIT}`]: () =>
          order({
            components: [{ ...order().components[0], availableQty: 4, short: true }],
          }),
        [`POST /wms/kitting/${KIT}/execute`]: () => {
          throw httpError(409, 'COMPONENTS_SHORT: TEA-250 needs 10, 4 available');
        },
      },
      { permissions: KITTER },
    );
    expect(await screen.findByText('Components short.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Execute' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'COMPONENTS_SHORT: TEA-250 needs 10, 4 available',
    );
  });

  it('hides actions without the kitting permission', async () => {
    renderWarehouse(
      `/warehouse/kitting/${KIT}`,
      { [`GET /wms/kitting/${KIT}`]: () => order() },
      { permissions: ['wms.read'] },
    );
    await screen.findByText('Planned lines (FEFO)');
    expect(screen.queryByRole('button', { name: 'Execute' })).not.toBeInTheDocument();
  });
});
