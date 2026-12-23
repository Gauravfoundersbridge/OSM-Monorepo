import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { BIN, LOC, ZONE, binRow, lastCall, renderWarehouse, zoneRow } from './harness';

const MANAGER = ['wms.read', 'wms.counts.manage', 'wms.counts.execute', 'wms.counts.approve'];
const COUNTER = ['wms.read', 'wms.counts.execute'];
const TASK = 'f0000000-0000-4000-8000-000000000001';
const PLAN = 'f0000000-0000-4000-8000-000000000002';

const page = (data: unknown[]) => ({ data, meta: { page: 1, page_size: 50, total: data.length } });

const accuracy = {
  binsCounted: 40,
  binsZeroVariance: 37,
  accuracyPct: 92.5,
  linesWithVariance: 4,
  netVarianceQty: -3,
  pendingApprovals: 2,
  byZone: [{ zoneCode: 'PICK', binsCounted: 40, binsZeroVariance: 37, accuracyPct: 92.5 }],
};

const plan = (over: Record<string, unknown> = {}) => ({
  id: PLAN,
  planNo: 'CP-BLR-1-001',
  locationId: LOC,
  locationCode: 'BLR-1',
  name: 'Weekly pick face',
  scope: { zoneIds: [ZONE], onlyWithStock: true },
  schedule: { frequency: 'weekly', dayOfWeek: 1 },
  blind: true,
  tolerancePct: 2,
  status: 'active',
  lastGeneratedAt: null,
  nextRunOn: '2026-12-21',
  openTasks: 3,
  createdAt: '2026-12-18T10:00:00Z',
  version: 1,
  ...over,
});

const task = (over: Record<string, unknown> = {}) => ({
  id: TASK,
  taskNo: 'CT-BLR-1-0001',
  locationId: LOC,
  locationCode: 'BLR-1',
  binId: BIN,
  binCode: 'PICK-01-01-A-1',
  zoneCode: 'PICK',
  planId: PLAN,
  planNo: 'CP-BLR-1-001',
  planName: 'Weekly pick face',
  source: 'plan',
  sourceRef: null,
  reasonCode: null,
  status: 'in_progress',
  blind: true,
  tolerancePct: 2,
  assignedTo: 'u1',
  assignedToName: 'Ops Head',
  countedBy: null,
  countedByName: null,
  recountOf: null,
  recountOfNo: null,
  recountTaskId: null,
  startedAt: '2026-12-19T09:00:00Z',
  submittedAt: null,
  completedAt: null,
  varianceLines: 0,
  zeroVariance: null,
  note: null,
  createdAt: '2026-12-18T10:00:00Z',
  version: 1,
  ...over,
});

const countLine = (over: Record<string, unknown> = {}) => ({
  id: 'cl1',
  skuId: 's1',
  skuCode: 'TEA-250',
  skuName: 'Green tea 250 g',
  batchId: null,
  batchNo: null,
  expectedQty: 10,
  countedQty: 8,
  varianceQty: -2,
  variancePct: -20,
  varianceValuePaise: '-50000',
  status: 'pending_approval',
  approvalLevel: 'supervisor',
  approvedBy: null,
  approvedByName: null,
  approvedAt: null,
  adjustmentId: null,
  adjustmentNo: null,
  note: null,
  countedAt: '2026-12-19T10:00:00Z',
  ...over,
});

const expectedRow = {
  skuId: 's1',
  skuCode: 'TEA-250',
  skuName: 'Green tea 250 g',
  batchId: 'bt1',
  batchNo: 'B1',
  expectedQty: 10,
};

const common = {
  'GET /wms/zones': () => [zoneRow],
  'GET /wms/bins': () => page([binRow]),
  'GET /wms/catalogue/skus': () =>
    page([{ id: 's2', code: 'MUG-01', name: 'Mug', status: 'active' }]),
};

describe('Count plans (P9-FE-01)', () => {
  it('lists plans and creates one with zone scope, schedule, blind and tolerance', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/counts/plans',
      {
        ...common,
        'GET /wms/count-plans': () => page([plan()]),
        'POST /wms/count-plans': () => plan({ id: PLAN }),
        [`GET /wms/count-plans/${PLAN}`]: () => ({
          ...plan(),
          taskCounts: { open: 3 },
          accuracy,
        }),
      },
      { permissions: MANAGER },
    );
    expect(await screen.findByRole('link', { name: 'Weekly pick face' })).toBeInTheDocument();
    expect(screen.getByText('Weekly on Monday')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New plan' }));
    const drawer = await screen.findByRole('dialog', { name: 'New count plan' });
    fireEvent.change(within(drawer).getByLabelText('Name'), { target: { value: 'Pick face' } });
    fireEvent.click(await within(drawer).findByLabelText('PICK — Pick face'));
    fireEvent.change(within(drawer).getByLabelText('Frequency'), {
      target: { value: 'monthly' },
    });
    fireEvent.change(within(drawer).getByLabelText('Day of month (1–28)'), {
      target: { value: '5' },
    });
    fireEvent.change(within(drawer).getByLabelText(/Variance tolerance/), {
      target: { value: '3' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Create plan' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/count-plans')?.data).toEqual({
        locationId: LOC,
        name: 'Pick face',
        scope: { zoneIds: [ZONE], onlyWithStock: true },
        schedule: { frequency: 'monthly', dayOfMonth: 5 },
        blind: true,
        tolerancePct: 3,
      }),
    );
    expect(await screen.findByRole('region', { name: 'Accuracy' })).toHaveTextContent('92.5%');
  });

  it('generates tasks and pauses a plan', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/counts/plans/${PLAN}`,
      {
        ...common,
        [`GET /wms/count-plans/${PLAN}`]: () => ({ ...plan(), taskCounts: { open: 3 }, accuracy }),
        [`POST /wms/count-plans/${PLAN}/generate`]: () => ({
          planId: PLAN,
          created: 4,
          skipped: 1,
          taskIds: [],
        }),
        [`PATCH /wms/count-plans/${PLAN}`]: () => plan({ status: 'paused' }),
      },
      { permissions: MANAGER },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Generate tasks now' }));
    expect(await screen.findByText(/4 task\(s\) created, 1 bin\(s\) skipped/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/count-plans/${PLAN}`)?.data).toEqual({
        status: 'paused',
        version: 1,
      }),
    );
  });
});

describe('Count tasks (P9-FE-01)', () => {
  it('lists recounts and claims an open task', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/counts/tasks?view=recounts',
      {
        ...common,
        'GET /wms/count-tasks': () =>
          page([task({ status: 'open', recountOf: 'x', recountOfNo: 'CT-BLR-1-0000' })]),
        [`POST /wms/count-tasks/${TASK}/claim`]: () => task(),
        [`GET /wms/count-tasks/${TASK}`]: () => ({
          ...task(),
          expectedHidden: true,
          expected: [],
          lines: [],
        }),
      },
      { permissions: COUNTER },
    );
    expect(await screen.findByText('Recount of CT-BLR-1-0000')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/count-tasks')!.params).toMatchObject({ recount: 'true' });
    fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/count-tasks/${TASK}/claim`)).toBeDefined(),
    );
    expect(
      await screen.findByText(/Blind count: expected quantities are hidden/),
    ).toBeInTheDocument();
  });

  it('creates a manual count task for chosen bins', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/counts/tasks',
      {
        ...common,
        'GET /wms/count-tasks': () => page([]),
        'POST /wms/count-tasks': () => ({ created: 1, taskIds: [TASK] }),
      },
      { permissions: MANAGER },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Count bins now' }));
    const drawer = await screen.findByRole('dialog', { name: 'Count bins now' });
    await within(drawer).findByRole('option', { name: /PICK-01-01-A-1/ });
    fireEvent.change(within(drawer).getByLabelText('Add bin'), { target: { value: BIN } });
    expect(within(drawer).getByRole('list', { name: 'Bins to count' })).toHaveTextContent(
      'PICK-01-01-A-1',
    );
    fireEvent.click(within(drawer).getByRole('button', { name: /Create 1 task/ }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/count-tasks')?.data).toEqual({
        locationId: LOC,
        binIds: [BIN],
        blind: true,
      }),
    );
  });
});

describe('Count entry (P9-FE-01)', () => {
  it('hides expected quantities on a blind count and submits what was found', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/counts/tasks/${TASK}`,
      {
        ...common,
        [`GET /wms/count-tasks/${TASK}`]: () => ({
          ...task(),
          expectedHidden: true,
          expected: [],
          lines: [],
        }),
        [`POST /wms/count-tasks/${TASK}/submit`]: () => ({
          ...task({ status: 'submitted' }),
          expectedHidden: false,
          expected: [],
          lines: [],
        }),
      },
      { permissions: COUNTER },
    );
    await screen.findByText(/Blind count: expected quantities are hidden/);
    expect(screen.queryByRole('columnheader', { name: 'Expected' })).not.toBeInTheDocument();
    expect(screen.queryByText('10')).not.toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Submit count' });
    expect(submit).toBeDisabled();
    await screen.findByRole('option', { name: 'MUG-01 — Mug' });
    fireEvent.change(screen.getByLabelText('Found something else?'), { target: { value: 's2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    fireEvent.change(screen.getByLabelText('Counted MUG-01'), { target: { value: '4' } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/count-tasks/${TASK}/submit`)?.data).toMatchObject({
        lines: [{ skuId: 's2', countedQty: 4 }],
        clientEventId: expect.stringMatching(/^count-submit-/),
      }),
    );
  });

  it('shows expected quantities on an informed count and submits per position', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/counts/tasks/${TASK}`,
      {
        ...common,
        [`GET /wms/count-tasks/${TASK}`]: () => ({
          ...task({ blind: false }),
          expectedHidden: false,
          expected: [expectedRow],
          lines: [],
        }),
        [`POST /wms/count-tasks/${TASK}/submit`]: () => ({
          ...task({ status: 'completed' }),
          expectedHidden: false,
          expected: [],
          lines: [],
        }),
      },
      { permissions: COUNTER },
    );
    const table = await screen.findByRole('table', { name: 'Count lines' });
    expect(within(table).getByRole('columnheader', { name: 'Expected' })).toBeInTheDocument();
    expect(within(table).getByText('10')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Counted TEA-250 B1'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit count' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/count-tasks/${TASK}/submit`)?.data).toMatchObject({
        lines: [{ skuId: 's1', batchId: 'bt1', countedQty: 10 }],
      }),
    );
  });

  it('approves a pending variance on a submitted task', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/counts/tasks/${TASK}`,
      {
        [`GET /wms/count-tasks/${TASK}`]: () => ({
          ...task({ status: 'submitted' }),
          expectedHidden: false,
          expected: [expectedRow],
          lines: [countLine()],
        }),
        [`POST /wms/count-tasks/${TASK}/variances/cl1/approve`]: () => ({
          ...task({ status: 'completed' }),
          expectedHidden: false,
          expected: [],
          lines: [countLine({ status: 'posted' })],
        }),
      },
      { permissions: MANAGER },
    );
    expect(await screen.findByText('−2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), {
      target: { value: 'Checked twice' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve and post' }));
    await waitFor(() =>
      expect(
        lastCall(calls, 'POST', `/wms/count-tasks/${TASK}/variances/cl1/approve`)?.data,
      ).toEqual({ note: 'Checked twice' }),
    );
  });
});

describe('Variances (P9-FE-01)', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    ...countLine(),
    taskId: TASK,
    taskNo: 'CT-BLR-1-0001',
    binCode: 'PICK-01-01-A-1',
    locationId: LOC,
    locationCode: 'BLR-1',
    countedByName: 'Picker 1',
    canApprove: true,
    refusal: null,
    ...over,
  });

  it('rejects with a note, and shows the refusal where the user cannot approve', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/counts/variances',
      {
        'GET /wms/count-variances': () =>
          page([
            row(),
            row({
              id: 'cl2',
              skuCode: 'MUG-01',
              canApprove: false,
              refusal: 'SELF_APPROVAL: you counted this bin',
            }),
          ]),
        [`POST /wms/count-tasks/${TASK}/variances/cl1/reject`]: () => ({
          ...task({ status: 'completed' }),
          expectedHidden: false,
          expected: [],
          lines: [],
        }),
      },
      { permissions: MANAGER },
    );
    expect(await screen.findByText('SELF_APPROVAL: you counted this bin')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/count-variances')!.params).toMatchObject({
      status: 'pending_approval',
    });
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reject' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: 'Recount first' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(
        lastCall(calls, 'POST', `/wms/count-tasks/${TASK}/variances/cl1/reject`)?.data,
      ).toEqual({ note: 'Recount first' }),
    );
  });
});

describe('Count history (P9-FE-01)', () => {
  it('shows accuracy KPIs and completed counts', async () => {
    const { calls } = renderWarehouse('/warehouse/counts/history', {
      'GET /wms/counts/accuracy': () => accuracy,
      'GET /wms/count-tasks': () =>
        page([task({ status: 'completed', zeroVariance: true, countedByName: 'Picker 1' })]),
    });
    const panel = await screen.findByRole('region', { name: 'Accuracy' });
    expect(within(panel).getAllByText('92.5%').length).toBeGreaterThan(0);
    expect(await screen.findByText('No variance')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/count-tasks')!.params).toMatchObject({
      status: 'completed',
    });
  });
});
