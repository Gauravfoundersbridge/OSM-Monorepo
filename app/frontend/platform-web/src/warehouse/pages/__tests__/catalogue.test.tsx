import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { LOC, SKU, lastCall, renderWarehouse } from './harness';

const skuRow = {
  id: SKU,
  code: 'SER-100',
  name: 'Vitamin C Serum 30ml',
  category: 'Skincare',
  subCategory: 'Serums',
  brand: 'Glow',
  itemClass: 'cosmetic',
  uom: 'each',
  weightG: 80,
  mrpPaise: '89900',
  isBatchTracked: true,
  isExpiryTracked: true,
  isSerialCaptured: false,
  isBundle: false,
  abcClass: 'A',
  status: 'active',
  unitBarcode: '8901234567890',
  onHandQty: 120,
  availableQty: 100,
  reservedQty: 20,
};

const detail = {
  ...skuRow,
  lengthMm: 40,
  widthMm: 40,
  heightMm: 110,
  hsnCode: '3304',
  imageUrl: null,
  weightNeedsReview: true,
  minShelfLifeDays: 180,
  barcodes: [{ id: 'bc1', barcode: '8901234567890', kind: 'unit', qtyPer: 1 }],
  components: [],
  stock: [
    {
      locationId: LOC,
      locationCode: 'BLR-1',
      locationName: 'Bengaluru Main',
      locationKind: 'warehouse',
      onHand: 120,
      available: 100,
      sellableAvailable: 100,
      reservedUnpinned: 5,
      reserved: 20,
      qcHold: 0,
      received: 0,
      damaged: 0,
      returned: 0,
      inTransit: 0,
      availableForSale: 95,
      lastMovementAt: null,
    },
  ],
  batches: [
    {
      id: 'b1',
      batchNo: 'B2401',
      manufacturedOn: '2026-01-01',
      expiresOn: '2027-12-31',
      receivedOn: '2026-02-01',
      status: 'released',
      onHand: 120,
    },
  ],
};

const routes = {
  'GET /wms/catalogue/skus': () => ({ data: [skuRow], meta: { page: 1, page_size: 50, total: 1 } }),
  'GET /wms/catalogue/categories': () => [{ category: 'Skincare', count: 12 }],
  [`GET /wms/catalogue/skus/${SKU}`]: () => detail,
};

describe('SKU catalogue (P2-FE-05)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('redirects /catalogue to the SKU list and shows tracking flags, MRP and stock', async () => {
    renderWarehouse('/warehouse/catalogue', routes);
    expect(await screen.findByRole('heading', { name: 'SKU catalogue' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'SER-100' })).toHaveAttribute(
      'href',
      `/warehouse/catalogue/skus/${SKU}`,
    );
    expect(screen.getByText('₹899.00')).toBeInTheDocument();
    expect(screen.getByText('Batch')).toBeInTheDocument();
    expect(screen.getByText('Expiry')).toBeInTheDocument();
    // No standard cost column when the server strips cost for this user.
    expect(screen.queryByRole('columnheader', { name: /Std cost/ })).not.toBeInTheDocument();
  });

  it('searches by code/name/barcode and filters by category', async () => {
    const { calls } = renderWarehouse('/warehouse/catalogue/skus', routes);
    await screen.findByRole('link', { name: 'SER-100' });
    await screen.findByRole('option', { name: 'Skincare (12)' });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Skincare' } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Code, name or barcode' }), {
      target: { value: '8901234567890' },
    });
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/catalogue/skus')?.params).toMatchObject({
        category: 'Skincare',
        q: '8901234567890',
      }),
    );
  });

  it('shows the cost column when the server includes it', async () => {
    renderWarehouse('/warehouse/catalogue/skus', {
      ...routes,
      'GET /wms/catalogue/skus': () => ({
        data: [{ ...skuRow, standardCostPaise: '31000' }],
        meta: { page: 1, page_size: 50, total: 1 },
      }),
    });
    expect(await screen.findByText('₹310.00')).toBeInTheDocument();
  });

  it('shows SKU detail with barcodes, stock by location and batches', async () => {
    renderWarehouse(`/warehouse/catalogue/skus/${SKU}`, routes);
    expect(
      await screen.findByRole('heading', { name: 'SER-100 · Vitamin C Serum 30ml' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Needs review')).toBeInTheDocument();
    expect(screen.getAllByText('8901234567890').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: /Stock by location/ }));
    const stock = await screen.findByRole('table');
    expect(within(stock).getByText('BLR-1 · Bengaluru Main')).toBeInTheDocument();
    expect(within(stock).getByText('95')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Batches/ }));
    expect(await screen.findByText('B2401')).toBeInTheDocument();
  });
});
