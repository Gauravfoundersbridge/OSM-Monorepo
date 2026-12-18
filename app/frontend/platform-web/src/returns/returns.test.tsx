import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { OrderDetail } from '../orders/types';
import * as api from './api';
import { CreateReturnDialog } from './CreateReturnDialog';
import { RefundsListPage } from './RefundsListPage';
import { ReturnRecordPage } from './ReturnRecordPage';
import { ReturnsListPage } from './ReturnsListPage';
import { RtoPage } from './RtoPage';
import { PolicyCheck, RefundRow, ReturnRecord, ReturnRow, RtoRow } from './types';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listReturns: vi.fn(),
  getReturnSummary: vi.fn(),
  getReturn: vi.fn(),
  approveReturn: vi.fn(),
  getPickupOptions: vi.fn(),
  schedulePickup: vi.fn(),
  checkReturnPolicy: vi.fn(),
  createReturn: vi.fn(),
  listRefunds: vi.fn(),
  bulkApproveRefunds: vi.fn(),
  listRto: vi.fn(),
  getRtoSummary: vi.fn(),
  receiveRto: vi.fn(),
}));

const ID = '11111111-1111-4111-8111-000000000001';

const row = (n: number, extra: Partial<ReturnRow> = {}): ReturnRow => ({
  id: `11111111-1111-4111-8111-00000000000${n}`,
  returnNo: `RET-10000${n}`,
  orderId: `o-${n}`,
  orderNo: `WEB-${n}`,
  channel: 'shopify',
  source: 'desk',
  customerName: 'Asha Verma',
  customerPhoneMasked: '******3210',
  itemCount: 1,
  unitCount: 2,
  skus: ['TEE-M'],
  reasonCode: 'size',
  reasonLabel: 'Size or fit',
  status: 'requested',
  requestedAt: '2026-12-15T10:00:00.000Z',
  approvedAt: null,
  reverseAwb: null,
  reverseCourier: null,
  reverseShipmentId: null,
  trackingStatus: null,
  receivedAt: null,
  qcResult: null,
  refundId: null,
  refundStatus: null,
  refundAmountPaise: null,
  refundProposalPaise: 89900,
  refundMethod: null,
  claimStatus: null,
  ageHours: 30,
  ...extra,
});

const proposal = {
  paidPaise: 99900,
  orderDiscountSharePaise: 0,
  reverseShippingDeductionPaise: 10000,
  restockingPaise: 0,
  cappedByPaise: 0,
  refundPaise: 89900,
};

const record = (extra: Partial<ReturnRecord> = {}): ReturnRecord => ({
  ...row(1),
  customerComment: 'Too small',
  photos: [],
  policy: {
    eligible: true,
    reasonAllowed: true,
    windowDays: 7,
    lines: [
      {
        orderLineId: 'l-1',
        sku: 'TEE-M',
        qty: 2,
        returnableQty: 2,
        eligible: true,
        refusals: [],
        windowEndsAt: '2026-12-20T00:00:00.000Z',
        paidPaise: 99900,
        restockingPaise: 0,
        refundPaise: 89900,
      },
    ],
    proposal,
  },
  policyOverridden: false,
  pickupAddress: { line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' },
  order: {
    id: 'o-1',
    orderNo: 'WEB-1',
    status: 'delivered',
    paymentMode: 'prepaid',
    totalPaise: 99900,
    paidPaise: 99900,
  },
  items: [
    {
      id: 'ri-1',
      sku: 'TEE-M',
      title: 'Tee, medium',
      qty: 2,
      reasonCode: 'size',
      unitPricePaise: 49950,
      unitRefundPaise: 44950,
      qcGrade: null,
      disposition: null,
    },
  ],
  reverseShipment: null,
  refund: null,
  timeline: [
    {
      kind: 'requested',
      summary: 'Return requested (Size or fit)',
      at: '2026-12-15T10:00:00.000Z',
      by: 'desk',
    },
  ],
  actions: [
    { action: 'approve', label: 'Approve', enabled: true },
    { action: 'reject', label: 'Reject', enabled: true },
    { action: 'close', label: 'Close', enabled: false, reason: 'Open returns cannot be closed' },
  ],
  ...extra,
});

describe('ReturnsListPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows summary tiles, status tabs with counts and the rows', async () => {
    vi.mocked(api.listReturns).mockResolvedValue({
      items: [
        row(1),
        row(2, {
          status: 'refunded',
          refundStatus: 'completed',
          refundAmountPaise: 50000,
          reverseAwb: 'AWB777',
          reverseCourier: 'Delhivery',
        }),
      ],
      nextCursor: null,
      total: 2,
      facets: { tab: { open: 1, requested: 1, refunded: 1, all: 2 } },
    });
    vi.mocked(api.getReturnSummary).mockResolvedValue({
      pendingApproval: 3,
      pendingReceipt: 2,
      pendingQc: 1,
      refundPending: 0,
      reasons30d: [{ reasonCode: 'size', label: 'Size or fit', count: 4 }],
    });
    render(
      <MemoryRouter initialEntries={['/orders/returns']}>
        <ReturnsListPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('RET-100001')).toBeInTheDocument();
    expect(screen.getByText('RET-100002')).toBeInTheDocument();
    expect(screen.getByText('AWB777')).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: 'Return status' });
    expect(within(tabs).getByRole('tab', { name: /^Open/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(tabs).getByRole('tab', { name: /Refunded/ })).toHaveTextContent('1');
    const tiles = screen.getByLabelText('Returns summary');
    expect(within(tiles).getByText('Pending approval').nextSibling).toHaveTextContent('3');
    expect(api.listReturns).toHaveBeenCalledWith(expect.objectContaining({ tab: 'open' }));

    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'damaged' } });
    await waitFor(() =>
      expect(api.listReturns).toHaveBeenLastCalledWith(
        expect.objectContaining({ tab: 'open', reason: 'damaged' }),
      ),
    );
  });

  it('shows an empty state', async () => {
    vi.mocked(api.listReturns).mockResolvedValue({ items: [], nextCursor: null, facets: {} });
    vi.mocked(api.getReturnSummary).mockRejectedValue(new Error('down'));
    render(
      <MemoryRouter initialEntries={['/orders/returns']}>
        <ReturnsListPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No returns here')).toBeInTheDocument();
  });
});

describe('ReturnRecordPage', () => {
  beforeEach(() => vi.clearAllMocks());

  const renderRecord = () =>
    render(
      <MemoryRouter initialEntries={[`/orders/returns/${ID}`]}>
        <Routes>
          <Route path="/orders/returns/:id" element={<ReturnRecordPage />} />
        </Routes>
      </MemoryRouter>,
    );

  it('drives the action bar from actions and approves with an edited refund', async () => {
    vi.mocked(api.getReturn).mockResolvedValue(record());
    vi.mocked(api.approveReturn).mockResolvedValue(
      record({
        status: 'approved',
        refundProposalPaise: 80000,
        actions: [{ action: 'schedule_pickup', label: 'Schedule pickup', enabled: true }],
      }),
    );
    renderRecord();
    const bar = await screen.findByLabelText('Return actions');
    expect(within(bar).getByRole('button', { name: 'Approve' })).toBeEnabled();
    expect(within(bar).getByRole('button', { name: 'Reject' })).toBeEnabled();
    const close = within(bar).getByRole('button', { name: 'Close' });
    expect(close).toBeDisabled();
    expect(close).toHaveAttribute('title', 'Open returns cannot be closed');
    expect(within(bar).queryByRole('button', { name: 'Schedule pickup' })).not.toBeInTheDocument();
    expect(screen.getAllByLabelText('Refund proposal breakdown')[0]).toHaveTextContent('₹899.00');

    fireEvent.click(within(bar).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText(/Refund amount/);
    fireEvent.change(amount, { target: { value: '950' } });
    expect(
      within(dialog).getByText('The refund cannot be more than the proposal'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Approve return' })).toBeDisabled();
    fireEvent.change(amount, { target: { value: '800' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve return' }));
    await waitFor(() =>
      expect(api.approveReturn).toHaveBeenCalledWith(
        ID,
        expect.objectContaining({ refundProposalPaise: 80000 }),
      ),
    );
    expect(
      await within(screen.getByLabelText('Return actions')).findByRole('button', {
        name: 'Schedule pickup',
      }),
    ).toBeInTheDocument();
  });

  it('books a reverse pickup with the chosen courier', async () => {
    vi.mocked(api.getReturn).mockResolvedValue(
      record({
        status: 'approved',
        actions: [{ action: 'schedule_pickup', label: 'Schedule pickup', enabled: true }],
      }),
    );
    vi.mocked(api.getPickupOptions).mockResolvedValue([
      {
        courierAccountId: 'ca-1',
        label: 'Delhivery Surface',
        provider: 'delhivery',
        serviceable: true,
        reversePaise: 7000,
        tatDays: 4,
      },
      {
        courierAccountId: 'ca-2',
        label: 'Bluedart Air',
        provider: 'bluedart',
        serviceable: false,
        reason: 'No reverse pickup',
        reversePaise: null,
        tatDays: null,
      },
    ]);
    vi.mocked(api.schedulePickup).mockResolvedValue(
      record({
        status: 'pickup_scheduled',
        reverseAwb: 'R123',
        reverseShipment: {
          id: 'sh-9',
          shipmentNo: 'SHP-9',
          awb: 'R123',
          status: 'pickup_scheduled',
          courierCode: 'delhivery',
        },
        actions: [{ action: 'cancel_pickup', label: 'Cancel pickup', enabled: true }],
      }),
    );
    renderRecord();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule pickup' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Delhivery Surface')).toBeInTheDocument();
    expect(within(dialog).getByText('No reverse pickup')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Book pickup' }));
    await waitFor(() => expect(api.schedulePickup).toHaveBeenCalledWith(ID, 'ca-1'));
    expect(await screen.findByRole('link', { name: 'Shipment SHP-9' })).toHaveAttribute(
      'href',
      '/orders/shipments/sh-9',
    );
  });
});

describe('CreateReturnDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  const order = {
    id: 'o-1',
    orderNo: 'WEB-1',
    status: 'delivered',
    lines: [
      { id: 'l-1', sku: 'TEE-M', titleSnapshot: 'Tee, medium', qtyDelivered: 2, qtyReturned: 0 },
      { id: 'l-2', sku: 'MUG-1', titleSnapshot: 'Mug', qtyDelivered: 1, qtyReturned: 0 },
    ],
  } as unknown as OrderDetail;

  const check = (eligible: boolean): PolicyCheck => ({
    eligible,
    reasonAllowed: true,
    windowDays: 7,
    marketplace: false,
    lines: [
      {
        orderLineId: 'l-1',
        sku: 'TEE-M',
        qty: 1,
        returnableQty: 2,
        eligible,
        refusals: eligible ? [] : ['outside_window'],
        refusalLabels: eligible ? [] : ['Return window has ended'],
        windowEndsAt: '2026-12-01T00:00:00.000Z',
        paidPaise: 49950,
        restockingPaise: 0,
        refundPaise: 39950,
      },
    ],
    proposal: { ...proposal, paidPaise: 49950, refundPaise: 39950 },
    orderLines: [
      {
        orderLineId: 'l-1',
        sku: 'TEE-M',
        returnableQty: 2,
        deliveredAt: '2026-11-24T00:00:00.000Z',
      },
      {
        orderLineId: 'l-2',
        sku: 'MUG-1',
        returnableQty: 1,
        deliveredAt: '2026-11-24T00:00:00.000Z',
      },
    ],
  });

  it('checks the policy live, shows the proposal, and submits an eligible return', async () => {
    vi.mocked(api.checkReturnPolicy).mockResolvedValue(check(true));
    vi.mocked(api.createReturn).mockResolvedValue(record());
    const onCreated = vi.fn();
    render(<CreateReturnDialog order={order} onClose={() => undefined} onCreated={onCreated} />);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Return qty for TEE-M'), {
      target: { value: '1' },
    });
    await waitFor(() =>
      expect(api.checkReturnPolicy).toHaveBeenLastCalledWith({
        orderId: 'o-1',
        lines: [{ orderLineId: 'l-1', qty: 1 }],
        reason: 'size',
      }),
    );
    expect(await within(dialog).findByText('Within the return policy')).toBeInTheDocument();
    const breakdown = within(dialog).getByLabelText('Refund proposal breakdown');
    expect(breakdown).toHaveTextContent('Reverse shipping deduction');
    expect(breakdown).toHaveTextContent('₹399.50');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create return' }));
    await waitFor(() =>
      expect(api.createReturn).toHaveBeenCalledWith({
        orderId: 'o-1',
        source: 'desk',
        reasonCode: 'size',
        comment: undefined,
        items: [{ orderLineId: 'l-1', qty: 1 }],
      }),
    );
    expect(onCreated).toHaveBeenCalled();
  });

  it('shows refusal labels and needs an override note when the policy fails', async () => {
    vi.mocked(api.checkReturnPolicy).mockResolvedValue(check(false));
    vi.mocked(api.createReturn).mockResolvedValue(record({ policyOverridden: true }));
    render(<CreateReturnDialog order={order} onClose={() => undefined} onCreated={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Return qty for TEE-M'), {
      target: { value: '1' },
    });
    expect(await within(dialog).findByText('Does not pass the return policy')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Return window has ended').length).toBeGreaterThan(0);
    const submit = within(dialog).getByRole('button', { name: 'Create with override' });
    expect(submit).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText(/Accept this return anyway/));
    fireEvent.change(within(dialog).getByLabelText('Override note'), {
      target: { value: 'Goodwill: loyal customer' },
    });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.createReturn).toHaveBeenCalledWith(
        expect.objectContaining({ overridePolicy: true, overrideNote: 'Goodwill: loyal customer' }),
      ),
    );
  });
});

describe('RefundsListPage', () => {
  beforeEach(() => vi.clearAllMocks());

  const refund = (n: number, extra: Partial<RefundRow> = {}): RefundRow => ({
    id: `22222222-2222-4222-8222-00000000000${n}`,
    refundNo: `RFD-10000${n}`,
    orderId: `o-${n}`,
    orderNo: `WEB-${n}`,
    returnId: null,
    returnNo: null,
    channel: 'shopify',
    customerName: 'Asha',
    source: 'gateway',
    amountPaise: 150000,
    reason: 'goodwill',
    status: 'pending_approval',
    approvalsRequired: 1,
    approvalsGiven: 0,
    requestedBy: 'riya',
    gatewayRefundId: null,
    utr: null,
    failureReason: null,
    createdAt: '2026-12-15T10:00:00.000Z',
    executedAt: null,
    completedAt: null,
    ageHours: 5,
    ...extra,
  });

  it('shows the queue with the total and bulk approves the selected refunds', async () => {
    vi.mocked(api.listRefunds).mockResolvedValue({
      items: [
        refund(1),
        refund(2, { amountPaise: 2500000, approvalsRequired: 2, approvalsGiven: 1 }),
      ],
      nextCursor: null,
      total: 2,
      totalAmountPaise: 2650000,
      facets: { tab: { pending_approval: 2, completed: 5, all: 7 } },
    });
    vi.mocked(api.bulkApproveRefunds).mockResolvedValue({
      results: [
        { id: refund(1).id, ok: true },
        { id: refund(2).id, ok: false, error: 'Needs two approvers; approve it from its record.' },
      ],
      succeeded: 1,
      failed: 1,
    });
    render(
      <MemoryRouter initialEntries={['/orders/refunds']}>
        <RefundsListPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('RFD-100001')).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByText('₹26,500.00')).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: 'Refund status' });
    expect(within(tabs).getByRole('tab', { name: /Completed/ })).toHaveTextContent('5');

    fireEvent.click(screen.getByLabelText('Select all'));
    fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Approver name/), {
      target: { value: 'meena' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve refunds' }));
    await waitFor(() =>
      expect(api.bulkApproveRefunds).toHaveBeenCalledWith([refund(1).id, refund(2).id], 'meena'),
    );
    expect(await screen.findByText('1 approved, 1 failed')).toBeInTheDocument();
    expect(screen.getByText(/Needs two approvers/)).toBeInTheDocument();
  });
});

describe('RtoPage', () => {
  beforeEach(() => vi.clearAllMocks());

  const rto: RtoRow = {
    id: '33333333-3333-4333-8333-000000000001',
    shipmentId: 'sh-1',
    shipmentNo: 'SHP-1',
    orderId: 'o-1',
    orderNo: 'WEB-1',
    channel: 'shopify',
    customerName: 'Asha',
    awb: 'AWB555',
    courierName: 'Delhivery',
    reason: 'customer_unavailable',
    reasonLabel: 'Customer unavailable',
    initiatedAt: '2026-12-01T10:00:00.000Z',
    expectedArrivalDate: '2026-12-08',
    deliveredAt: null,
    receivedAt: null,
    disposition: null,
    claimStatus: null,
    expectedRtoPaise: 9000,
    lastEventStatus: 'In transit',
    overdue: true,
    ageDays: 17,
  };

  it('highlights overdue RTOs and receives one with a disposition', async () => {
    vi.mocked(api.listRto).mockResolvedValue({
      items: [rto],
      nextCursor: null,
      facets: { tab: { in_transit: 1, overdue: 1, all: 1 } },
    });
    vi.mocked(api.getRtoSummary).mockResolvedValue({
      inTransit: 1,
      awaitingReceipt: 0,
      claims: 0,
      rtoFreightPaise: 9000,
      rtoRate30d: 26.7,
      byReason: [],
      byCourier: [],
    });
    vi.mocked(api.receiveRto).mockResolvedValue({ ...rto, receivedAt: '2026-12-18T00:00:00.000Z' });
    render(
      <MemoryRouter initialEntries={['/orders/returns/rto']}>
        <RtoPage />
      </MemoryRouter>,
    );
    const awb = await screen.findByText('AWB555');
    expect(awb.closest('tr')).toHaveClass('overdue');
    expect(screen.getByText('26.7%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Raise claim' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Scrap (damaged)'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save receipt' }));
    await waitFor(() =>
      expect(api.receiveRto).toHaveBeenCalledWith(rto.id, {
        disposition: 'scrap',
        notes: undefined,
      }),
    );
  });
});
