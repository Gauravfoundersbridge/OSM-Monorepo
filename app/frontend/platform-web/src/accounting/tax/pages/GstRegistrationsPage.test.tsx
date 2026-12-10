import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as api from '../taxApi';
import { GstRegistration } from '../taxTypes';
import { GstRegistrationsPage } from './GstRegistrationsPage';

vi.mock('../taxApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../taxApi')>()),
  listGstRegistrations: vi.fn(),
  validateGstin: vi.fn(),
  createGstRegistration: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api.listGstRegistrations).mockResolvedValue([]);
  vi.mocked(api.createGstRegistration)
    .mockReset()
    .mockResolvedValue({ id: 'r1' } as GstRegistration);
});

describe('GST registrations', () => {
  it('checks the GSTIN as it is typed and saves the registration', async () => {
    vi.mocked(api.validateGstin).mockResolvedValue({
      gstin: '27AAACG1234K1ZB',
      valid: true,
      stateCode: '27',
      stateName: 'Maharashtra',
      pan: 'AAACG1234K',
      problems: [],
    });
    renderWithEntity(<GstRegistrationsPage />);
    expect(await screen.findByText('No GST registration yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Add GSTIN' }));
    fireEvent.change(screen.getByLabelText(/^GSTIN\*/), { target: { value: '27aaacg1234k1zb' } });
    expect(await screen.findByText('Valid · Maharashtra · PAN AAACG1234K')).toBeInTheDocument();
    expect(api.validateGstin).toHaveBeenCalledWith('27AAACG1234K1ZB', 'AAACG1234K');

    fireEvent.change(screen.getByLabelText('Registered from*'), {
      target: { value: '2026-04-01' },
    });
    fireEvent.change(screen.getByLabelText(/^E-invoicing from/), {
      target: { value: '2026-10-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createGstRegistration).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createGstRegistration).mock.calls[0]).toEqual([
      'ent-1',
      expect.objectContaining({
        gstin: '27AAACG1234K1ZB',
        effectiveFrom: '2026-04-01',
        einvoiceFrom: '2026-10-01',
        registrationType: 'regular',
        roundOff: true,
      }),
    ]);
  });

  it('refuses to save a GSTIN that fails the check', async () => {
    vi.mocked(api.validateGstin).mockResolvedValue({
      gstin: '07AAPFU0939F1ZX',
      valid: false,
      stateCode: '07',
      stateName: 'Delhi',
      pan: 'AAPFU0939F',
      problems: ['GSTIN belongs to PAN AAPFU0939F, not AAACG1234K'],
    });
    renderWithEntity(<GstRegistrationsPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add GSTIN' }));
    fireEvent.change(screen.getByLabelText(/^GSTIN\*/), { target: { value: '07AAPFU0939F1ZX' } });
    await screen.findByRole('status');
    fireEvent.change(screen.getByLabelText('Registered from*'), {
      target: { value: '2026-04-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findAllByText(/belongs to PAN AAPFU0939F/)).not.toHaveLength(0);
    expect(api.createGstRegistration).not.toHaveBeenCalled();
  });
});
