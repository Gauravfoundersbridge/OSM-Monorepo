import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { LOC, lastCall, renderWarehouse } from './harness';

const PLANNER = ['wms.read', 'wms.waves.manage', 'wms.picking.assign', 'wms.picking.execute'];
const PICKER = ['wms.read', 'wms.picking.execute'];
const page = (data: unknown[], extra: Record<string, unknown> = {}) => ({
  data,
  meta: { page: 1, page_size: 50, total: data.length },
  ...extra,
});

const WAVE = 'a0000000-0000-4000-8000-000000000001';
const PL = 'b0000000-0000-4000-8000-000000000001';

const reasons = [
  {
    id: 'r1',
    kind: 'return_to_oms',
    code: 'cannot_fulfil',
    label: 'Cannot fulfil here',
    requiresPhoto: false,
    requiresApproval: false,
    isActive: true,
    version: 1,
  },
];

const order = (n: number, over: Record<string, unknown> = {}) => ({
  id: `o${n}`,
  orderId: `OMS-${n}`,
  orderNo: `SO-100${n}`,
  status: 'ready',
  locationId: LOC,
  locationCode: 'BLR-1',
  channelId: 'shopify',
  courierAccountId: 'delhivery-blr',
  courierMode: 'surface',
  cutoffAt: '2026-12-18T15:00:00Z',
  priority: 0,
  shipBy: null,
  minShelfLifeDays: null,
  lineCount: 1,
  unitCount: 2,
  lines: [{ orderLineId: `ol${n}`, skuId: 's1', skuCode: 'TEA-250', qty: 2 }],
  waveId: null,
  waveNo: null,
  allocatedAt: '2026-12-18T09:00:00Z',
  hasShort: false,
  flaggedAt: null,
  flagReason: null,
  closedAt: null,
  closedReason: null,
  closedNote: null,
  version: 1,
  cutoffMissed: false,
  stockCheck: 'ok',
  ...over,
});

const readyList = page(
  [order(1), order(2, { stockCheck: 'not_reserved', cutoffMissed: true, priority: 1 })],
  { summary: { orders: 2, units: 4, ok: 1, atRisk: 0, notReserved: 1, cutoffMissed: 1 } },
);

const preview = {
  locationId: LOC,
  ruleId: null,
  criteria: { cutoffWithinHours: 4, pickMode: 'auto' },
  readyOrders: 16,
  matched: 12,
  cappedOut: 2,
  kind: 'mixed',
  totals: { orders: 9, lines: 14, units: 31, picklists: 3, picklistsByKind: { batch: 1 } },
  excluded: [
    {
      orderId: 'OMS-7',
      orderNo: 'SO-1007',
      reason: 'stock_short',
      skuId: 's9',
      skuCode: 'HON-500',
      shortQty: 3,
    },
  ],
  picklists: [
    { kind: 'batch', orderIds: ['OMS-1', 'OMS-2'], lineCount: 2, units: 4, bins: 1 },
    { kind: 'cluster', orderIds: ['OMS-3', 'OMS-4'], lineCount: 6, units: 12, bins: 5 },
  ],
};

const wave = (status: string) => ({
  id: WAVE,
  waveNo: 'WV-BLR-1-1002',
  kind: 'mixed',
  status,
  locationId: LOC,
  locationCode: 'BLR-1',
  ruleId: null,
  ruleName: 'Evening cut-off',
  criteria: {},
  orderCount: 2,
  lineCount: 2,
  unitCount: 4,
  picklistCount: status === 'draft' ? 0 : 1,
  releasedAt: status === 'draft' ? null : '2026-12-18T10:00:00Z',
  releasedByName: status === 'draft' ? null : 'Ops Head',
  completedAt: null,
  cancelledReason: null,
  createdAt: '2026-12-18T09:30:00Z',
  createdByName: 'Ops Head',
  version: 1,
  orders: [
    {
      id: 'o1',
      orderId: 'OMS-1',
      orderNo: 'SO-1001',
      status: status === 'draft' ? 'waved' : 'picking',
      cutoffAt: '2026-12-18T15:00:00Z',
      courierAccountId: 'delhivery-blr',
      channelId: 'shopify',
      priority: 0,
      lineCount: 1,
      unitCount: 2,
      hasShort: false,
      flagReason: null,
    },
  ],
  picklists:
    status === 'draft'
      ? []
      : [
          {
            id: PL,
            picklistNo: 'PL-BLR-1-1005',
            kind: 'batch',
            status: 'in_progress',
            orderCount: 2,
            lineCount: 2,
            unitCount: 4,
            assignedTo: 'u2',
            assignedToName: 'Ravi',
            unitsPicked: 2,
            unitsShort: 1,
          },
        ],
});

const picklistRow = {
  id: PL,
  picklistNo: 'PL-BLR-1-1005',
  kind: 'cluster',
  status: 'open',
  locationId: LOC,
  locationCode: 'BLR-1',
  waveId: WAVE,
  waveNo: 'WV-BLR-1-1002',
  assignedTo: null,
  assignedToName: null,
  toteCodes: null,
  orderCount: 2,
  lineCount: 2,
  unitCount: 5,
  unitsPicked: 2,
  unitsShort: 3,
  binCount: 2,
  startedAt: null,
  completedAt: null,
  binVisits: null,
  durationS: null,
  flaggedAt: null,
  flagReason: null,
  createdAt: '2026-12-18T10:00:00Z',
  version: 1,
};

const pickLine = (over: Record<string, unknown>) => ({
  id: 'l1',
  sequence: 1,
  status: 'picked',
  orderId: 'OMS-1',
  orderNo: 'SO-1001',
  skuId: 's1',
  skuCode: 'TEA-250',
  skuName: 'Tea 250 g',
  binId: 'b1',
  binCode: 'A-01-01',
  zoneCode: 'PICK',
  batchId: null,
  batchNo: null,
  expiresOn: null,
  qtyToPick: 2,
  qtyPicked: 2,
  qtyShort: 0,
  remaining: 0,
  toteSlot: 1,
  toteCode: 'T-01',
  shortReason: null,
  skippedAt: null,
  pickedAt: '2026-12-18T10:05:00Z',
  pickedByName: 'Ravi',
  ...over,
});

describe('Outbound: Ready to pick (P7-FE-01)', () => {
  it('shows the stock check, filters by it and returns an order to OMS with a reason', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/ready',
      {
        'GET /wms/outbound/ready': () => readyList,
        'GET /wms/reason-codes': () => reasons,
        'POST /wms/outbound/ready/OMS-1/return-to-oms': () => ({
          orderId: 'OMS-1',
          status: 'returned_to_oms',
          releasedReservationIds: ['r1'],
        }),
      },
      { permissions: PLANNER },
    );
    expect(await screen.findByText('SO-1001')).toBeInTheDocument();
    expect(screen.getByText('Stock OK', { selector: '.wms-badge' })).toBeInTheDocument();
    expect(screen.getByText('Not reserved', { selector: '.wms-badge' })).toBeInTheDocument();
    expect(screen.getByText('Cut-off passed', { selector: '.wms-badge' })).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/outbound/ready')!.params).toMatchObject({
      location_id: LOC,
      sort: 'cutoff_at:asc',
    });

    fireEvent.change(screen.getByLabelText('Stock check'), { target: { value: 'at_risk' } });
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/outbound/ready')!.params).toMatchObject({
        stock: 'at_risk',
      }),
    );

    const row = screen.getByText('SO-1001').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Return to OMS' }));
    const dialog = await screen.findByRole('dialog', { name: 'Return SO-1001 to OMS' });
    const confirm = within(dialog).getByRole('button', { name: 'Return to OMS' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('combobox'), {
      target: { value: 'cannot_fulfil' },
    });
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), {
      target: { value: 'Damaged stock' },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/outbound/ready/OMS-1/return-to-oms')!.data).toEqual({
        reasonCode: 'cannot_fulfil',
        note: 'Damaged stock',
      }),
    );
  });

  it('plans a wave from hand-picked orders', async () => {
    renderWarehouse(
      '/warehouse/outbound/ready',
      {
        'GET /wms/outbound/ready': () => readyList,
        'GET /wms/reason-codes': () => reasons,
        'GET /wms/rules/wave': () => [],
      },
      { permissions: PLANNER },
    );
    fireEvent.click(await screen.findByLabelText('Select SO-1001'));
    fireEvent.click(screen.getByLabelText('Select SO-1002'));
    fireEvent.click(screen.getByRole('button', { name: 'Plan wave with 2 order(s)' }));
    expect(await screen.findByRole('heading', { name: 'Plan a wave' })).toBeInTheDocument();
    expect(screen.getByLabelText('Only these orders')).toHaveValue('OMS-1, OMS-2');
  });

  it('hides wave planning and return to OMS from readers', async () => {
    renderWarehouse(
      '/warehouse/outbound/ready',
      { 'GET /wms/outbound/ready': () => readyList, 'GET /wms/reason-codes': () => reasons },
      { permissions: ['wms.read'] },
    );
    expect(await screen.findByText('SO-1001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Plan wave/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Return to OMS' })).not.toBeInTheDocument();
  });
});

describe('Outbound: Waves (P7-FE-01)', () => {
  it('previews a wave from a rule before creating the draft', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/waves/new',
      {
        'GET /wms/rules/wave': () => [
          {
            id: 'rule-1',
            locationId: LOC,
            locationCode: 'BLR-1',
            name: 'Evening cut-off',
            priority: 10,
            conditions: { cutoffWithinHours: 4 },
            outcome: { pickMode: 'auto', maxOrders: 200 },
            isActive: true,
            version: 1,
          },
        ],
        'POST /wms/waves/preview': () => preview,
        'POST /wms/waves': () => ({
          id: WAVE,
          waveNo: 'WV-BLR-1-1002',
          status: 'draft',
          orders: 9,
        }),
        [`GET /wms/waves/${WAVE}`]: () => wave('draft'),
      },
      { permissions: PLANNER },
    );
    const create = await screen.findByRole('button', { name: 'Create draft wave' });
    expect(create).toBeDisabled();
    fireEvent.change(await screen.findByLabelText('Wave rule'), { target: { value: 'rule-1' } });
    expect(screen.getByText(/Rule: cut-off within 4 h/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Max orders'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    const result = await screen.findByLabelText('Wave preview');
    expect(within(result).getByText('9')).toBeInTheDocument();
    expect(within(result).getByText(/2 over the caps wait for the next wave/)).toBeInTheDocument();
    expect(screen.getByText('Not enough pickable stock')).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/waves/preview')!.data).toEqual({
      locationId: LOC,
      ruleId: 'rule-1',
      criteria: { maxOrders: 50 },
    });
    // Nothing is written by a preview.
    expect(lastCall(calls, 'POST', '/wms/waves')).toBeUndefined();

    // Changing the criteria needs a new preview before creating.
    fireEvent.change(screen.getByLabelText('Max orders'), { target: { value: '40' } });
    expect(create).toBeDisabled();
    expect(screen.getByText(/criteria changed since the preview/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Max orders'), { target: { value: '50' } });
    expect(create).toBeEnabled();
    fireEvent.click(create);
    expect(await screen.findByRole('heading', { name: 'Wave WV-BLR-1-1002' })).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/waves')!.data).toEqual({
      locationId: LOC,
      ruleId: 'rule-1',
      criteria: { maxOrders: 50 },
    });
  });

  it('releases a draft wave and cancels another with a reason', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/outbound/waves/${WAVE}`,
      {
        [`GET /wms/waves/${WAVE}`]: () => wave('draft'),
        [`POST /wms/waves/${WAVE}/release`]: () => ({
          id: WAVE,
          waveNo: 'WV-BLR-1-1002',
          status: 'released',
          picklists: [{ id: PL }],
          orders: 2,
        }),
        [`POST /wms/waves/${WAVE}/cancel`]: () => ({ id: WAVE, status: 'cancelled' }),
      },
      { permissions: PLANNER },
    );
    expect(await screen.findByText(/stock is allocated \(bin and batch\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    const dialog = await screen.findByRole('dialog', { name: 'Release WV-BLR-1-1002' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/waves/${WAVE}/release`)).toBeDefined(),
    );
    expect(await screen.findByText('WV-BLR-1-1002 released: 1 pick list(s)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel draft' }));
    const cancel = await screen.findByRole('dialog', { name: 'Cancel WV-BLR-1-1002' });
    const button = within(cancel).getByRole('button', { name: 'Cancel wave' });
    expect(button).toBeDisabled();
    fireEvent.change(within(cancel).getByLabelText('Reason'), {
      target: { value: 'Courier pickup moved' },
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/waves/${WAVE}/cancel`)!.data).toEqual({
        reason: 'Courier pickup moved',
      }),
    );
  });

  it('shows a released wave’s pick lists with progress and no draft actions', async () => {
    renderWarehouse(
      `/warehouse/outbound/waves/${WAVE}`,
      { [`GET /wms/waves/${WAVE}`]: () => wave('picking') },
      { permissions: PLANNER },
    );
    expect(await screen.findByRole('link', { name: 'PL-BLR-1-1005' })).toHaveAttribute(
      'href',
      `/warehouse/outbound/picklists/${PL}`,
    );
    expect(screen.getAllByText(/1 short/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Release' })).not.toBeInTheDocument();
  });

  it('lists waves by status', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/waves',
      { 'GET /wms/waves': () => page([wave('released')]) },
      { permissions: PLANNER },
    );
    expect(await screen.findByRole('link', { name: 'WV-BLR-1-1002' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Draft' }));
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/waves')!.params).toMatchObject({ status: 'draft' }),
    );
  });
});

describe('Outbound: Pick lists (P7-FE-01)', () => {
  it('opens on my lists for a picker and takes an unassigned list', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/picklists?view=unassigned',
      {
        'GET /wms/picklists': () => page([picklistRow]),
        [`POST /wms/picklists/${PL}/assign`]: () => ({
          id: PL,
          assignedTo: 'u1',
          assignedToName: 'Ops Head',
        }),
      },
      { permissions: PICKER },
    );
    expect(await screen.findByRole('link', { name: 'PL-BLR-1-1005' })).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/picklists')!.params).toMatchObject({
      assigned: 'unassigned',
      state_group: 'open',
    });
    expect(screen.getByText(/3 short/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/picklists/${PL}/assign`)!.data).toEqual({}),
    );
  });

  it('lets a manager assign a list to a picker', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/picklists?view=open',
      {
        'GET /wms/picklists': () => page([picklistRow]),
        'GET /wms/users': () => [
          {
            userId: 'u2',
            employeeCode: 'ravi',
            displayName: 'Ravi',
            isActive: true,
            pinSet: true,
            assignments: [
              {
                id: 'a1',
                roleCode: 'floor',
                locationId: LOC,
                locationCode: 'BLR-1',
                isActive: true,
              },
            ],
          },
        ],
        [`POST /wms/picklists/${PL}/assign`]: () => ({
          id: PL,
          assignedTo: 'u2',
          assignedToName: 'Ravi',
        }),
      },
      { permissions: [...PLANNER, 'wms.setup.manage'] },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog', { name: 'Assign PL-BLR-1-1005' });
    await within(dialog).findByRole('option', { name: 'Ravi (ravi)' });
    fireEvent.change(within(dialog).getByLabelText('Picker'), { target: { value: 'u2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/picklists/${PL}/assign`)!.data).toEqual({
        userId: 'u2',
      }),
    );
    expect(await screen.findByText('PL-BLR-1-1005 assigned to Ravi')).toBeInTheDocument();
  });

  it('lists the count tasks short picks opened', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/picklists?view=counts',
      {
        'GET /wms/count-tasks': () =>
          page([
            {
              id: 'ct1',
              taskNo: 'CT-BLR-1-1001',
              locationId: LOC,
              locationCode: 'BLR-1',
              binId: 'b2',
              binCode: 'B-02-02',
              source: 'short_pick',
              sourceRef: 'l2',
              reasonCode: 'not_found',
              status: 'open',
              assignedTo: null,
              note: 'Short pick on order OMS-2',
              createdAt: '2026-12-18T10:10:00Z',
            },
          ]),
      },
      { permissions: PICKER },
    );
    expect(await screen.findByText('CT-BLR-1-1001')).toBeInTheDocument();
    expect(screen.getByText('B-02-02')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/count-tasks')!.params).toMatchObject({
      source: 'short_pick',
      location_id: LOC,
    });
    expect(lastCall(calls, 'GET', '/wms/picklists')).toBeUndefined();
  });

  it('shows a pick list’s path, next bin, totes and short picks', async () => {
    renderWarehouse(
      `/warehouse/outbound/picklists/${PL}`,
      {
        [`GET /wms/picklists/${PL}`]: () => ({
          ...picklistRow,
          status: 'in_progress',
          assignedTo: 'u2',
          assignedToName: 'Ravi',
          toteCodes: ['T-01', 'T-02'],
          lines: [
            pickLine({}),
            pickLine({
              id: 'l2',
              sequence: 2,
              status: 'open',
              orderId: 'OMS-2',
              orderNo: 'SO-1002',
              binCode: 'B-02-02',
              qtyToPick: 3,
              qtyPicked: 0,
              qtyShort: 1,
              remaining: 2,
              toteSlot: 2,
              toteCode: 'T-02',
              shortReason: 'not_found',
              pickedAt: null,
              pickedByName: null,
            }),
          ],
          totes: [
            { id: 't1', code: 'T-01', status: 'in_use' },
            { id: 't2', code: 'T-02', status: 'in_use' },
          ],
          next: {
            binId: 'b2',
            binCode: 'B-02-02',
            zoneCode: 'PICK',
            lineIds: ['l2'],
            remaining: 2,
          },
        }),
      },
      { permissions: PLANNER },
    );
    expect(
      await screen.findByRole('heading', { name: 'Pick list PL-BLR-1-1005' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Totes: T-01, T-02')).toBeInTheDocument();
    expect(screen.getByText(/Next bin/)).toHaveTextContent(
      'Next bin B-02-02 (zone PICK) · 2 unit(s)',
    );
    expect(screen.getByText(/1 × TEA-250 in B-02-02 for SO-1002/)).toHaveTextContent('not_found');
    expect(screen.getByRole('button', { name: 'Reassign' })).toBeInTheDocument();
  });
});
