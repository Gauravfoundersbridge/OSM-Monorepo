import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { LOC, lastCall, renderWarehouse } from './harness';

const RECEIVER = ['wms.read', 'wms.returns.receive', 'wms.returns.grade'];
const RCPT = 'e0000000-0000-4000-8000-000000000001';
const EXP = 'e0000000-0000-4000-8000-000000000002';

const page = (data: unknown[]) => ({ data, meta: { page: 1, page_size: 50, total: data.length } });

const line = {
  orderLineId: 'ol1',
  skuId: 's1',
  skuCode: 'TEA-250',
  skuName: 'Green tea 250 g',
  qty: 2,
  batchId: null,
  batchNo: null,
};

const expected = (over: Record<string, unknown> = {}) => ({
  id: EXP,
  locationId: LOC,
  locationCode: 'BLR-1',
  kind: 'rto',
  omsReturnId: null,
  omsShipmentId: 'sh1',
  orderId: 'OMS-1',
  orderNo: 'SO-1001',
  awb: 'AWB111',
  courierAccountId: 'delhivery',
  expectedOn: '2026-12-20',
  reasonCode: null,
  status: 'expected',
  receiptId: null,
  receiptNo: null,
  lines: [line],
  unitCount: 2,
  ageDays: 1,
  createdAt: '2026-12-18T10:00:00Z',
  ...over,
});

const item = (over: Record<string, unknown> = {}) => ({
  id: 'it1',
  orderLineId: 'ol1',
  skuId: 's1',
  skuCode: 'TEA-250',
  skuName: 'Green tea 250 g',
  batchId: null,
  batchNo: null,
  qty: 1,
  missing: false,
  unexpected: false,
  grade: null,
  disposition: null,
  reasonCode: null,
  photoFileIds: [],
  toBinId: null,
  toBinCode: null,
  suggestedBinId: 'binA',
  suggestedBinCode: 'PICK-01',
  note: null,
  gradedBy: null,
  gradedByName: null,
  gradedAt: null,
  ...over,
});

const receipt = (over: Record<string, unknown> = {}) => ({
  id: RCPT,
  receiptNo: 'RR-BLR-1-1001',
  locationId: LOC,
  locationCode: 'BLR-1',
  sourceKind: 'rto',
  expectedReturnId: EXP,
  omsReturnId: null,
  omsShipmentId: 'sh1',
  orderId: 'OMS-1',
  awb: 'AWB111',
  status: 'received',
  exception: false,
  exceptionReason: null,
  itemCount: 1,
  unitCount: 1,
  gradedCount: 0,
  receivedBy: 'u1',
  receivedByName: 'Ops Head',
  receivedAt: '2026-12-19T09:00:00Z',
  gradedAt: null,
  notes: null,
  createdAt: '2026-12-19T08:00:00Z',
  version: 1,
  expectedLines: [line],
  items: [item()],
  suggestions: {
    returns: { binId: 'binR', binCode: 'RET-01' },
    refurbish: { binId: 'binF', binCode: 'REF-01' },
    damaged: { binId: 'binD', binCode: 'DMG-01' },
    quarantine: { binId: 'binQ', binCode: 'QUA-01' },
  },
  ...over,
});

const common = {
  'GET /wms/reason-codes': () => [],
  'GET /wms/bins': () => page([]),
  'GET /wms/catalogue/skus': () => page([]),
};

describe('Returns navigation (P9-FE-01)', () => {
  it('replaces the placeholder with the returns screens', async () => {
    renderWarehouse('/warehouse/returns', {
      'GET /wms/returns/expected': () => page([expected()]),
    });
    const sub = await screen.findByRole('navigation', { name: 'Returns' });
    for (const [label, href] of [
      ['Expected returns', '/warehouse/returns/expected'],
      ['Grading queue', '/warehouse/returns/grading'],
      ['Dispositions', '/warehouse/returns/dispositions'],
    ])
      expect(within(sub).getByRole('link', { name: label })).toHaveAttribute('href', href);
    expect(screen.queryByText('Planned: P9')).not.toBeInTheDocument();
  });
});

describe('Expected returns (P9-FE-01)', () => {
  it('lists expected returns and starts a receipt against one', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/returns/expected',
      {
        ...common,
        'GET /wms/returns/expected': () => page([expected()]),
        'POST /wms/returns/receipts': () => receipt({ status: 'open', items: [] }),
        [`GET /wms/returns/receipts/${RCPT}`]: () => receipt({ status: 'open', items: [] }),
      },
      { permissions: RECEIVER },
    );
    expect(await screen.findByText('AWB111')).toBeInTheDocument();
    expect(screen.getByText('TEA-250 × 2')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/returns/expected')!.params).toMatchObject({
      location_id: LOC,
      status: 'expected',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/returns/receipts')?.data).toMatchObject({
        locationId: LOC,
        expectedReturnId: EXP,
      }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Return receipt RR-BLR-1-1001' }),
    ).toBeInTheDocument();
  });

  it('adds test returns in development for a setup manager', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/returns/expected',
      {
        'GET /wms/returns/expected': () => page([expected()]),
        'POST /wms/integrations/oms/stub-returns': () => ({ created: [{}, {}, {}, {}, {}] }),
      },
      { permissions: [...RECEIVER, 'wms.setup.manage'] },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add test returns' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/integrations/oms/stub-returns')?.data).toEqual({
        locationId: LOC,
        returns: 3,
        rtos: 2,
      }),
    );
    expect(await screen.findByText('5 test returns added')).toBeInTheDocument();
  });

  it('hides Receive without the receive permission', async () => {
    renderWarehouse(
      '/warehouse/returns/expected',
      { 'GET /wms/returns/expected': () => page([expected()]) },
      { permissions: ['wms.read'] },
    );
    expect(await screen.findByText('AWB111')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Receive' })).not.toBeInTheDocument();
  });
});

describe('Receive return (P9-FE-01)', () => {
  it('offers an unexpected receipt when nothing matches the scan', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/returns/receive',
      {
        ...common,
        'GET /wms/returns/receipts': () => page([]),
        'GET /wms/returns/lookup': () => ({ expected: null, receipt: null }),
        'POST /wms/returns/receipts': () =>
          receipt({ status: 'open', sourceKind: 'unexpected', exception: true, items: [] }),
        [`GET /wms/returns/receipts/${RCPT}`]: () =>
          receipt({
            status: 'open',
            sourceKind: 'unexpected',
            exception: true,
            exceptionReason: 'No expected return.',
            expectedLines: [],
            items: [],
          }),
      },
      { permissions: RECEIVER },
    );
    fireEvent.change(await screen.findByLabelText('AWB, order or return id'), {
      target: { value: 'AWB999' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    await screen.findByText(/No expected return matches/);
    expect(lastCall(calls, 'GET', '/wms/returns/lookup')!.params).toEqual({
      location_id: LOC,
      code: 'AWB999',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Receive as exception' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/returns/receipts')?.data).toMatchObject({
        locationId: LOC,
        code: 'AWB999',
        sourceKind: 'unexpected',
      }),
    );
    expect(await screen.findByText('Exception: unexpected return.')).toBeInTheDocument();
  });
});

describe('Return receipt (P9-FE-01)', () => {
  it('adds a scanned item, marks the rest missing and receives', async () => {
    const open = receipt({ status: 'open', items: [] });
    const { calls } = renderWarehouse(
      `/warehouse/returns/receipts/${RCPT}`,
      {
        ...common,
        [`GET /wms/returns/receipts/${RCPT}`]: () => open,
        [`POST /wms/returns/receipts/${RCPT}/items`]: () => open,
        [`POST /wms/returns/receipts/${RCPT}/receive`]: () => receipt(),
      },
      { permissions: RECEIVER },
    );
    fireEvent.change(await screen.findByLabelText('Barcode'), {
      target: { value: '8901000000011' },
    });
    fireEvent.change(screen.getByLabelText('Batch (optional)'), { target: { value: 'B1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/returns/receipts/${RCPT}/items`)?.data).toEqual({
        barcode: '8901000000011',
        qty: 1,
        batchNo: 'B1',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark 2 missing' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/returns/receipts/${RCPT}/items`)?.data).toEqual({
        skuId: 's1',
        qty: 2,
        orderLineId: 'ol1',
        missing: true,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/returns/receipts/${RCPT}/receive`)?.data).toMatchObject({
        clientEventId: expect.stringMatching(/^return-receive-/),
      }),
    );
  });

  it('needs a photo for grades B–E, then saves the grade with the suggested bin', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/returns/receipts/${RCPT}`,
      {
        ...common,
        [`GET /wms/returns/receipts/${RCPT}`]: () => receipt(),
        'POST /wms/files': () => ({
          id: 'f1',
          kind: 'photo',
          contentType: 'image/png',
          sizeBytes: 4,
          sha256: 'x',
        }),
        [`POST /wms/returns/receipts/${RCPT}/grade`]: () => receipt(),
      },
      { permissions: RECEIVER },
    );
    fireEvent.change(await screen.findByLabelText('Grade for TEA-250'), {
      target: { value: 'C' },
    });
    expect(screen.getByText('Attach a photo: grade C needs one.')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save grades' });
    expect(save).toBeDisabled();
    expect(screen.getByText('DMG-01 (suggested)')).toBeInTheDocument();
    const file = new File(['png!'], 'dent.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photos for TEA-250'), { target: { files: [file] } });
    expect(await screen.findByRole('button', { name: 'Photo 1' })).toBeInTheDocument();
    expect(save).toBeEnabled();
    const upload = lastCall(calls, 'POST', '/wms/files')!.data as FormData;
    expect(upload.get('ownerKind')).toBe('return_receipt');
    expect(upload.get('ownerId')).toBe(RCPT);
    fireEvent.click(save);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/returns/receipts/${RCPT}/grade`)?.data).toEqual({
        items: [{ itemId: 'it1', grade: 'C', photoFileIds: ['f1'], toBinId: 'binD' }],
      }),
    );
  });

  it('grades A without a photo and posts once every item is graded', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/returns/receipts/${RCPT}`,
      {
        ...common,
        [`GET /wms/returns/receipts/${RCPT}`]: () =>
          receipt({ items: [item({ grade: 'A', disposition: 'restock', toBinId: 'binA' })] }),
        [`POST /wms/returns/receipts/${RCPT}/post`]: () => receipt({ status: 'graded' }),
      },
      { permissions: RECEIVER },
    );
    const post = await screen.findByRole('button', { name: 'Post dispositions' });
    expect(post).toBeEnabled();
    fireEvent.click(post);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/returns/receipts/${RCPT}/post`)).toBeDefined(),
    );
  });

  it('keeps Post disabled while an item is ungraded', async () => {
    renderWarehouse(
      `/warehouse/returns/receipts/${RCPT}`,
      { ...common, [`GET /wms/returns/receipts/${RCPT}`]: () => receipt() },
      { permissions: RECEIVER },
    );
    expect(await screen.findByRole('button', { name: 'Post dispositions' })).toBeDisabled();
    expect(screen.getByText('1 item still to grade.')).toBeInTheDocument();
  });
});

describe('Dispositions (P9-FE-01)', () => {
  it('filters graded items by disposition', async () => {
    const { calls } = renderWarehouse('/warehouse/returns/dispositions?view=claim', {
      'GET /wms/returns/items': () =>
        page([
          {
            ...item({ grade: 'D', disposition: 'claim', missing: true }),
            receiptId: RCPT,
            receiptNo: 'RR-BLR-1-1001',
            receiptStatus: 'graded',
            sourceKind: 'rto',
            awb: 'AWB111',
            orderId: 'OMS-1',
            locationCode: 'BLR-1',
            receivedAt: '2026-12-19T09:00:00Z',
          },
        ]),
    });
    expect(await screen.findByRole('link', { name: 'RR-BLR-1-1001' })).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/returns/items')!.params).toMatchObject({
      status: 'graded',
      disposition: 'claim',
    });
    expect(screen.getByText(/raise a claim/)).toBeInTheDocument();
  });
});
