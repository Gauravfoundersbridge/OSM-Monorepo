import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as taxApi from '../../tax/taxApi';
import * as api from '../contactsApi';
import { Contact } from '../contactTypes';
import { ContactFormPage } from './ContactFormPage';

vi.mock('../contactsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../contactsApi')>()),
  createContact: vi.fn(),
  getContact: vi.fn(),
}));
vi.mock('../../tax/taxApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../tax/taxApi')>()),
  validateGstin: vi.fn(),
  tdsSections: vi.fn().mockResolvedValue([]),
}));

beforeEach(() => {
  vi.mocked(api.createContact)
    .mockReset()
    .mockResolvedValue({ id: 'c1' } as Contact);
  vi.mocked(taxApi.validateGstin).mockResolvedValue({
    gstin: '07AAPFU0939F1ZX',
    valid: true,
    stateCode: '07',
    stateName: 'Delhi',
    pan: 'AAPFU0939F',
    problems: [],
  });
});

describe('New customer form', () => {
  it('checks the GSTIN, fills PAN and place of supply, and saves the customer', async () => {
    renderWithEntity(<ContactFormPage kind="customer" />);
    fireEvent.change(await screen.findByLabelText('Display name*'), {
      target: { value: 'Nykaa Retail' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: /^GST treatment/ }), {
      target: { value: 'registered' },
    });
    fireEvent.change(screen.getByLabelText(/^GSTIN\*/), { target: { value: '07aapfu0939f1zx' } });
    expect(await screen.findByText('Valid · Delhi · PAN AAPFU0939F')).toBeInTheDocument();
    expect(screen.getByLabelText('PAN')).toHaveValue('AAPFU0939F');

    fireEvent.change(screen.getByLabelText('Billing address city'), {
      target: { value: 'New Delhi' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Copy billing address' }));
    fireEvent.change(screen.getByRole('combobox', { name: /^Payment terms/ }), {
      target: { value: '30' },
    });
    fireEvent.change(screen.getByLabelText('Credit limit (₹)'), { target: { value: '5,00,000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.createContact).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createContact).mock.calls[0]).toEqual([
      'ent-1',
      expect.objectContaining({
        displayName: 'Nykaa Retail',
        isCustomer: true,
        gstTreatment: 'registered',
        gstin: '07AAPFU0939F1ZX',
        pan: 'AAPFU0939F',
        placeOfSupply: '07',
        billingAddress: { city: 'New Delhi' },
        shippingAddress: { city: 'New Delhi' },
        paymentTermsDays: 30,
        creditLimitPaise: 50000000,
      }),
    ]);
    expect(await screen.findByText('navigated away')).toBeInTheDocument();
  });

  it('shows every problem before calling the service', async () => {
    renderWithEntity(<ContactFormPage kind="customer" />);
    fireEvent.change(await screen.findByRole('combobox', { name: /^GST treatment/ }), {
      target: { value: 'registered' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter the display name')).toBeInTheDocument();
    expect(screen.getByText('GSTIN is needed for this GST treatment')).toBeInTheDocument();
    expect(api.createContact).not.toHaveBeenCalled();
  });
});
