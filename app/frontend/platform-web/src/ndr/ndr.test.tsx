import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import * as api from './api';
import { NdrCasePage } from './NdrCasePage';
import { NdrWorkbenchPage } from './NdrWorkbenchPage';
import { NdrCaseRecord, NdrCaseRow, NdrSummary } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listNdrCases: vi.fn(),
  getNdrSummary: vi.fn(),
  bulkNdrAction: vi.fn(),
  getNdrCase: vi.fn(),
  reattemptNdr: vi.fn(),
}));

const row = (n: number, extra: Partial<NdrCaseRow> = {}): NdrCaseRow => ({
  id: `11111111-1111-4111-8111-00000000000${n}`,
  shipmentId: `s-${n}`,
  orderId: `o-${n}`,
  orderNo: `WEB-${n}`,
  awb: `AWB${n}`,
  courierAccountId: 'ca-1',
  courierName: 'Delhivery',
  attemptNo: n,
  reasonCode: 'customer_unavailable',
  reasonLabel: null,
  courierReasonRaw: 'Consignee unavailable',
  raisedAt: '2026-12-13T10:00:00.000Z',
  lastAttemptAt: '2026-12-13T10:00:00.000Z',
  ageHours: 30,
  status: 'open',
  contactStatus: 'none',
  customerResponse: null,
  action: null,
  actionSentAt: null,
  actionChannel: null,
  courierAck: null,
  deadlineAt: null,
  codAmountPaise: 129900,
  orderValuePaise: 129900,
  paymentMode: 'cod',
  priority: n === 1,
  fakeAttempt: false,
  assignedTo: null,
  locationId: null,
  locationName: null,
  destinationPincode: '411014',
  destinationCity: 'Pune',
  channel: 'shopify',
  ...extra,
});

const summary: NdrSummary = {
  open: 2,
  byTab: { open: 2 },
  byAge: { '0_24h': 0, '24_48h': 2 },
  byReason: [],
  byCourier: [
    {
      courierAccountId: 'ca-1',
      name: 'Delhivery',
      cases: 2,
      deliveredAfterNdr: 0,
      rto: 0,
      conversionRate: null,
    },
  ],
  byAttempt: {},
  responseRate: 0.5,
  avgHoursToAction: 3,
  conversionRate: 0.6,
  rtoSavedPaise: 250000,
  fakeAttemptRate: null,
};

describe('NdrWorkbenchPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the eight tabs with counts and the rows, and runs a bulk re-attempt', async () => {
    vi.mocked(api.listNdrCases).mockResolvedValue({
      items: [row(1), row(2)],
      nextCursor: null,
      total: 2,
      facets: { tab: { open: 2, awaiting_customer: 1, closed: 4 } },
    });
    vi.mocked(api.getNdrSummary).mockResolvedValue(summary);
    vi.mocked(api.bulkNdrAction).mockResolvedValue({
      results: [
        { id: row(1).id, ok: true, status: 'reattempt_scheduled' },
        { id: row(2).id, ok: true, status: 'reattempt_scheduled' },
      ],
      succeeded: 2,
      failed: 0,
    });
    render(
      <MemoryRouter initialEntries={['/orders/ndr']}>
        <NdrWorkbenchPage />
      </MemoryRouter>,
    );
    const tabs = screen.getByRole('tablist', { name: 'NDR status' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent?.replace(/\d+$/, '')),
    ).toEqual([
      'Open',
      'Awaiting customer',
      'Customer responded',
      'Action sent',
      'Re-attempt scheduled',
      'Converted to RTO',
      'Delivered after NDR',
      'Closed',
      'All active',
    ]);
    expect(await screen.findByText('AWB1')).toBeInTheDocument();
    expect(screen.getByText('AWB2')).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: /Closed/ })).toHaveTextContent('4');
    expect(api.listNdrCases).toHaveBeenCalledWith(expect.objectContaining({ tab: 'open' }));

    fireEvent.click(screen.getByLabelText('Select all'));
    fireEvent.click(screen.getByRole('button', { name: 'Re-attempt' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Instructions/), {
      target: { value: 'Call before arriving' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Request re-attempt' }));
    await waitFor(() =>
      expect(api.bulkNdrAction).toHaveBeenCalledWith(
        'reattempt',
        [row(1).id, row(2).id],
        expect.objectContaining({ instructions: 'Call before arriving', date: expect.any(String) }),
      ),
    );
    expect(await screen.findByText('2 done, 0 failed')).toBeInTheDocument();
  });
});

describe('NdrCasePage', () => {
  beforeEach(() => vi.clearAllMocks());

  const record = (extra: Partial<NdrCaseRecord> = {}): NdrCaseRecord => ({
    ...row(1),
    customer: {
      name: 'Asha',
      phoneMasked: '98•••••210',
      city: 'Pune',
      state: 'MH',
      pincode: '411014',
    },
    shippingAddress: null,
    responsePayload: null,
    actionPayload: null,
    courierReference: null,
    outcome: null,
    closedAt: null,
    fakeAttemptNote: null,
    version: 1,
    attempts: [
      {
        attemptNo: 1,
        at: '2026-12-13T10:00:00.000Z',
        reasonCode: 'customer_unavailable',
        courierRemark: 'Consignee unavailable',
        location: 'Pune hub',
      },
    ],
    contacts: [],
    events: [],
    availableActions: ['contact', 'reattempt', 'rto', 'note'],
    ...extra,
  });

  it('shows only the available actions and submits a re-attempt', async () => {
    vi.mocked(api.getNdrCase).mockResolvedValue(record());
    vi.mocked(api.reattemptNdr).mockResolvedValue(
      record({
        status: 'reattempt_scheduled',
        action: 'reattempt',
        availableActions: ['rto', 'note'],
      }),
    );
    render(
      <MemoryRouter initialEntries={[`/orders/ndr/${row(1).id}`]}>
        <Routes>
          <Route path="/orders/ndr/:id" element={<NdrCasePage />} />
        </Routes>
      </MemoryRouter>,
    );
    const bar = await screen.findByLabelText('NDR actions');
    expect(within(bar).getByRole('button', { name: 'Contact customer' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Re-attempt' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Convert to RTO' })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Courier answer' })).not.toBeInTheDocument();

    fireEvent.click(within(bar).getByRole('button', { name: 'Re-attempt' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Instructions/), {
      target: { value: 'Near temple' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send re-attempt' }));
    await waitFor(() =>
      expect(api.reattemptNdr).toHaveBeenCalledWith(
        row(1).id,
        expect.objectContaining({ instructions: 'Near temple', date: expect.any(String) }),
      ),
    );
    expect(await screen.findByText('Re-attempt scheduled')).toBeInTheDocument();
  });
});
