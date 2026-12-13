import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LOC, BIN, SKU, lastCall, renderWarehouse } from './harness';

const SUPERVISOR = [
  'wms.read',
  'wms.stock.hold',
  'wms.stock.adjust',
  'wms.stock.move',
  'wms.batches.block',
];
const MANAGER_OPS = [...SUPERVISOR, 'wms.stock.approve_adjustment', 'wms.setup.manage'];
const FLOOR = ['wms.read', 'wms.stock.move'];
const page = (data: unknown[]) => ({ data, meta: { page: 1, page_size: 50, total: data.length } });

const stockRow = {
  skuId: SKU,
  skuCode: 'SER-100',
  skuName: 'Vitamin C Serum',
  category: 'Skincare',
  imageUrl: null,
  abcClass: 'A',
  isBatchTracked: true,
  isExpiryTracked: true,
  locationId: LOC,
  locationCode: 'BLR-1',
  onHand: 120,
  available: 100,
  sellableAvailable: 60,
  reservedUnpinned: 70,
  reservedPinned: 0,
  received: 0,
  qcHold: 0,
  picked: 0,
  packed: 0,
  damaged: 4,
  returned: 0,
  inTransit: 0,
  heldQty: 40,
  availableToPromise: 0,
  negativeRisk: true,
  binCount: 2,
  nearestExpiry: '2030-01-01',
  lastMovementAt: '2026-12-01T10:00:00Z',
};

const position = {
  id: 'pos-1',
  locationId: LOC,
  locationCode: 'BLR-1',
  locationKind: 'warehouse',
  binId: BIN,
  binCode: 'PICK-01-01-A-1',
  zoneCode: 'PICK',
  zoneKind: 'pick',
  binStatus: 'active',
  skuId: SKU,
  skuCode: 'SER-100',
  skuName: 'Vitamin C Serum',
  batchId: 'b1',
  batchNo: 'B-001',
  expiresOn: '2030-01-01',
  batchStatus: 'active',
  state: 'available',
  qty: 40,
  held: true,
  lastMovementAt: '2026-12-01T10:00:00Z',
};

const reasons = [
  {
    id: 'r1',
    kind: 'hold',
    code: 'investigation',
    label: 'Investigation',
    requiresPhoto: false,
    requiresApproval: false,
    isActive: true,
    version: 1,
  },
  {
    id: 'r2',
    kind: 'block',
    code: 'recall',
    label: 'Recall',
    requiresPhoto: false,
    requiresApproval: false,
    isActive: true,
    version: 1,
  },
  {
    id: 'r3',
    kind: 'adjustment',
    code: 'count_correction',
    label: 'Count correction',
    requiresPhoto: false,
    requiresApproval: false,
    isActive: true,
    version: 1,
  },
];

describe('Stock by SKU (P4-FE-01)', () => {
  it('shows sellable, held and ATP risk, hides value without valuation, expands to positions', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/stock?held=true',
      {
        'GET /wms/inventory': () => page([stockRow]),
        'GET /wms/inventory/positions': () => page([position]),
        'GET /wms/catalogue/categories': () => [],
        'GET /wms/zones': () => [],
        'GET /wms/reason-codes': () => reasons,
      },
      { permissions: SUPERVISOR },
    );
    expect(await screen.findByText('SER-100')).toBeInTheDocument();
    const row = screen.getByText('SER-100').closest('tr')!;
    expect(within(row).getByText('60')).toBeInTheDocument(); // sellable
    expect(within(row).getByText('40')).toBeInTheDocument(); // held
    expect(within(row).getByText('0 ⚠')).toBeInTheDocument(); // negative ATP risk
    expect(screen.queryByText('Value')).not.toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/inventory')?.params).toMatchObject({
      held: 'true',
      location_id: LOC,
    });

    fireEvent.click(within(row).getByRole('button', { name: 'Expand row' }));
    expect(await screen.findByText('PICK-01-01-A-1')).toBeInTheDocument();
    expect(screen.getAllByText('Held').length).toBeGreaterThan(0);
    expect(within(row).getByRole('link', { name: 'Ledger' })).toHaveAttribute(
      'href',
      `/warehouse/inventory/ledger?sku_id=${SKU}&location_id=${LOC}`,
    );
  });

  it('places a SKU hold with a reason', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/stock',
      {
        'GET /wms/inventory': () => page([stockRow]),
        'GET /wms/catalogue/categories': () => [],
        'GET /wms/zones': () => [],
        'GET /wms/reason-codes': () => reasons,
        'POST /wms/holds': () => ({ id: 'h1', scopeLabel: 'SER-100' }),
      },
      { permissions: SUPERVISOR },
    );
    const row = (await screen.findByText('SER-100')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Hold' }));
    const dialog = await screen.findByRole('dialog');
    const place = within(dialog).getByRole('button', { name: 'Place hold' });
    expect(place).toBeDisabled();
    await within(dialog).findByRole('option', { name: /Investigation/ });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Reason' }), {
      target: { value: 'investigation' },
    });
    fireEvent.click(place);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/holds')?.data).toEqual({
        locationId: LOC,
        scopeKind: 'sku',
        scopeId: SKU,
        reasonCode: 'investigation',
      }),
    );
  });

  it('read-only users get no operation buttons', async () => {
    renderWarehouse(
      '/warehouse/inventory/stock',
      {
        'GET /wms/inventory': () => page([stockRow]),
        'GET /wms/catalogue/categories': () => [],
        'GET /wms/zones': () => [],
      },
      { permissions: ['wms.read'] },
    );
    const row = (await screen.findByText('SER-100')).closest('tr')!;
    expect(within(row).queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument();
    expect(within(row).queryByRole('link', { name: 'Adjust' })).not.toBeInTheDocument();
  });
});

describe('Stock by bin (P4-FE-02)', () => {
  it('lists bins with utilisation and their contents', async () => {
    renderWarehouse(
      '/warehouse/inventory/bins',
      {
        'GET /wms/inventory/bins': () =>
          page([
            {
              id: BIN,
              code: 'PICK-01-01-A-1',
              locationId: LOC,
              locationCode: 'BLR-1',
              zoneCode: 'PICK',
              zoneKind: 'pick',
              binTypeCode: 'SHELF-S',
              capacityMeasure: 'units',
              status: 'active',
              blockReason: null,
              overCapacity: false,
              isPickable: true,
              lastCountedAt: null,
              utilisationPct: 80,
              usedUnits: 40,
              binHeld: true,
              contents: [{ ...position, id: 'c1' }],
            },
          ]),
        'GET /wms/zones': () => [],
      },
      { permissions: SUPERVISOR },
    );
    const row = (await screen.findByText('PICK-01-01-A-1')).closest('tr')!;
    expect(within(row).getByRole('meter')).toHaveAttribute('aria-valuenow', '80');
    expect(within(row).getByText('1 SKU · 40 units')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Hold bin' })).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Expand row' }));
    expect(await screen.findByText('B-001')).toBeInTheDocument();
  });
});

describe('Batches & expiry (P4-FE-03)', () => {
  const batch = {
    id: 'b1',
    batchNo: 'B-001',
    skuId: SKU,
    skuCode: 'SER-100',
    skuName: 'Vitamin C Serum',
    manufacturedOn: null,
    expiresOn: '2030-01-01',
    receivedOn: null,
    status: 'active',
    expiryBucket: 'gt90',
    daysToExpiry: 1000,
    onHand: 70,
    binCount: 2,
    locationCount: 2,
    qtyByState: { available: 70 },
    statusReason: null,
    statusNote: null,
    statusChangedAt: null,
  };

  it('filters by expiry window and recalls a batch with a reason', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/batches',
      {
        'GET /wms/batches': () => ({
          ...page([batch]),
          buckets: [{ bucket: 'expired', batches: 3, qty: 9 }],
        }),
        'GET /wms/reason-codes': () => reasons,
        'PATCH /wms/batches/b1': () => ({
          id: 'b1',
          batchNo: 'B-001',
          status: 'recalled',
          locations: 2,
          sweep: { expired: 0, drafts: 1, moveTasks: 2, skipped: [] },
        }),
      },
      { permissions: SUPERVISOR },
    );
    expect(await screen.findByText('B-001')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/batches')?.params).toMatchObject({ expiring_within: '90' });
    fireEvent.click(screen.getByRole('tab', { name: 'Expired (3)' }));
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/batches')?.params).toMatchObject({ bucket: 'expired' }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Recall' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: /Recall/ });
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'recall' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Recall' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', '/wms/batches/b1')?.data).toEqual({
        action: 'recall',
        reasonCode: 'recall',
      }),
    );
    expect(await screen.findByText(/2 quarantine moves, 1 write-off drafts/)).toBeInTheDocument();
  });
});

describe('Ledger (P4-FE-04)', () => {
  const entry = (id: string) => ({
    id,
    postingId: `p-${id}`,
    recordedAt: '2026-12-01T10:00:00Z',
    occurredAt: '2026-12-01T10:00:00Z',
    locationCode: 'BLR-1',
    skuCode: 'SER-100',
    skuName: 'Serum',
    batchNo: null,
    fromBin: null,
    toBin: 'PICK-01-01-A-1',
    fromState: null,
    toState: 'available',
    qty: 5,
    reasonCode: 'receipt',
    documentKind: 'grn',
    documentId: `GRN-${id}`,
    actorUserId: null,
    actorName: null,
    note: null,
  });

  it('pages with the keyset cursor', async () => {
    const { calls } = renderWarehouse('/warehouse/inventory/ledger', {
      'GET /wms/ledger': (config) =>
        (config.params as { cursor?: string }).cursor
          ? { data: [entry('2')], meta: { limit: 100, next_cursor: null } }
          : { data: [entry('1')], meta: { limit: 100, next_cursor: 'c-1' } },
      'GET /wms/skus': () => page([]),
    });
    expect(await screen.findByText('Grn GRN-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Grn GRN-2')).toBeInTheDocument();
    expect(screen.getAllByText('Grn GRN-1')).toHaveLength(1);
    expect(lastCall(calls, 'GET', '/wms/ledger')?.params).toMatchObject({ cursor: 'c-1' });
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});

describe('Reservations (P4-FE-04)', () => {
  it('lets a supervisor release an active reservation with a reason', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/reservations',
      {
        'GET /wms/reservations': () =>
          page([
            {
              id: 'res1',
              locationId: LOC,
              locationCode: 'BLR-1',
              skuId: SKU,
              skuCode: 'SER-100',
              skuName: 'Serum',
              binId: null,
              binCode: null,
              batchId: null,
              batchNo: null,
              qty: 3,
              pickedQty: 0,
              ownerKind: 'order_line',
              ownerId: 'SO-1',
              status: 'active',
              expiresAt: null,
              createdAt: '2026-12-01T10:00:00Z',
              releasedAt: null,
              releaseReason: null,
            },
          ]),
        'POST /wms/reservations/res1/release': () => ({ id: 'res1' }),
      },
      { permissions: SUPERVISOR },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Release' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('combobox'), {
      target: { value: 'stuck_reservation' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/reservations/res1/release')?.data).toEqual({
        reason: 'stuck_reservation',
      }),
    );
  });
});

describe('Holds (P4-FE-05)', () => {
  it('releases an active hold with a typed reason', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/holds',
      {
        'GET /wms/holds': () =>
          page([
            {
              id: 'h1',
              locationId: LOC,
              locationCode: 'BLR-1',
              scopeKind: 'bin',
              scopeId: BIN,
              scopeLabel: 'PICK-01-01-A-1',
              reasonCode: 'investigation',
              reasonLabel: 'Investigation',
              note: null,
              placedByName: 'Sup',
              placedAt: '2026-12-01T10:00:00Z',
              releasedByName: null,
              releasedAt: null,
              releaseReason: null,
              heldQty: 40,
              onHandQty: 40,
            },
          ]),
        'GET /wms/skus': () => page([]),
        'POST /wms/holds/h1/release': () => ({ id: 'h1' }),
      },
      { permissions: SUPERVISOR },
    );
    expect(await screen.findByText('PICK-01-01-A-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Release' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'cleared' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/holds/h1/release')?.data).toEqual({ reason: 'cleared' }),
    );
  });
});

describe('Adjustments (P4-FE-05)', () => {
  const adjustment = {
    id: 'a1',
    adjustmentNo: 'ADJ-BLR-1-1001',
    locationId: LOC,
    locationCode: 'BLR-1',
    locationKind: 'warehouse',
    kind: 'damage',
    reasonCode: 'damaged_in_handling',
    reasonLabel: 'Damaged in handling',
    note: null,
    status: 'pending_approval',
    requiredLevel: 'manager',
    totalValuePaise: '600000',
    negativeValuePaise: '600000',
    positiveValuePaise: '0',
    sourceKind: 'manual',
    sourceId: null,
    createdAt: '2026-12-01T10:00:00Z',
    createdByName: 'Sup',
    submittedByName: 'Sup',
    submittedAt: '2026-12-01T10:05:00Z',
    decidedByName: null,
    decidedAt: null,
    decisionNote: null,
    postedAt: null,
    postedByName: null,
    postingId: null,
    lineCount: 1,
    netQty: -6,
    version: 2,
    lines: [
      {
        id: 'l1',
        lineNo: 1,
        skuId: SKU,
        skuCode: 'SER-100',
        skuName: 'Serum',
        binId: BIN,
        binCode: 'PICK-01-01-A-1',
        toBinId: null,
        toBinCode: null,
        batchId: null,
        batchNo: null,
        expiresOn: null,
        state: 'available',
        qtyDelta: -6,
        unitCostPaise: '100000',
        valuePaise: '600000',
        note: null,
        currentQty: 100,
      },
    ],
    thresholds: { managerPaise: '500000', ownerPaise: '5000000' },
    canApprove: true,
    approvalBlockedBy: null,
  };

  it('opens the approval inbox for approvers', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/adjustments',
      { 'GET /wms/adjustments': () => page([adjustment]) },
      { permissions: MANAGER_OPS },
    );
    expect(await screen.findByText('ADJ-BLR-1-1001')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Waiting for me' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(lastCall(calls, 'GET', '/wms/adjustments')?.params).toMatchObject({ inbox: 'true' });
    expect(screen.getByText('Needs Manager')).toBeInTheDocument();
  });

  it('approves from the detail page with a note', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/adjustments/a1',
      {
        'GET /wms/adjustments/a1': () => adjustment,
        'POST /wms/adjustments/a1/approve': () => ({ id: 'a1', status: 'approved' }),
      },
      { permissions: MANAGER_OPS },
    );
    expect(await screen.findByText('Waiting for Manager approval.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'seen on camera' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/adjustments/a1/approve')?.data).toEqual({
        note: 'seen on camera',
      }),
    );
  });

  it('explains why the submitter cannot approve their own adjustment', async () => {
    renderWarehouse(
      '/warehouse/inventory/adjustments/a1',
      {
        'GET /wms/adjustments/a1': () => ({
          ...adjustment,
          canApprove: false,
          approvalBlockedBy: 'SELF',
        }),
      },
      { permissions: MANAGER_OPS },
    );
    expect(await screen.findByText(/someone else must approve it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('builds a count adjustment from a position and saves the draft', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/inventory/adjustments/new?sku_id=${SKU}`,
      {
        'GET /wms/reason-codes': () => reasons,
        'GET /wms/skus': () => page([{ id: SKU, code: 'SER-100', name: 'Serum' }]),
        'GET /wms/bins': () => page([]),
        'GET /wms/inventory/positions': () => page([{ ...position, held: false }]),
        'POST /wms/adjustments': () => ({ id: 'a9', adjustmentNo: 'ADJ-BLR-1-1009' }),
        'GET /wms/adjustments/a9': () => ({ ...adjustment, id: 'a9', status: 'draft' }),
      },
      { permissions: SUPERVISOR },
    );
    await screen.findByRole('option', { name: /Count correction/ });
    fireEvent.change(screen.getByRole('combobox', { name: 'Reason' }), {
      target: { value: 'count_correction' },
    });
    await screen.findByRole('option', { name: /PICK-01-01-A-1 · B-001/ });
    fireEvent.change(screen.getByRole('combobox', { name: 'Position' }), {
      target: { value: 'pos-1' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity change (±)' }), {
      target: { value: '-3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/adjustments')?.data).toEqual({
        locationId: LOC,
        kind: 'count',
        reasonCode: 'count_correction',
        lines: [{ skuId: SKU, binId: BIN, batchId: 'b1', state: 'available', qtyDelta: -3 }],
      }),
    );
  });
});

describe('Moves and replenishment (P4-FE-05)', () => {
  const task = {
    id: 't1',
    taskNo: 'RPL-BLR-1-1001',
    kind: 'replenishment',
    source: 'min_max',
    status: 'open',
    locationId: LOC,
    locationCode: 'BLR-1',
    skuId: SKU,
    skuCode: 'SER-100',
    skuName: 'Serum',
    batchId: null,
    batchNo: null,
    expiresOn: null,
    fromBinId: 'bulk',
    fromBinCode: 'BULK-01',
    toBinId: BIN,
    toBinCode: 'PICK-01-01-A-1',
    toBinStatus: 'active',
    state: 'available',
    qty: 46,
    movedQty: null,
    ruleId: 'r1',
    note: null,
    cancelledReason: null,
    createdAt: '2026-12-01T10:00:00Z',
    createdByName: null,
    executedAt: null,
    executedByName: null,
    fromBinQty: 100,
    version: 1,
  };

  it('floor staff execute a task with a short quantity', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/moves',
      {
        'GET /wms/moves': () => page([{ ...task, kind: 'move', source: 'manual', taskNo: 'MV-1' }]),
        'GET /wms/bins': () => page([]),
        'POST /wms/moves/t1/execute': () => ({ id: 't1', status: 'done', movedQty: 40 }),
      },
      { permissions: FLOOR },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Execute' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/over capacity/)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('spinbutton'), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm move' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/moves/t1/execute')?.data).toEqual({ qty: 40 }),
    );
  });

  it('generates replenishment tasks and reports shortfalls', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inventory/replenishment',
      {
        'GET /wms/moves': () => page([task]),
        'POST /wms/replenishment/generate': () => ({
          rulesChecked: 3,
          belowMin: 2,
          tasksCreated: 1,
          short: [{ skuCode: 'LIP-200', binCode: 'PICK-02', shortQty: 12 }],
        }),
      },
      { permissions: SUPERVISOR },
    );
    expect(await screen.findByText('RPL-BLR-1-1001')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/moves')?.params).toMatchObject({
      kind: 'replenishment',
      state_group: 'open',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate tasks now' }));
    expect(await screen.findByText(/LIP-200 → PICK-02 \(short 12\)/)).toBeInTheDocument();
    expect(lastCall(calls, 'POST', '/wms/replenishment/generate')?.data).toEqual({
      locationId: LOC,
    });
  });
});
