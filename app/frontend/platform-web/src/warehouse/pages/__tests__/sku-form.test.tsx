import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { EMPTY_SKU, rupeesToPaise, toSkuInput, validateSku } from '../catalogue/sku-form-utils';
import { READER, SKU, httpError, lastCall, renderWarehouse } from './harness';

const list = () => ({ data: [], meta: { page: 1, page_size: 50, total: 0 } });
const detail = {
  id: SKU,
  code: 'SER-100',
  name: 'Vitamin C Serum 30ml',
  category: 'Skincare',
  subCategory: 'Serums',
  brand: 'Glow',
  itemClass: 'cosmetic',
  uom: 'each',
  weightG: 80,
  lengthMm: 40,
  widthMm: 40,
  heightMm: 110,
  mrpPaise: '89950',
  standardCostPaise: '31000',
  hsnCode: '3304',
  imageUrl: null,
  weightNeedsReview: false,
  isBatchTracked: true,
  isExpiryTracked: true,
  isSerialCaptured: false,
  minShelfLifeDays: 180,
  isBundle: false,
  abcClass: 'A',
  status: 'active',
  barcodes: [{ id: 'bc1', barcode: '8901234567890', kind: 'unit', qtyPer: 1 }],
  components: [],
  stock: [{ locationId: 'l1', onHand: 120 }],
  batches: [],
  version: 3,
};
const routes = {
  'GET /wms/catalogue/skus': list,
  'GET /wms/catalogue/categories': () => [{ category: 'Skincare', count: 12 }],
  [`GET /wms/catalogue/skus/${SKU}`]: () => detail,
};

describe('SKU form rules', () => {
  it('converts rupees to paise without float rounding', () => {
    expect(rupeesToPaise('899.5')).toBe('89950');
    expect(rupeesToPaise('0.07')).toBe('7');
    expect(rupeesToPaise('1200')).toBe('120000');
  });

  it('flags required fields, bad numbers and duplicate barcodes', () => {
    const errors = validateSku(
      {
        ...EMPTY_SKU,
        code: 'bad code',
        mrp: '12.345',
        hsnCode: '12',
        barcodes: [
          { barcode: '8901234567890', kind: 'unit', qtyPer: '1' },
          { barcode: '8901234567890', kind: 'case', qtyPer: '0' },
        ],
      },
      true,
    );
    expect(Object.keys(errors).sort()).toEqual(
      ['barcode-1', 'category', 'code', 'hsnCode', 'mrp', 'name', 'qtyPer-1'].sort(),
    );
  });

  it('turns batch tracking on with expiry and drops blank optional fields', () => {
    const body = toSkuInput(
      { ...EMPTY_SKU, code: 'NEW-1', name: 'New', category: 'Snacks', isExpiryTracked: true },
      true,
      false,
    );
    expect(body).toEqual({
      code: 'NEW-1',
      name: 'New',
      category: 'Snacks',
      itemClass: 'general',
      uom: 'each',
      isBatchTracked: true,
      isExpiryTracked: true,
      isSerialCaptured: false,
      barcodes: [],
    });
  });
});

describe('SKU form screen', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows "New SKU" on the list only to users who manage setup', async () => {
    renderWarehouse('/warehouse/catalogue/skus', routes);
    expect(await screen.findByRole('link', { name: '+ New SKU' })).toHaveAttribute(
      'href',
      '/warehouse/catalogue/skus/new',
    );
  });

  it('hides "New SKU" from read-only users', async () => {
    renderWarehouse('/warehouse/catalogue/skus', routes, { permissions: READER });
    expect(await screen.findByRole('heading', { name: 'SKU catalogue' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '+ New SKU' })).not.toBeInTheDocument();
  });

  it('creates a SKU with a category, price and barcode, then opens it', async () => {
    const { calls } = renderWarehouse('/warehouse/catalogue/skus/new', {
      ...routes,
      'POST /wms/catalogue/skus': () => ({ id: SKU, code: 'SNK-200' }),
    });
    expect(await screen.findByRole('heading', { name: 'New SKU' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('SKU code *'), { target: { value: 'snk-200' } });
    fireEvent.change(screen.getByLabelText('Product name *'), {
      target: { value: 'Masala Chips 50g' },
    });
    fireEvent.change(screen.getByLabelText('Category *'), { target: { value: 'Snacks' } });
    fireEvent.change(screen.getByLabelText('MRP (₹)'), { target: { value: '20.50' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Add barcode' }));
    fireEvent.change(screen.getByLabelText('Barcode'), { target: { value: '8900000000017' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create SKU' }));

    await waitFor(() => expect(lastCall(calls, 'POST', '/wms/catalogue/skus')).toBeDefined());
    expect(lastCall(calls, 'POST', '/wms/catalogue/skus')?.data).toMatchObject({
      code: 'SNK-200',
      name: 'Masala Chips 50g',
      category: 'Snacks',
      mrpPaise: '2050',
      barcodes: [{ barcode: '8900000000017', kind: 'unit', qtyPer: 1 }],
    });
    expect(
      await screen.findByRole('heading', { name: 'SER-100 · Vitamin C Serum 30ml' }),
    ).toBeInTheDocument();
  });

  it('does not submit until required fields are filled', async () => {
    const { calls } = renderWarehouse('/warehouse/catalogue/skus/new', routes);
    fireEvent.click(await screen.findByRole('button', { name: 'Create SKU' }));
    expect(await screen.findByText('Choose or type a category.')).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/catalogue/skus')).toBeUndefined();
  });

  it('shows a duplicate code next to the code field', async () => {
    renderWarehouse('/warehouse/catalogue/skus/new', {
      ...routes,
      'POST /wms/catalogue/skus': () => {
        throw httpError(409, 'DUPLICATE_CODE: SKU or barcode for SER-100 already exists');
      },
    });
    fireEvent.change(await screen.findByLabelText('SKU code *'), { target: { value: 'SER-100' } });
    fireEvent.change(screen.getByLabelText('Product name *'), { target: { value: 'Dup' } });
    fireEvent.change(screen.getByLabelText('Category *'), { target: { value: 'Skincare' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create SKU' }));
    expect(
      await screen.findByText('That SKU code or one of its barcodes is already used.'),
    ).toBeInTheDocument();
  });

  it('edits a SKU with its version, keeps the code fixed and locks tracking while stock exists', async () => {
    const { calls } = renderWarehouse(`/warehouse/catalogue/skus/${SKU}/edit`, {
      ...routes,
      [`PATCH /wms/catalogue/skus/${SKU}`]: () => ({ id: SKU, code: 'SER-100' }),
    });
    expect(await screen.findByRole('heading', { name: 'Edit SER-100' })).toBeInTheDocument();
    expect(screen.getByLabelText('SKU code *')).toBeDisabled();
    expect(screen.getByLabelText(/Expiry tracked/)).toBeDisabled();
    expect(screen.getByLabelText('MRP (₹)')).toHaveValue('899.50');
    expect(screen.getByLabelText('Standard cost (₹)')).toHaveValue('310');
    fireEvent.change(screen.getByLabelText('Product name *'), {
      target: { value: 'Vitamin C Serum 30 ml' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/catalogue/skus/${SKU}`)?.data).toMatchObject({
        name: 'Vitamin C Serum 30 ml',
        version: 3,
        status: 'active',
        mrpPaise: '89950',
        standardCostPaise: '31000',
      }),
    );
    expect(lastCall(calls, 'PATCH', `/wms/catalogue/skus/${SKU}`)?.data).not.toHaveProperty('code');
  });
});
