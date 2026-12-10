import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import * as contactsApi from '../../contacts/contactsApi';
import { Contact, Item } from '../../contacts/contactTypes';
import { InvoiceView } from '../../invoices/invoiceTypes';
import * as taxApi from '../../tax/taxApi';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as api from '../salesDocsApi';
import { RecurringInvoiceView, SalesDocView } from '../salesDocTypes';
import { RecurringInvoiceDetailPage } from './RecurringInvoicePages';
import { SalesDocDetailPage } from './SalesDocDetailPage';
import { SalesDocFormPage } from './SalesDocFormPage';
import { SalesDocsPage } from './SalesDocsPage';

vi.mock('../salesDocsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../salesDocsApi')>()),
  listSalesDocs: vi.fn(),
  getSalesDoc: vi.fn(),
  createSalesDoc: vi.fn(),
  salesDocAction: vi.fn(),
  convertToInvoice: vi.fn(),
  getRecurringInvoice: vi.fn(),
  recurringAction: vi.fn(),
}));
vi.mock('../../contacts/contactsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contacts/contactsApi')>()),
  listContacts: vi.fn(),
  listItems: vi.fn(),
}));
vi.mock('../../tax/taxApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../tax/taxApi')>()),
  listGstRegistrations: vi.fn(),
  listTaxRates: vi.fn(),
  computeGst: vi.fn(),
}));

const order = {
  id: 'so1',
  kind: 'sales_order',
  documentNo: 'SO/26-27/00001',
  documentDate: '2026-12-01',
  status: 'open',
  displayStatus: 'partially_invoiced',
  customerId: 'c1',
  customerName: 'Nykaa Retail',
  referenceNo: 'PO-4521',
  expectedDate: '2026-12-20',
  expiryDate: null,
  challanType: null,
  gstTreatment: 'b2b',
  placeOfSupply: '07',
  customerGstin: null,
  taxablePaise: 50_000_00,
  cgstPaise: 0,
  sgstPaise: 0,
  igstPaise: 9_000_00,
  cessPaise: 0,
  roundOffPaise: 0,
  totalPaise: 59_000_00,
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      description: 'Face Serum',
      quantity: 10,
      invoicedQuantity: 6,
      unitPricePaise: 5_000_00,
      taxablePaise: 50_000_00,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 9_000_00,
      cessPaise: 0,
      amountPaise: 59_000_00,
      rateBp: 1800,
      taxCode: 'GST18',
    },
  ],
  actions: ['convert_to_invoice', 'close'],
  invoices: [
    {
      id: 'inv1',
      invoiceNo: 'INV/26-27/00001',
      invoiceDate: '2026-12-09',
      status: 'posted',
      totalPaise: 35_400_00,
    },
  ],
  issues: [],
  sourceDocumentId: null,
  sourceDocumentNo: null,
  convertedDocumentId: null,
  convertedDocumentNo: null,
  statusNote: null,
} as unknown as SalesDocView;

beforeEach(() => {
  vi.mocked(contactsApi.listContacts).mockResolvedValue({
    items: [
      {
        id: 'c1',
        displayName: 'Nykaa Retail',
        isActive: true,
        gstTreatment: 'registered',
      } as Contact,
    ],
    total: 1,
    page: 1,
    pageSize: 500,
  });
  vi.mocked(contactsApi.listItems).mockResolvedValue({
    items: [{ id: 'i1', name: 'Face Serum', isActive: true } as Item],
    total: 1,
    page: 1,
    pageSize: 500,
  });
  vi.mocked(taxApi.listGstRegistrations).mockResolvedValue([
    { id: 'g1', gstin: '27AAACG1234K1ZT', stateCode: '27', isPrimary: true },
  ] as never);
  vi.mocked(taxApi.listTaxRates).mockResolvedValue([]);
  vi.mocked(api.getSalesDoc).mockResolvedValue(order);
  vi.mocked(api.convertToInvoice)
    .mockReset()
    .mockResolvedValue({ id: 'inv2' } as InvoiceView);
});

describe('Sales order view', () => {
  it('shows what is invoiced and invoices the rest in part', async () => {
    renderWithEntity(<SalesDocDetailPage kind="sales_order" />, { path: '/:id', route: '/so1' });
    expect(await screen.findByText('Partly invoiced')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INV/26-27/00001' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Convert to invoice' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invoice SO/26-27/00001' });
    const qty = within(dialog).getByLabelText('Invoice now for line 1');
    expect(qty).toHaveValue('4');
    fireEvent.change(qty, { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create draft invoice' }));
    expect(await within(dialog).findByText('Line 1: only 4 left to invoice')).toBeInTheDocument();

    fireEvent.change(qty, { target: { value: '3' } });
    fireEvent.click(within(dialog).getByLabelText(/Post it now/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create and post invoice' }));
    await waitFor(() => expect(api.convertToInvoice).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.convertToInvoice).mock.calls[0]).toEqual([
      'so1',
      expect.objectContaining({ lines: [{ lineId: 'l1', quantity: 3 }], post: true }),
    ]);
    expect(await screen.findByText('navigated away')).toBeInTheDocument();
  });
});

describe('Lists and forms per kind', () => {
  it('challans have their own tabs and the form asks for the type', async () => {
    vi.mocked(api.listSalesDocs).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 50,
      counts: { all: 0 },
    });
    renderWithEntity(<SalesDocsPage kind="challan" />);
    expect(await screen.findByRole('heading', { name: 'Delivery Challans' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Returned/ })).toBeInTheDocument();
    expect(vi.mocked(api.listSalesDocs).mock.calls[0][1]).toBe('challan');
  });

  it('a new challan without a type is refused before saving', async () => {
    renderWithEntity(<SalesDocFormPage kind="challan" />);
    fireEvent.change(await screen.findByRole('combobox', { name: /^Customer\*/ }), {
      target: { value: 'c1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' }));
    expect(await screen.findByText('Choose the challan type')).toBeInTheDocument();
    expect(api.createSalesDoc).not.toHaveBeenCalled();
  });
});

describe('Recurring invoice view', () => {
  it('shows the last problem and runs now', async () => {
    const profile = {
      id: 'r1',
      name: 'Monthly retainer',
      customerId: 'c1',
      customerName: 'Retainer Client',
      frequency: 'monthly',
      every: 1,
      startDate: '2026-10-01',
      endDate: null,
      nextRunDate: '2026-12-01',
      lastRunDate: '2026-11-01',
      runsCount: 2,
      status: 'active',
      action: 'post',
      referenceNo: null,
      lines: [{ description: 'Retainer', quantity: 1 }],
      totalPaise: 29_500_00,
      lastError: '2026-12-01: invoice.invalid: Retainer Client is inactive',
      invoices: [
        {
          id: 'i2',
          invoiceNo: 'INV/26-27/00002',
          invoiceDate: '2026-11-01',
          status: 'posted',
          totalPaise: 29_500_00,
        },
      ],
    } as unknown as RecurringInvoiceView;
    vi.mocked(api.getRecurringInvoice).mockResolvedValue(profile);
    vi.mocked(api.recurringAction).mockResolvedValue({ ...profile, lastError: null, runsCount: 3 });
    renderWithEntity(<RecurringInvoiceDetailPage />, { path: '/:id', route: '/r1' });
    expect(await screen.findByText(/Retainer Client is inactive/)).toBeInTheDocument();
    expect(
      screen.getByText('Every month from 01 Oct 2026, no end date', { exact: false }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    await waitFor(() => expect(api.recurringAction).toHaveBeenCalledWith('r1', 'run'));
    await waitFor(() =>
      expect(screen.queryByText(/Retainer Client is inactive/)).not.toBeInTheDocument(),
    );
  });
});
