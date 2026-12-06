import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { ImportOrdersPage } from './ImportOrdersPage';
import * as api from './api';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  importOrdersCsv: vi.fn(),
}));

describe('ImportOrdersPage', () => {
  it('uploads the chosen CSV and lists the per-order results', async () => {
    vi.mocked(api.importOrdersCsv).mockResolvedValue({
      totalRows: 3,
      totalOrders: 2,
      created: 1,
      duplicates: 0,
      failed: 1,
      results: [
        { orderNumber: 'WEB-1', lines: [2, 3], outcome: 'created', orderId: 'o-1' },
        {
          orderNumber: 'WEB-2',
          lines: [4],
          outcome: 'failed',
          errors: ['customerPhone must be a 10-digit Indian mobile'],
        },
      ],
    });
    render(
      <MemoryRouter>
        <ImportOrdersPage />
      </MemoryRouter>,
    );
    const importButton = screen.getByRole('button', { name: 'Import orders' });
    expect(importButton).toBeDisabled();
    const file = new File(['order_number\n'], 'orders.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
    fireEvent.click(importButton);
    expect(await screen.findByRole('region', { name: 'Import results' })).toBeInTheDocument();
    expect(api.importOrdersCsv).toHaveBeenCalledWith(file);
    expect(screen.getByRole('link', { name: 'WEB-1' })).toHaveAttribute('href', '/orders/o-1');
    expect(screen.getByText('customerPhone must be a 10-digit Indian mobile')).toBeInTheDocument();
  });

  it('rejects non-CSV files', () => {
    render(
      <MemoryRouter>
        <ImportOrdersPage />
      </MemoryRouter>,
    );
    const file = new File(['x'], 'orders.xlsx');
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a .csv file');
  });
});
