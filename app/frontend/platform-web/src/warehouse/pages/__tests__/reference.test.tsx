import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { LOC, READER, lastCall, profile, renderWarehouse } from './harness';

const reasons = [
  {
    id: 'r1',
    kind: 'adjustment',
    code: 'found_stock',
    label: 'Found stock',
    requiresPhoto: false,
    requiresApproval: true,
    isActive: true,
    version: 1,
  },
  {
    id: 'r2',
    kind: 'block',
    code: 'damaged_rack',
    label: 'Damaged rack',
    requiresPhoto: true,
    requiresApproval: false,
    isActive: false,
    version: 4,
  },
];
const checklists = [
  {
    id: 'q1',
    itemClass: 'cosmetic',
    name: 'Cosmetics inbound',
    steps: [
      { step: 'Seal intact', type: 'pass_fail', photoRequired: true },
      { step: 'Fill weight', type: 'measure', min: 48, max: 52 },
    ],
    isActive: true,
    version: 2,
  },
];

describe('Reason codes & QC checklists (P2-FE-06)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists reason codes and filters by kind', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/reasons', {
      'GET /wms/reason-codes': () => reasons,
    });
    expect(await screen.findByText('Found stock')).toBeInTheDocument();
    expect(screen.getByText('damaged_rack')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'block' } });
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/reason-codes')?.params).toEqual({ kind: 'block' }),
    );
  });

  it('creates a reason code with a lower-case code', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/reasons', {
      'GET /wms/reason-codes': () => reasons,
      'POST /wms/reason-codes': () => reasons[0],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New reason code' }));
    const drawer = await screen.findByRole('dialog', { name: 'New reason code' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(await within(drawer).findByText('Label is required.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Kind'), { target: { value: 'hold' } });
    fireEvent.change(within(drawer).getByLabelText('Code'), { target: { value: 'Recall_Hold' } });
    fireEvent.change(within(drawer).getByLabelText('Label'), {
      target: { value: 'Supplier recall' },
    });
    fireEvent.click(within(drawer).getByLabelText('Approval required'));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/reason-codes')?.data).toEqual({
        kind: 'hold',
        code: 'recall_hold',
        label: 'Supplier recall',
        requiresPhoto: false,
        requiresApproval: true,
      }),
    );
  });

  it('reactivates a code with its version', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/reasons', {
      'GET /wms/reason-codes': () => reasons,
      'PATCH /wms/reason-codes/r2': () => reasons[1],
    });
    await screen.findByText('Damaged rack');
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
    const drawer = await screen.findByRole('dialog', { name: 'Edit damaged_rack' });
    fireEvent.click(within(drawer).getByLabelText('Active'));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', '/wms/reason-codes/r2')?.data).toMatchObject({
        isActive: true,
        version: 4,
      }),
    );
  });

  it('shows QC checklists on their tab and edits steps', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/reasons?tab=qc', {
      'GET /wms/qc-checklists': () => checklists,
      'PATCH /wms/qc-checklists/q1': () => checklists[0],
    });
    expect(await screen.findByText('Cosmetics inbound')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'QC checklists' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const drawer = await screen.findByRole('dialog', { name: 'Edit Cosmetics inbound' });
    expect(within(drawer).getByLabelText('Item class')).toBeDisabled();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Add step' }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(await within(drawer).findByText('Every step needs a description.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Step 3'), {
      target: { value: 'Batch label legible' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Remove step 1' }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(lastCall(calls, 'PATCH', '/wms/qc-checklists/q1')).toBeDefined());
    expect(lastCall(calls, 'PATCH', '/wms/qc-checklists/q1')?.data).toEqual({
      name: 'Cosmetics inbound',
      isActive: true,
      version: 2,
      steps: [
        { step: 'Fill weight', type: 'measure', photoRequired: false, min: 48, max: 52 },
        { step: 'Batch label legible', type: 'pass_fail', photoRequired: false },
      ],
    });
  });
});

describe('Thresholds (P2-FE-06)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows money in rupees and saves paise strings with the version', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/thresholds', {
      [`GET /wms/thresholds/${LOC}`]: () => profile,
      [`PATCH /wms/thresholds/${LOC}`]: () => profile,
    });
    const manager = await screen.findByLabelText('Manager approval above (₹)');
    expect(manager).toHaveValue('5000');
    fireEvent.change(manager, { target: { value: '7500.5' } });
    fireEvent.change(screen.getByLabelText('Reservation expiry (hours)'), {
      target: { value: '72' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/thresholds/${LOC}`)?.data).toMatchObject({
        version: 1,
        adjustmentApprovalPaise: '750050',
        adjustmentOwnerApprovalPaise: '5000000',
        reservationExpiryHours: 72,
        strictFefo: true,
      }),
    );
  });

  it('rejects an owner limit below the manager limit and out-of-range hours', async () => {
    const { calls } = renderWarehouse('/warehouse/setup/thresholds', {
      [`GET /wms/thresholds/${LOC}`]: () => profile,
    });
    fireEvent.change(await screen.findByLabelText('Owner approval above (₹)'), {
      target: { value: '100' },
    });
    fireEvent.change(screen.getByLabelText('Reservation expiry (hours)'), {
      target: { value: '900' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));
    expect(
      await screen.findByText('Owner approval limit must be at least the manager limit.'),
    ).toBeInTheDocument();
    expect(screen.getByText('1 to 720 hours.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('is read-only without wms.setup.manage', async () => {
    renderWarehouse(
      '/warehouse/setup/thresholds',
      { [`GET /wms/thresholds/${LOC}`]: () => profile },
      { permissions: READER },
    );
    expect(await screen.findByLabelText('Manager approval above (₹)')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save thresholds' })).not.toBeInTheDocument();
  });
});
