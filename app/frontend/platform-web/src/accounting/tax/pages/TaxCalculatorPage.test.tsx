import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as api from '../taxApi';
import { GstComputation, GstRegistration, TaxRate } from '../taxTypes';
import { TaxCalculatorPage } from './TaxCalculatorPage';

vi.mock('../taxApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../taxApi')>()),
  listGstRegistrations: vi.fn(),
  listTaxRates: vi.fn(),
  computeGst: vi.fn(),
  tdsSections: vi.fn(),
  computeTds: vi.fn(),
}));

const registration = {
  id: 'reg-1',
  gstin: '27AAACG1234K1ZB',
  stateCode: '27',
  isPrimary: true,
  isActive: true,
} as GstRegistration;
const rate = (code: string, name: string, rateBp: number) =>
  ({ id: code, code, name, kind: 'gst', rateBp, cessBp: 0, cessPerUnitPaise: 0 }) as TaxRate;

const result: GstComputation = {
  supplyType: 'inter',
  zeroRated: false,
  reverseCharge: false,
  gstr1Table: '4A',
  placeOfSupply: '07',
  registration: { id: 'reg-1', gstin: registration.gstin, stateCode: '27' },
  lines: [
    {
      index: 1,
      rateCode: 'GST18',
      kind: 'gst',
      hsnSac: '3304',
      taxablePaise: 94800,
      rateBp: 1800,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 17064,
      cessPaise: 0,
      taxPaise: 17064,
      totalPaise: 111864,
      itcPaise: 0,
      gstr1Table: '4A',
    },
  ],
  totals: {
    taxablePaise: 94800,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 17064,
    cessPaise: 0,
    taxPaise: 17064,
    chargedTaxPaise: 17064,
    roundOffPaise: 36,
    totalPaise: 111900,
    itcPaise: 0,
  },
  einvoiceRequired: true,
  ewayBillRequired: false,
  postingLines: [{ systemKey: 'output_gst.igst', head: 'igst', debitPaise: 0, creditPaise: 17064 }],
  accounts: [{ systemKey: 'output_gst.igst', accountId: 'a1', code: '2203', name: 'Output IGST' }],
  issues: [],
  ok: true,
};

beforeEach(() => {
  vi.mocked(api.listGstRegistrations).mockResolvedValue([registration]);
  vi.mocked(api.listTaxRates).mockResolvedValue([
    rate('GST5', 'GST 5%', 500),
    rate('GST18', 'GST 18%', 1800),
  ]);
  vi.mocked(api.computeGst).mockReset().mockResolvedValue(result);
});

describe('Tax calculator', () => {
  it('sends typed rupees as paise and explains the GST result', async () => {
    renderWithEntity(<TaxCalculatorPage />);
    await screen.findByLabelText('Price for line 1');
    fireEvent.change(screen.getByLabelText('This is a'), { target: { value: 'sale' } });
    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: 'b2b' } });
    fireEvent.change(screen.getByLabelText('Customer GSTIN'), {
      target: { value: '07aapfu0939f1zx' },
    });
    fireEvent.change(screen.getByLabelText('HSN for line 1'), { target: { value: '3304' } });
    fireEvent.change(screen.getByLabelText('Quantity for line 1'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Price for line 1'), { target: { value: '499' } });
    fireEvent.change(screen.getByLabelText('Discount for line 1'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Tax for line 1'), { target: { value: 'GST18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Calculate GST' }));

    await waitFor(() => expect(api.computeGst).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.computeGst).mock.calls[0][0]).toMatchObject({
      entityId: 'ent-1',
      gstRegistrationId: 'reg-1',
      direction: 'sale',
      treatment: 'b2b',
      counterpartyGstin: '07AAPFU0939F1ZX',
      lines: [
        {
          hsnSac: '3304',
          quantity: 2,
          unitPricePaise: 49900,
          discountPaise: 5000,
          taxCode: 'GST18',
        },
      ],
    });
    expect(await screen.findByText(/Inter-state: IGST/)).toBeInTheDocument();
    expect(screen.getByText('GSTR-1: table 4A · B2B')).toBeInTheDocument();
    expect(screen.getByText('needed')).toBeInTheDocument();
    expect(screen.getByText('2203 · Output IGST')).toBeInTheDocument();
  });

  it('points to GST registrations when the company has none', async () => {
    vi.mocked(api.listGstRegistrations).mockResolvedValue([]);
    renderWithEntity(<TaxCalculatorPage />);
    expect(await screen.findByText('Add a GST registration first')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a GSTIN' })).toHaveAttribute(
      'href',
      '/accounting/tax/gst',
    );
  });

  it('blocks bad lines before calling the service', async () => {
    renderWithEntity(<TaxCalculatorPage />);
    await screen.findByLabelText('Price for line 1');
    fireEvent.change(screen.getByLabelText('Price for line 1'), { target: { value: '12.345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Calculate GST' }));
    expect(
      await screen.findByText('Line 1: price must be rupees with up to 2 decimals'),
    ).toBeInTheDocument();
    expect(api.computeGst).not.toHaveBeenCalled();
  });
});
