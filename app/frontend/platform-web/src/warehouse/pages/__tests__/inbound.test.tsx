import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { BIN, LOC, SKU, ZONE, lastCall, renderWarehouse, zoneRow } from './harness';

const RECEIVER = ['wms.read', 'wms.inbound.receive', 'wms.putaway.execute'];
const SUPERVISOR = [...RECEIVER, 'wms.inbound.post_grn', 'wms.stock.adjust'];
const MANAGER = [...SUPERVISOR, 'wms.stock.approve_adjustment', 'wms.setup.manage'];
const QC = ['wms.read', 'wms.inbound.qc'];
const page = (data: unknown[]) => ({ data, meta: { page: 1, page_size: 50, total: data.length } });

const EXP = 'e0000000-0000-4000-8000-000000000001';
const GRN = 'g0000000-0000-4000-8000-000000000001';
const BIN2 = '77777777-7777-4777-8777-777777777777';

const reason = (kind: string, code: string, requiresPhoto = false) => ({
  id: code,
  kind,
  code,
  label: code.replace('_', ' '),
  requiresPhoto,
  requiresApproval: false,
  isActive: true,
  version: 1,
});
const reasons = [
  reason('close_short', 'supplier_short'),
  reason('override', 'bin_full'),
  reason('damage', 'qc_failed', true),
];

const expectationRow = {
  id: EXP,
  expectationNo: 'IE-BLR-1-1001',
  kind: 'po',
  referenceNo: 'PO-24-1001',
  sourceKind: 'books',
  vendorName: 'Glowleaf Labs',
  expectedOn: '2026-12-13',
  appointmentAt: null,
  dock: null,
  status: 'partially_received',
  locationId: LOC,
  locationCode: 'BLR-1',
  closeReason: null,
  lines: 2,
  expectedQty: 100,
  receivedQty: 90,
  grnCount: 1,
  createdAt: '2026-12-12T10:00:00Z',
  version: 1,
};

const expectationDetail = {
  ...expectationRow,
  sourceId: 'evt-1',
  notes: null,
  closeNote: null,
  closedAt: null,
  closedByName: null,
  createdByName: 'Ops Head',
  lines: [
    {
      id: 'el1',
      lineNo: 1,
      skuId: SKU,
      skuCode: 'SER-100',
      skuName: 'Vitamin C Serum',
      isBatchTracked: true,
      isExpiryTracked: true,
      expectedQty: 100,
      receivedQty: 90,
      openQty: 10,
      unitCostPaise: '15000',
      batchRequired: true,
      note: null,
    },
  ],
  grns: [
    {
      id: GRN,
      grnNo: 'GRN-BLR-1-1001',
      status: 'posted',
      isBlind: false,
      startedAt: '2026-12-12T11:00:00Z',
      postedAt: '2026-12-12T12:00:00Z',
      receivedQty: 90,
    },
  ],
};

const line = {
  id: 'gl1',
  lineNo: 1,
  skuId: SKU,
  skuCode: 'SER-100',
  skuName: 'Vitamin C Serum',
  itemClass: 'cosmetic',
  isBatchTracked: true,
  isExpiryTracked: true,
  skuWeightG: 120,
  weightNeedsReview: false,
  expectationLineId: 'el1',
  expectedQty: 100,
  receivedQty: 130,
  acceptedQty: 0,
  rejectedQty: 0,
  batchNo: null,
  batchId: null,
  manufacturedOn: null,
  expiresOn: null,
  unitWeightG: null,
  unitCostPaise: '15000',
  damagePhotoIds: [],
  qcRequired: true,
  qcStatus: 'pending',
  putawayStatus: 'not_started',
  notes: null,
  excessQty: 25,
  problems: ['needs a batch number'],
};

const grnDetail = {
  id: GRN,
  grnNo: 'GRN-BLR-1-1002',
  kind: 'po',
  status: 'counting',
  isBlind: false,
  blindReason: null,
  locationId: LOC,
  locationCode: 'BLR-1',
  expectationId: EXP,
  expectationNo: 'IE-BLR-1-1001',
  referenceNo: 'PO-24-1001',
  expectationStatus: 'partially_received',
  vendorName: 'Glowleaf Labs',
  docketNo: null,
  vehicleNo: 'KA01AB1234',
  receivingBinId: BIN,
  receivingBinCode: 'RCV-01',
  qcRequired: true,
  excessStatus: 'pending',
  excessNote: null,
  excessDecidedAt: null,
  excessDecidedByName: null,
  startedAt: '2026-12-13T09:00:00Z',
  completedAt: null,
  receivedBy: 'u2',
  receivedByName: 'Supervisor',
  postedAt: null,
  postedByName: null,
  putawayCompletedAt: null,
  cancelledReason: null,
  notes: null,
  tolerancePct: 5,
  needsExcessApproval: true,
  version: 3,
  lines: [line],
  putawayTasks: [],
  qcChecks: [],
};

const qcRow = {
  grnLineId: 'gl1',
  grnId: GRN,
  grnNo: 'GRN-BLR-1-1002',
  locationId: LOC,
  locationCode: 'BLR-1',
  vendorName: 'Glowleaf Labs',
  receivedAt: '2026-12-13T10:00:00Z',
  skuId: SKU,
  skuCode: 'SER-100',
  skuName: 'Vitamin C Serum',
  itemClass: 'cosmetic',
  batchNo: 'B-1',
  batchId: 'b1',
  expiresOn: '2030-01-01',
  receivedQty: 10,
  qcStatus: 'pending',
  damagePhotoIds: [],
  checklist: {
    id: 'c1',
    name: 'Cosmetics QC',
    steps: [{ step: 'Seal intact', type: 'pass_fail', photoRequired: true }],
  },
  checkId: null,
  outcome: null,
  acceptedQty: null,
  rejectedQty: null,
  reasonCode: null,
  rejectedTo: null,
  checkedAt: null,
  checkedByName: null,
  note: null,
};

const task = {
  id: 't1',
  taskNo: 'PA-BLR-1-1001',
  labelNo: 'LBL-1001',
  status: 'open',
  locationId: LOC,
  locationCode: 'BLR-1',
  grnId: GRN,
  grnNo: 'GRN-BLR-1-1002',
  grnLineId: 'gl1',
  skuId: SKU,
  skuCode: 'SER-100',
  skuName: 'Vitamin C Serum',
  batchId: null,
  batchNo: null,
  expiresOn: null,
  qty: 30,
  qtyDone: 0,
  remaining: 30,
  fromBinId: BIN,
  fromBinCode: 'RCV-01',
  suggestedBinId: BIN,
  suggestedBinCode: 'PICK-01-01-A-1',
  suggestions: [
    {
      binId: BIN,
      binCode: 'PICK-01-01-A-1',
      ruleId: null,
      ruleName: 'Same SKU',
      freeUnits: 20,
      fits: false,
    },
    {
      binId: BIN2,
      binCode: 'PICK-01-01-A-2',
      ruleId: null,
      ruleName: 'Same SKU',
      freeUnits: 50,
      fits: true,
    },
  ],
  ruleId: null,
  assignedTo: null,
  assignedToName: null,
  startedAt: null,
  completedAt: null,
  createdAt: '2026-12-11T09:00:00Z',
  ageing: true,
  version: 1,
};

describe('Expected receipts (P5-FE-01)', () => {
  it('lists open receipts for the location and starts a GRN from the record', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inbound/expected',
      { 'GET /wms/inbound/expectations': () => page([expectationRow]) },
      { permissions: SUPERVISOR },
    );
    const row = (await screen.findByText('IE-BLR-1-1001')).closest('tr')!;
    expect(within(row).getByText('Books')).toBeInTheDocument();
    expect(within(row).getByText('10 short')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/inbound/expectations')?.params).toMatchObject({
      location_id: LOC,
      state_group: 'open',
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Overdue' }));
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/inbound/expectations')?.params).toMatchObject({
        due: 'overdue',
      }),
    );
  });

  it('receives against the PO and closes it short with a reason', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/inbound/expected/${EXP}`,
      {
        [`GET /wms/inbound/expectations/${EXP}`]: () => expectationDetail,
        'GET /wms/reason-codes': () => reasons,
        'POST /wms/grns': () => ({ id: GRN, grnNo: 'GRN-BLR-1-1002', isBlind: false }),
        [`GET /wms/grns/${GRN}`]: () => grnDetail,
        [`POST /wms/inbound/expectations/${EXP}/close`]: () => ({ id: EXP, shortLines: 1 }),
      },
      { permissions: SUPERVISOR },
    );
    expect(await screen.findByText('Purchase order PO-24-1001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close short' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: /supplier short/ });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Reason' }), {
      target: { value: 'supplier_short' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close short' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/inbound/expectations/${EXP}/close`)?.data).toEqual({
        reasonCode: 'supplier_short',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/grns')?.data).toEqual({
        locationId: LOC,
        expectationId: EXP,
      }),
    );
    expect(await screen.findByText('GRN GRN-BLR-1-1002')).toBeInTheDocument();
  });

  it('checks a CSV before importing it', async () => {
    const report = { rows: 1, expectations: 1, lines: 1, problems: [], created: [] };
    const { calls } = renderWarehouse(
      '/warehouse/inbound/expected',
      {
        'GET /wms/inbound/expectations': () => page([]),
        'POST /wms/inbound/expectations/import': (c) =>
          (c.data as { dryRun?: boolean }).dryRun
            ? report
            : { ...report, created: [{ id: EXP, expectationNo: 'IE-1' }] },
      },
      { permissions: SUPERVISOR },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Import CSV' }));
    const dialog = await screen.findByRole('dialog');
    const importButton = within(dialog).getByRole('button', { name: 'Import' });
    expect(importButton).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use the template' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check file' }));
    expect(await within(dialog).findByText(/Ready to import/)).toBeInTheDocument();
    fireEvent.click(importButton);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/inbound/expectations/import')?.data).toMatchObject({
        locationId: LOC,
        dryRun: false,
      }),
    );
  });
});

describe('GRN record (P5-FE-01)', () => {
  it('scans a barcode, shows problems and lets a Manager approve excess', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/inbound/grns/${GRN}`,
      {
        [`GET /wms/grns/${GRN}`]: () => grnDetail,
        [`POST /wms/grns/${GRN}/lines`]: () => ({ id: 'gl1', skuCode: 'SER-100', unitsAdded: 24 }),
        [`POST /wms/grns/${GRN}/excess/approve`]: () => ({ id: GRN }),
      },
      { permissions: MANAGER },
    );
    expect(
      await screen.findByText(/More than 5% over the PO on SER-100 \(\+25\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('SER-100: needs a batch number')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete count & send to QC' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Barcode'), { target: { value: '8910000000051' } });
    fireEvent.change(screen.getByLabelText('Times scanned'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/grns/${GRN}/lines`)?.data).toEqual({
        barcode: '8910000000051',
        qty: 2,
      }),
    );
    expect(await screen.findByText('Last scan SER-100: +24 units')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve excess' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), {
      target: { value: 'Full case' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/grns/${GRN}/excess/approve`)?.data).toEqual({
        note: 'Full case',
      }),
    );
  });

  it('receivers cannot approve excess or post', async () => {
    renderWarehouse(
      `/warehouse/inbound/grns/${GRN}`,
      { [`GET /wms/grns/${GRN}`]: () => grnDetail },
      { permissions: RECEIVER },
    );
    expect(await screen.findByText(/A Manager must approve/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve excess' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /post/i })).not.toBeInTheDocument();
  });

  it('edits a line with batch and expiry', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/inbound/grns/${GRN}`,
      {
        [`GET /wms/grns/${GRN}`]: () => grnDetail,
        [`PATCH /wms/grns/${GRN}/lines/gl1`]: () => ({ id: 'gl1' }),
      },
      { permissions: SUPERVISOR },
    );
    const row = (await screen.findAllByText('SER-100'))[0].closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Received units'), { target: { value: '105' } });
    fireEvent.change(within(dialog).getByLabelText('Batch'), { target: { value: 'B-26' } });
    fireEvent.change(within(dialog).getByLabelText('Expiry'), { target: { value: '2027-06-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save line' }));
    await waitFor(() =>
      expect(lastCall(calls, 'PATCH', `/wms/grns/${GRN}/lines/gl1`)?.data).toEqual({
        receivedQty: 105,
        batchNo: 'B-26',
        expiresOn: '2027-06-01',
      }),
    );
  });
});

describe('QC queue (P5-FE-01)', () => {
  it('needs a reason and a photo to reject, uploads the photo and saves the result', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inbound/qc',
      {
        'GET /wms/qc': () => page([qcRow]),
        'GET /wms/reason-codes': () => reasons,
        'POST /wms/files': () => ({
          id: 'f1',
          kind: 'photo',
          contentType: 'image/png',
          sizeBytes: 4,
          sha256: 'x',
        }),
        'POST /wms/qc/gl1/result': () => ({
          id: 'q1',
          outcome: 'partial',
          grnStatus: 'qc_done',
          rejectBinCode: 'DMG-01',
        }),
      },
      { permissions: QC },
    );
    const row = (await screen.findByText('Cosmetics QC (1 steps)')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Record result' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText(/Seal intact/));
    fireEvent.change(within(dialog).getByLabelText('Rejected units'), { target: { value: '4' } });
    expect(within(dialog).getByLabelText('Accepted units')).toHaveValue('6');
    const save = within(dialog).getByRole('button', { name: 'Save result' });
    expect(save).toBeDisabled();
    expect(within(dialog).getByText('Choose the damage reason.')).toBeInTheDocument();
    await within(dialog).findByRole('option', { name: /qc failed/ });
    fireEvent.change(within(dialog).getByLabelText('Damage reason'), {
      target: { value: 'qc_failed' },
    });
    expect(within(dialog).getByText('Attach a photo of the damage.')).toBeInTheDocument();
    const file = new File(['png!'], 'seal.png', { type: 'image/png' });
    fireEvent.change(within(dialog).getByLabelText(/Damage photos/), { target: { files: [file] } });
    expect(await within(dialog).findByText('Attached: seal.png')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/qc/gl1/result')?.data).toEqual({
        acceptedQty: 6,
        rejectedQty: 4,
        reasonCode: 'qc_failed',
        rejectedTo: 'damaged',
        results: [{ step: 'Seal intact', passed: false }],
        photoFileIds: ['f1'],
      }),
    );
    expect(lastCall(calls, 'POST', '/wms/files')?.data).toBeInstanceOf(FormData);
  });
});

describe('Put-away (P5-FE-01)', () => {
  it('splits across bins, demands an override reason and sends a client event id', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inbound/putaway?view=open',
      {
        'GET /wms/putaway': () => page([task]),
        'GET /wms/reason-codes': () => reasons,
        'POST /wms/putaway/t1/complete': () => ({
          id: 't1',
          status: 'done',
          remaining: 0,
          grnPosted: true,
        }),
      },
      { permissions: SUPERVISOR },
    );
    const row = (await screen.findByText('PA-BLR-1-1001')).closest('tr')!;
    expect(within(row).getByText('Ageing')).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Put away' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Units 1'), { target: { value: '20' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Split into another bin' }));
    fireEvent.change(within(dialog).getByLabelText('Bin 2'), { target: { value: BIN2 } });
    const confirm = within(dialog).getByRole('button', { name: 'Confirm put-away' });
    expect(
      within(dialog).getByText('A bin other than the suggestion needs a reason.'),
    ).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    await within(dialog).findByRole('option', { name: /bin full/ });
    fireEvent.change(within(dialog).getByLabelText('Reason 2'), { target: { value: 'bin_full' } });
    fireEvent.click(confirm);
    await waitFor(() => {
      const data = lastCall(calls, 'POST', '/wms/putaway/t1/complete')?.data as {
        lines: unknown[];
        clientEventId: string;
      };
      expect(data.lines).toEqual([
        { toBinId: BIN, qty: 20, overrideReason: undefined },
        { toBinId: BIN2, qty: 10, overrideReason: 'bin_full' },
      ]);
      expect(data.clientEventId).toMatch(/^PA-BLR-1-1001-/);
    });
  });

  it('asks for my tasks by default and lets me take an unassigned one', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/inbound/putaway',
      {
        'GET /wms/putaway': () => page([task]),
        'POST /wms/putaway/t1/assign': () => ({ id: 't1', assignedToName: 'Me' }),
      },
      { permissions: RECEIVER },
    );
    await screen.findByText('PA-BLR-1-1001');
    expect(lastCall(calls, 'GET', '/wms/putaway')?.params).toMatchObject({
      assigned: 'me',
      state_group: 'open',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Take' }));
    await waitFor(() => expect(lastCall(calls, 'POST', '/wms/putaway/t1/assign')).toBeDefined());
  });
});

describe('Put-away rules (P5-FE-01 setup)', () => {
  it('creates a zone rule from conditions', async () => {
    const bulk = { ...zoneRow, id: ZONE, code: 'BLK', name: 'Bulk', kind: 'bulk' };
    const { calls } = renderWarehouse(
      '/warehouse/setup/putaway-rules',
      {
        'GET /wms/rules/putaway': () => [],
        'GET /wms/zones': () => [bulk, { ...zoneRow, id: 'rcv', code: 'RCV', kind: 'receiving' }],
        'GET /wms/catalogue/categories': () => [{ category: 'Home & kitchen', count: 4 }],
        'POST /wms/rules/putaway': () => ({ id: 'r1' }),
      },
      { permissions: MANAGER },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'New rule' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('Name'), { target: { value: 'Home to bulk' } });
    await within(drawer).findByRole('option', { name: 'Home & kitchen' });
    fireEvent.change(within(drawer).getByLabelText('Category'), {
      target: { value: 'Home & kitchen' },
    });
    // Only pick and bulk zones can be targets.
    expect(within(drawer).queryByRole('option', { name: /RCV/ })).not.toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Zone'), { target: { value: ZONE } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save rule' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/rules/putaway')?.data).toEqual({
        name: 'Home to bulk',
        priority: 10,
        conditions: { category: 'Home & kitchen' },
        targetKind: 'zone',
        targetZoneId: ZONE,
        targetBinId: undefined,
        isActive: true,
        locationId: LOC,
      }),
    );
  });
});
