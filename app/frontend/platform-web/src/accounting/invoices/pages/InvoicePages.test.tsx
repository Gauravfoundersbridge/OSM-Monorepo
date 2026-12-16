import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { vi } from 'vitest';
import * as contactsApi from '../../contacts/contactsApi';
import { Contact, Item } from '../../contacts/contactTypes';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as taxApi from '../../tax/taxApi';
import { GstComputation, GstRegistration, TaxRate } from '../../tax/taxTypes';
import * as api from '../invoicesApi';
import { InvoiceView } from '../invoiceTypes';
import { InvoiceDetailPage } from './InvoiceDetailPage';
import { InvoiceFormPage } from './InvoiceFormPage';

vi.mock('../invoicesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../invoicesApi')>()),
  createInvoice: vi.fn(),
  postInvoice: vi.fn(),
  getInvoice: vi.fn(),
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

const nykaa = {
  id: 'c1',
  displayName: 'Nykaa Retail',
  gstTreatment: 'registered',
  gstin: '07AAPFU0939F1ZX',
  placeOfSupply: '07',
  shippingAddress: null,
  paymentTermsDays: 30,
  creditLimitPaise: 5000000,
  creditHold: false,
  isActive: true,
} as unknown as Contact;
const serum = {
  id: 'i1',
  itemType: 'goods',
  name: 'Face Serum',
  hsnSac: '33049910',
  unit: 'pcs',
  salesPricePaise: 49900,
  taxCode: 'GST18',
  salesAccountId: 'a4000',
} as unknown as Item;
const registration = {
  id: 'r1',
  gstin: '27AAACG1234K1ZT',
  stateCode: '27',
  isPrimary: true,
} as GstRegistration;
const gst = {
  supplyType: 'inter',
  zeroRated: false,
  placeOfSupply: '07',
  lines: [{ index: 1, taxablePaise: 99800, igstPaise: 17964, totalPaise: 117764 }],
  totals: {
    taxablePaise: 99800,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 17964,
    cessPaise: 0,
    roundOffPaise: 36,
    totalPaise: 117800,
  },
  issues: [],
  einvoiceRequired: true,
} as unknown as GstComputation;
const posted = {
  id: 'inv1',
  invoiceNo: null,
  status: 'draft',
  displayStatus: 'draft',
  customerId: 'c1',
  customerName: 'Nykaa Retail',
  invoiceDate: '2026-12-10',
  dueDate: '2027-01-09',
  gstTreatment: 'b2b',
  placeOfSupply: '07',
  lines: [],
  subtotalPaise: 99800,
  discountPaise: 0,
  overallDiscountPaise: 0,
  taxablePaise: 99800,
  cgstPaise: 0,
  sgstPaise: 0,
  igstPaise: 17964,
  cessPaise: 0,
  roundOffPaise: 36,
  totalPaise: 117800,
  balancePaise: 117800,
  issues: [],
} as unknown as InvoiceView;

beforeEach(() => {
  vi.mocked(contactsApi.listContacts).mockResolvedValue({
    items: [nykaa],
    total: 1,
    page: 1,
    pageSize: 500,
  });
  vi.mocked(contactsApi.listItems).mockResolvedValue({
    items: [serum],
    total: 1,
    page: 1,
    pageSize: 500,
  });
  vi.mocked(taxApi.listGstRegistrations).mockResolvedValue([registration]);
  vi.mocked(taxApi.listTaxRates).mockResolvedValue([
    { id: 't18', code: 'GST18', name: 'GST 18%' },
  ] as TaxRate[]);
  vi.mocked(taxApi.computeGst).mockReset().mockResolvedValue(gst);
  vi.mocked(api.createInvoice).mockReset().mockResolvedValue(posted);
  vi.mocked(api.postInvoice).mockReset();
});

describe('Invoice form', () => {
  it('fills from customer and item, previews GST live, and saves the draft', async () => {
    renderWithEntity(<InvoiceFormPage />);
    fireEvent.change(await screen.findByRole('combobox', { name: /^Customer\*/ }), {
      target: { value: 'c1' },
    });
    fireEvent.change(screen.getByLabelText('Item for line 1'), { target: { value: 'i1' } });
    expect(screen.getByLabelText('Rate for line 1')).toHaveValue('499');
    fireEvent.change(screen.getByLabelText('Quantity for line 1'), { target: { value: '2' } });

    await waitFor(() => expect(taxApi.computeGst).toHaveBeenCalled());
    expect(vi.mocked(taxApi.computeGst).mock.lastCall?.[0]).toMatchObject({
      treatment: 'b2b',
      placeOfSupply: '07',
      counterpartyGstin: '07AAPFU0939F1ZX',
      lines: [{ taxCode: 'GST18', taxableValuePaise: 99800, hsnSac: '33049910' }],
    });
    expect(await screen.findByText('₹1,178.00')).toBeInTheDocument();
    expect(screen.getByLabelText('Due date')).toHaveValue(
      new Date(
        Date.parse(
          `${(screen.getByLabelText('Invoice date*') as HTMLInputElement).value}T00:00:00Z`,
        ) +
          30 * 86400000,
      )
        .toISOString()
        .slice(0, 10),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' }));
    await waitFor(() => expect(api.createInvoice).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createInvoice).mock.calls[0][1]).toMatchObject({
      customerId: 'c1',
      gstRegistrationId: 'r1',
      paymentTermsDays: 30,
      lines: [
        { itemId: 'i1', quantity: 2, unitPricePaise: 49900, taxCode: 'GST18', accountId: 'a4000' },
      ],
    });
    expect(api.postInvoice).not.toHaveBeenCalled();
  });

  it('shows the problems before saving', async () => {
    renderWithEntity(<InvoiceFormPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save and Post' }));
    expect(await screen.findByText('Choose a customer')).toBeInTheDocument();
    expect(screen.getByText('Add at least one line')).toBeInTheDocument();
    expect(api.createInvoice).not.toHaveBeenCalled();
  });
});

describe('Invoice view', () => {
  it('offers to post over the credit limit when posting is refused for it', async () => {
    vi.mocked(api.getInvoice).mockResolvedValue(posted);
    const refusal = new AxiosError('422', '422', undefined, undefined, {
      status: 422,
      data: { exceptionMessage: 'invoice.credit_limit: above the credit limit' },
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
    });
    vi.mocked(api.postInvoice)
      .mockRejectedValueOnce(refusal)
      .mockResolvedValueOnce({
        ...posted,
        status: 'posted',
        displayStatus: 'unpaid',
        invoiceNo: 'INV/26-27/00001',
      });
    renderWithEntity(<InvoiceDetailPage />, { path: '/:id', route: '/inv1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Post' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Post anyway' }));
    expect(await screen.findByRole('heading', { name: /INV\/26-27\/00001/ })).toBeInTheDocument();
    expect(vi.mocked(api.postInvoice).mock.calls).toEqual([['inv1'], ['inv1', true]]);
  });
});
