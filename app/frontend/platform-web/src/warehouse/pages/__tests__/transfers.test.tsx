import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOC, LOC2, httpError, lastCall, renderWarehouse, warehouseRow } from './harness';

const ALL = [
  'wms.read',
  'wms.transfers.create',
  'wms.transfers.approve',
  'wms.transfers.dispatch',
  'wms.transfers.receive',
];
const STN = 'a1000000-0000-4000-8000-000000000001';

const page = (data: unknown[]) => ({ data, meta: { page: 1, page_size: 50, total: data.length } });

const transfer = (over: Record<string, unknown> = {}) => ({
  id: STN,
  stnNo: 'STN-BLR-1-0001',
  fromLocationId: LOC,
  fromLocationCode: 'BLR-1',
  toLocationId: LOC2,
  toLocationCode: 'DEL-1',
  toLocationKind: 'warehouse',
  status: 'draft',
  expectedDays: 3,
  expectedArrivalOn: '2026-12-22',
  valuePaise: '7500000',
  approvalRequired: true,
  approvedBy: null,
  approvedByName: null,
  approvedAt: null,
  challanNo: null,
  challanFileId: null,
  ewayBillNo: null,
  vehicleNo: null,
  transporterName: null,
  dispatchedAt: null,
  receivedAt: null,
  grnId: null,
  grnNo: null,
  lineCount: 1,
  unitCount: 10,
  dispatchedUnits: 0,
  receivedUnits: 0,
  discrepancyUnits: 0,
  overdue: false,
  inTransitAlertAt: null,
  disputeReason: null,
  disputeNote: null,
  resolution: null,
  resolvedAt: null,
  notes: null,
  createdAt: '2026-12-18T10:00:00Z',
  createdByName: 'Ops Head',
  version: 1,
  lines: [
    {
      id: 'tl1',
      skuId: 's1',
      skuCode: 'TEA-250',
      skuName: 'Green tea 250 g',
      batchId: null,
      batchNo: null,
      qty: 10,
      dispatchedQty: 0,
      receivedQty: 0,
      unitCostPaise: '750000',
      picks: [],
    },
  ],
  history: [
    { action: 'created', actorName: 'Ops Head', occurredAt: '2026-12-18T10:00:00Z', reason: null },
  ],
  ...over,
});

const inTransit = (over: Record<string, unknown> = {}) =>
  transfer({
    status: 'in_transit',
    approvedAt: '2026-12-18T11:00:00Z',
    challanNo: 'DC-0001',
    challanFileId: 'file-challan',
    ewayBillNo: 'EWB-1',
    vehicleNo: 'KA01AB1234',
    dispatchedAt: '2026-12-18T12:00:00Z',
    dispatchedUnits: 10,
    lines: [
      {
        ...transfer().lines[0],
        dispatchedQty: 10,
        picks: [
          {
            id: 'p1',
            binId: 'b1',
            binCode: 'PICK-01',
            batchId: 'bt1',
            batchNo: 'B1',
            expiresOn: '2027-06-01',
            qty: 10,
            receivedQty: 0,
          },
        ],
      },
    ],
    ...over,
  });

const warehouses = () => ({
  data: [warehouseRow, { ...warehouseRow, id: LOC2, code: 'DEL-1', name: 'Delhi' }],
  meta: { page: 1, page_size: 200, total: 2 },
});

beforeEach(() => {
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:pdf'), revokeObjectURL: vi.fn() });
  vi.spyOn(window, 'open').mockImplementation(() => null);
});

describe('Transfers (P9-FE-01)', () => {
  it('lists STNs by direction with the overdue flag', async () => {
    const { calls } = renderWarehouse('/warehouse/transfers?direction=incoming', {
      'GET /wms/transfers': () => page([inTransit({ overdue: true })]),
    });
    expect(await screen.findByRole('link', { name: 'STN-BLR-1-0001' })).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('BLR-1 → DEL-1')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/transfers')!.params).toMatchObject({
      location_id: LOC,
      direction: 'incoming',
    });
    const sub = screen.getByRole('navigation', { name: 'Transfers' });
    expect(within(sub).getByRole('link', { name: 'In transit' })).toHaveAttribute(
      'href',
      '/warehouse/transfers/in-transit',
    );
  });

  it('creates an STN from the current warehouse', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/transfers/new',
      {
        'GET /wms/warehouses': warehouses,
        'GET /wms/catalogue/skus': () =>
          page([{ id: 's1', code: 'TEA-250', name: 'Green tea', status: 'active' }]),
        'GET /wms/batches': () => ({ data: [], meta: { page: 1, page_size: 100, total: 0 } }),
        'POST /wms/transfers': () => transfer(),
        [`GET /wms/transfers/${STN}`]: () => transfer(),
      },
      { permissions: ALL },
    );
    await screen.findByDisplayValue('BLR-1 — Bengaluru Main');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: LOC2 } });
    await screen.findByRole('option', { name: 'TEA-250 — Green tea' });
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 's1' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create STN' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/transfers')?.data).toEqual({
        fromLocationId: LOC,
        toLocationId: LOC2,
        expectedDays: 2,
        lines: [{ skuId: 's1', qty: 10 }],
      }),
    );
    expect(await screen.findByRole('heading', { name: 'STN STN-BLR-1-0001' })).toBeInTheDocument();
  });

  it('edits a draft STN from its record', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/transfers/${STN}`,
      {
        'GET /wms/warehouses': warehouses,
        'GET /wms/catalogue/skus': () =>
          page([{ id: 's1', code: 'TEA-250', name: 'Green tea', status: 'active' }]),
        'GET /wms/batches': () => ({ data: [], meta: { page: 1, page_size: 100, total: 0 } }),
        [`GET /wms/transfers/${STN}`]: () => transfer(),
        [`PATCH /wms/transfers/${STN}`]: () => transfer({ expectedDays: 5, version: 2 }),
      },
      { permissions: ALL },
    );
    fireEvent.click(await screen.findByRole('link', { name: 'Edit' }));
    expect(
      await screen.findByRole('heading', { name: 'Edit STN STN-BLR-1-0001' }),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('DEL-1')).toHaveAttribute('readonly');
    expect(screen.getByText('TEA-250')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Expected days in transit'), {
      target: { value: '5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/transfers/${STN}`)?.data).toEqual({
        version: 1,
        notes: '',
        expectedDays: 5,
        lines: [{ skuId: 's1', qty: 10 }],
      }),
    );
  });

  it('does not offer Edit once the STN is approved', async () => {
    renderWarehouse(
      `/warehouse/transfers/${STN}`,
      { [`GET /wms/transfers/${STN}`]: () => transfer({ status: 'approved' }) },
      { permissions: ALL },
    );
    expect(await screen.findByRole('heading', { name: 'STN STN-BLR-1-0001' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('shows the approval refusal loudly', async () => {
    renderWarehouse(
      `/warehouse/transfers/${STN}`,
      {
        [`GET /wms/transfers/${STN}`]: () => transfer(),
        [`POST /wms/transfers/${STN}/approve`]: () => {
          throw httpError(403, 'TRANSFER_APPROVAL_REQUIRED: value above threshold');
        },
      },
      { permissions: ['wms.read', 'wms.transfers.create'] },
    );
    expect(await screen.findByText('Approval required.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Approval required: this transfer is above the value threshold',
    );
  });

  it('dispatches with the vehicle number', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/transfers/${STN}`,
      {
        [`GET /wms/transfers/${STN}`]: () =>
          transfer({ status: 'approved', approvedAt: '2026-12-18T11:00:00Z' }),
        [`POST /wms/transfers/${STN}/dispatch`]: () => inTransit(),
      },
      { permissions: ALL },
    );
    const form = await screen.findByRole('form', { name: 'Dispatch' });
    const button = within(form).getByRole('button', { name: 'Dispatch' });
    expect(button).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Vehicle number'), {
      target: { value: 'KA01AB1234' },
    });
    fireEvent.change(within(form).getByLabelText('Transporter (optional)'), {
      target: { value: 'VRL' },
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/transfers/${STN}/dispatch`)?.data).toMatchObject({
        vehicleNo: 'KA01AB1234',
        transporterName: 'VRL',
        clientEventId: expect.stringMatching(/^stn-dispatch-/),
      }),
    );
    expect(await screen.findByText(/challan DC-0001 · e-way bill EWB-1/)).toBeInTheDocument();
  });

  it('downloads the challan and receives short per line', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/transfers/${STN}`,
      {
        'GET /wms/bins': () => page([]),
        [`GET /wms/transfers/${STN}`]: () => inTransit(),
        'GET /wms/files/file-challan': () => new Blob(['%PDF']),
        [`POST /wms/transfers/${STN}/receive`]: () =>
          inTransit({ status: 'received', discrepancyUnits: 2 }),
      },
      { permissions: ALL },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Download challan' }));
    await waitFor(() => expect(lastCall(calls, 'GET', '/wms/files/file-challan')).toBeDefined());
    expect(screen.getByText(/PICK-01 · 10 · B1/)).toBeInTheDocument();
    const form = screen.getByRole('form', { name: 'Receive transfer' });
    fireEvent.change(within(form).getByLabelText('Received TEA-250'), { target: { value: '8' } });
    expect(within(form).getByText(/2 unit\(s\) short/)).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Receive' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/transfers/${STN}/receive`)?.data).toMatchObject({
        lines: [{ lineId: 'tl1', receivedQty: 8 }],
      }),
    );
  });

  it('resolves a dispute as lost in transit', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/transfers/${STN}`,
      {
        [`GET /wms/transfers/${STN}`]: () =>
          inTransit({ status: 'disputed', discrepancyUnits: 2, disputeReason: 'Box missing' }),
        [`POST /wms/transfers/${STN}/resolve`]: () => inTransit({ status: 'closed' }),
      },
      { permissions: ALL },
    );
    const form = await screen.findByRole('form', { name: 'Resolve dispute' });
    fireEvent.change(within(form).getByLabelText('Resolution'), {
      target: { value: 'lost_in_transit' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Resolve' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/transfers/${STN}/resolve`)?.data).toEqual({
        resolution: 'lost_in_transit',
      }),
    );
  });

  it('lists incoming in-transit STNs to receive', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/transfers/receive',
      { 'GET /wms/transfers': () => page([inTransit()]) },
      { permissions: ALL },
    );
    expect(await screen.findByRole('link', { name: 'Receive' })).toHaveAttribute(
      'href',
      `/warehouse/transfers/${STN}#receive`,
    );
    expect(lastCall(calls, 'GET', '/wms/transfers')!.params).toMatchObject({
      direction: 'incoming',
      status: 'in_transit',
    });
  });
});
