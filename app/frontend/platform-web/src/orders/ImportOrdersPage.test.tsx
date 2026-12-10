import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { ImportOrdersPage } from './ImportOrdersPage';
import * as api from './api';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  previewImport: vi.fn(),
  startImportJob: vi.fn(),
  getImportJob: vi.fn(),
  listImportMappings: vi.fn(() => Promise.resolve([])),
  saveImportMapping: vi.fn((m) => Promise.resolve(m)),
  downloadImportErrors: vi.fn(() => Promise.resolve()),
}));

const columns = [
  'Order #',
  'Pay',
  'Name',
  'Mobile',
  'Address',
  'City',
  'State',
  'PIN',
  'SKU',
  'Item',
  'Qty',
  'Price',
];
const fullMapping = {
  orderNo: 'Order #',
  paymentMode: 'Pay',
  customerName: 'Name',
  customerPhone: 'Mobile',
  line1: 'Address',
  city: 'City',
  state: 'State',
  pincode: 'PIN',
  sku: 'SKU',
  title: 'Item',
  qty: 'Qty',
  unitPrice: 'Price',
};

function renderPage() {
  render(
    <MemoryRouter>
      <ImportOrdersPage />
    </MemoryRouter>,
  );
}

const choose = (name = 'orders.csv') =>
  fireEvent.change(screen.getByLabelText('Order file'), {
    target: { files: [new File(['x'], name, { type: 'text/csv' })] },
  });

describe('ImportOrdersPage', () => {
  afterEach(() => vi.useRealTimers());

  it('walks upload → mapping → preview → job progress → result', async () => {
    const { unitPrice: _price, ...withoutPrice } = fullMapping; // eslint-disable-line @typescript-eslint/no-unused-vars
    vi.mocked(api.previewImport).mockResolvedValue({
      previewId: 'pv-1',
      columns,
      suggestedMapping: withoutPrice,
      sampleRows: [
        [
          'WEB-1',
          'cod',
          'Asha',
          '9876543210',
          '12 MG Rd',
          'Pune',
          'MH',
          '411001',
          'MUG',
          'Mug',
          '1',
          '250',
        ],
        [
          'WEB-2',
          'cod',
          'Ravi',
          '9876543211',
          '1 Main',
          'Pune',
          'MH',
          '41100',
          'MUG',
          'Mug',
          '1',
          '250',
        ],
      ],
      rowCount: 2,
      errors: [{ row: 3, field: 'pincode', message: 'Pincode must be 6 digits' }],
    });
    vi.mocked(api.startImportJob).mockResolvedValue({ jobId: 'job-1', status: 'queued' });
    vi.mocked(api.getImportJob).mockResolvedValue({
      status: 'done',
      total: 2,
      created: 1,
      duplicates: 0,
      failed: 1,
    });

    renderPage();
    const steps = screen.getByRole('list', { name: 'Import steps' });
    expect(within(steps).getByText('Upload').closest('li')).toHaveAttribute('aria-current', 'step');
    const next = screen.getByRole('button', { name: 'Next: map columns' });
    expect(next).toBeDisabled();
    choose();
    fireEvent.click(next);

    // Mapping: dropdowns preselected from suggestedMapping; a missing required field blocks.
    const mappingCard = await screen.findByRole('region', { name: 'Column mapping' });
    expect(within(mappingCard).getByLabelText('Column for Order number')).toHaveValue('Order #');
    fireEvent.click(screen.getByRole('button', { name: 'Next: preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Unit price (₹)');
    fireEvent.change(within(mappingCard).getByLabelText('Column for Unit price (₹)'), {
      target: { value: 'Price' },
    });
    fireEvent.change(screen.getByLabelText('Mapping name'), { target: { value: 'Website' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save mapping' }));
    expect(await screen.findByText('Saved mapping “Website”.')).toBeInTheDocument();
    expect(api.saveImportMapping).toHaveBeenCalledWith({ name: 'Website', mapping: fullMapping });

    fireEvent.click(screen.getByRole('button', { name: 'Next: preview' }));
    const previewCard = await screen.findByRole('region', { name: 'Import preview' });
    expect(api.previewImport).toHaveBeenLastCalledWith(expect.any(File), fullMapping);
    expect(within(previewCard).getByRole('alert')).toHaveTextContent(
      'Row 3, pincode: Pincode must be 6 digits',
    );
    expect(within(previewCard).getByText('41100').closest('tr')).toHaveClass('row-error');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole('button', { name: 'Start import' }));
    expect(await screen.findByRole('progressbar', { name: 'Import progress' })).toBeInTheDocument();
    expect(api.startImportJob).toHaveBeenCalledWith({ previewId: 'pv-1' }, fullMapping);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });

    const result = await screen.findByRole('region', { name: 'Import result' });
    expect(api.getImportJob).toHaveBeenCalledWith('job-1');
    expect(within(result).getByText('Orders created').nextSibling).toHaveTextContent('1');
    fireEvent.click(within(result).getByRole('button', { name: 'Download errors file' }));
    expect(api.downloadImportErrors).toHaveBeenCalledWith('job-1');
  });

  it('rejects files that are not CSV or Excel', () => {
    renderPage();
    choose('orders.pdf');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a CSV or Excel file');
  });
});
