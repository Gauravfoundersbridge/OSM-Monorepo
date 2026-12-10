import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import * as ledgerApi from '../../api';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as taxApi from '../../tax/taxApi';
import { TaxRate } from '../../tax/taxTypes';
import * as api from '../contactsApi';
import { Item } from '../contactTypes';
import { ItemsPage } from './ItemsPage';

vi.mock('../contactsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../contactsApi')>()),
  listItems: vi.fn(),
  createItem: vi.fn(),
}));
vi.mock('../../tax/taxApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../tax/taxApi')>()),
  listTaxRates: vi.fn(),
}));
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api')>()),
  listAccounts: vi.fn().mockResolvedValue([]),
  accountTypes: vi.fn().mockResolvedValue([]),
}));

const serum = {
  id: 'i1',
  itemType: 'goods',
  name: 'Face Serum',
  sku: 'SER-30',
  unit: 'pcs',
  hsnSac: '33049910',
  taxCode: 'GST18',
  isSellable: true,
  salesPricePaise: 49900,
  isPurchasable: false,
  purchasePricePaise: null,
  isActive: true,
  version: 1,
} as Item;

beforeEach(() => {
  vi.mocked(api.listItems).mockResolvedValue({ items: [serum], total: 1, page: 1, pageSize: 50 });
  vi.mocked(api.createItem).mockReset().mockResolvedValue(serum);
  vi.mocked(taxApi.listTaxRates).mockResolvedValue([
    { id: 'r5', code: 'GST5', name: 'GST 5%' },
    { id: 'r18', code: 'GST18', name: 'GST 18%' },
  ] as TaxRate[]);
  void ledgerApi;
});

describe('Items', () => {
  it('lists items with HSN, tax and price', async () => {
    renderWithEntity(<ItemsPage />);
    expect(await screen.findByRole('button', { name: 'Face Serum' })).toBeInTheDocument();
    expect(screen.getByText('33049910')).toBeInTheDocument();
    expect(screen.getByText('₹499.00')).toBeInTheDocument();
  });

  it('creates a service with SAC, GST rate and price in paise', async () => {
    renderWithEntity(<ItemsPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New item' }));
    fireEvent.click(screen.getByLabelText('Service'));
    fireEvent.change(screen.getByLabelText('Name*'), { target: { value: 'Shipping' } });
    fireEvent.change(screen.getByLabelText('SAC code'), { target: { value: '3304' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Services use a SAC code, which starts with 99'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('SAC code'), { target: { value: '996812' } });
    await screen.findByRole('option', { name: 'GST 5%' });
    fireEvent.change(screen.getByRole('combobox', { name: /^GST rate/ }), {
      target: { value: 'GST5' },
    });
    fireEvent.change(screen.getByLabelText('Selling price (₹)'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createItem).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createItem).mock.calls[0]).toEqual([
      'ent-1',
      expect.objectContaining({
        itemType: 'service',
        name: 'Shipping',
        hsnSac: '996812',
        taxCode: 'GST5',
        salesPricePaise: 5000,
        isPurchasable: false,
      }),
    ]);
  });
});
