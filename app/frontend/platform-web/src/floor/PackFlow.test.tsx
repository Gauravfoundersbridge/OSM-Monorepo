import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorApp } from './FloorApp';
import { FloorApi, FloorApiError } from './lib/api';
import { saveDevice, saveSession } from './lib/credentials';
import { MemoryStore } from './lib/store';
import {
  DEFAULT_POLICY,
  type Bootstrap,
  type FloorTask,
  type OutboxEvent,
  type PackageDetail,
  type PackLine,
  type PackSession,
  type SyncResponse,
} from './lib/types';

vi.mock('./lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/media')>()),
  // jsdom has no canvas: the compressed photo is stood in for.
  compressImage: vi.fn(async () => ({
    dataUrl: 'data:image/jpeg;base64,/9j/AAAA',
    sizeBytes: 182_000,
    contentType: 'image/jpeg',
  })),
  openPdf: vi.fn(),
}));

const NOW = '2026-12-19T10:00:00.000Z';
const ORDER = 'oo-1';
const PERMS = ['wms.read', 'wms.packing.execute'];

const packTask: FloorTask = {
  kind: 'pack',
  id: ORDER,
  ref: 'SO-1001',
  title: '2 line(s) · DELHIVERY',
  detail: 'T-01 · picked',
  qty: 9,
  open: true,
  claimedBy: null,
  updatedAt: NOW,
};

const line = (over: Partial<PackLine>): PackLine => ({
  orderLineId: 'ol-1',
  skuId: 'sku-tea',
  skuCode: 'TEA-250',
  skuName: 'Tea 250 g',
  imageUrl: null,
  unitWeightG: 250,
  isBatchTracked: false,
  isSerialCaptured: false,
  barcodes: [
    { barcode: '8901234567893', kind: 'unit', qtyPer: 1 },
    { barcode: '18901234567890', kind: 'case', qtyPer: 6 },
  ],
  picked: 7,
  packed: 0,
  remaining: 7,
  bundle: null,
  batches: [],
  ...over,
});

const kit = { skuId: 'sku-kit', skuCode: 'KIT-1', skuName: 'Gift kit', perUnit: 1, bundleQty: 1 };

function packSession(over: Partial<PackSession> = {}): PackSession {
  return {
    order: {
      id: ORDER,
      orderId: 'SO-1001',
      orderNo: 'SO-1001',
      status: 'picked',
      locationId: 'loc-1',
      locationCode: 'BLR-1',
      courierAccountId: 'DELHIVERY',
      channelId: null,
      cutoffAt: null,
      flaggedAt: null,
      flagReason: null,
      toteCodes: ['T-01'],
    },
    lines: [
      line({}),
      line({
        orderLineId: 'ol-2',
        skuId: 'sku-cof',
        skuCode: 'COF-100',
        skuName: 'Coffee 100 g',
        unitWeightG: 100,
        barcodes: [{ barcode: '8901234567800', kind: 'unit', qtyPer: 1 }],
        picked: 1,
        remaining: 1,
        bundle: kit,
      }),
      line({
        orderLineId: 'ol-2',
        skuId: 'sku-mug',
        skuCode: 'MUG-1',
        skuName: 'Mug',
        unitWeightG: 300,
        barcodes: [{ barcode: '8901234567817', kind: 'unit', qtyPer: 1 }],
        picked: 1,
        remaining: 1,
        bundle: kit,
      }),
    ],
    bundles: [
      {
        orderLineId: 'ol-2',
        skuId: 'sku-kit',
        skuCode: 'KIT-1',
        skuName: 'Gift kit',
        qty: 1,
        components: [
          { skuId: 'sku-cof', skuCode: 'COF-100', perUnit: 1 },
          { skuId: 'sku-mug', skuCode: 'MUG-1', perUnit: 1 },
        ],
      },
    ],
    packages: [],
    boxes: [
      {
        id: 'box-m',
        code: 'BOX-M',
        name: 'Medium',
        lengthMm: 300,
        widthMm: 200,
        heightMm: 150,
        tareG: 150,
        maxWeightG: null,
      },
    ],
    settings: { weightTolerancePct: 5, minToleranceG: 20, photoRequired: true },
    complete: false,
    ...over,
  };
}

const pkgDetail = (over: Partial<PackageDetail>): PackageDetail => ({
  id: 'pkg-1',
  ref: 'PKG-BLR-1-1001',
  outboundOrderId: ORDER,
  orderId: 'SO-1001',
  orderNo: 'SO-1001',
  locationId: 'loc-1',
  locationCode: 'BLR-1',
  packageNo: 1,
  packageCount: 1,
  status: 'open',
  stationId: 'st-1',
  stationCode: 'PACK-1',
  boxPresetId: 'box-m',
  boxCode: 'BOX-M',
  lengthMm: 300,
  widthMm: 200,
  heightMm: 150,
  weightG: null,
  weightSource: null,
  expectedWeightG: null,
  expectedWeightMinG: null,
  expectedWeightMaxG: null,
  weightStatus: 'pending',
  weightOverrideBy: null,
  weightOverrideByName: null,
  weightOverrideReason: null,
  weightOverrideNote: null,
  photoFileIds: [],
  labelFileId: null,
  invoiceFileId: null,
  awb: null,
  shipmentId: null,
  courierAccountId: 'DELHIVERY',
  labelPrintedAt: null,
  labelStale: false,
  awbVerifiedAt: null,
  manifestId: null,
  manifestNo: null,
  packedBy: null,
  packedByName: null,
  createdAt: NOW,
  closedAt: null,
  dispatchedAt: null,
  unpackRequiredAt: null,
  unpackReason: null,
  unpackedAt: null,
  dispatchExceptionAt: null,
  clientEventId: null,
  units: 0,
  items: [],
  version: 1,
  ...over,
});

function bootstrap(): Bootstrap {
  return {
    serverTime: NOW,
    location: { id: 'loc-1', code: 'BLR-1', name: 'Bengaluru Main', timezone: 'Asia/Kolkata' },
    device: { deviceId: 'dev-1', label: 'HH-01', stationId: null },
    user: { userId: 'u1', displayName: 'Asha', permissions: PERMS },
    policy: DEFAULT_POLICY,
    masters: {
      full: true,
      skus: [
        {
          id: 'sku-rice',
          code: 'RICE-1',
          name: 'Rice 1 kg',
          uom: 'each',
          isBatchTracked: false,
          isExpiryTracked: false,
          isSerialCaptured: false,
          status: 'active',
          updatedAt: NOW,
          barcodes: [{ barcode: '8901234567824', kind: 'unit', qtyPer: 1 }],
        },
      ],
      bins: [],
      reasons: [
        {
          kind: 'override',
          code: 'weight_mismatch_ok',
          label: 'Weight mismatch OK',
          requiresPhoto: false,
        },
      ],
    },
    tasks: [packTask],
    packing: {
      boxes: [],
      scales: [],
      station: { id: 'st-1', code: 'PACK-1', name: 'Pack 1', scaleId: null, printerId: null },
      weightTolerancePct: 5,
      minToleranceG: 20,
      photoRequired: true,
    },
  };
}

function fakeApi(session: PackSession = packSession()) {
  const sent: OutboxEvent[][] = [];
  let starts = 0;
  const mocks = {
    bootstrap: vi.fn().mockResolvedValue(bootstrap()),
    claim: vi.fn().mockResolvedValue({ claimed: true, claimId: 'c1' }),
    release: vi.fn().mockResolvedValue({ released: true }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    logout: vi.fn().mockResolvedValue({ ended: true }),
    packSession: vi.fn().mockResolvedValue(session),
    supervisorPin: vi.fn().mockResolvedValue({
      overrideId: 'ov-1',
      supervisorToken: 'sup-token',
      permission: 'wms.packing.override_weight',
      supervisorName: 'Ravi',
      expiresAt: '2099-01-01T00:00:00Z',
    }),
    overrideWeight: vi.fn().mockResolvedValue({
      ...pkgDetail({ weightStatus: 'overridden', weightOverrideByName: 'Ravi' }),
      skuFlagged: [],
    }),
    uploadFile: vi.fn().mockResolvedValue({
      id: 'file-photo-1',
      kind: 'photo',
      contentType: 'image/jpeg',
      sizeBytes: 182_000,
      sha256: 'x',
    }),
    printLabel: vi.fn(async (id: string) => ({
      package: pkgDetail({
        id,
        ref: `PKG-${id}`,
        awb: `AWB-${id}`,
        labelPrintedAt: NOW,
        packageNo: id === 'pkg-2' ? 2 : 1,
      }),
      awb: `AWB-${id}`,
      shipmentId: 'sh-1',
      zpl: '^XA^XZ',
      pdfBase64: 'JVBERi0=',
      labelFileId: 'lf-1',
      invoiceFileId: 'if-1',
      reprint: [],
    })),
    sync: vi.fn(async (events: OutboxEvent[]): Promise<SyncResponse> => {
      sent.push(events);
      return {
        serverTime: NOW,
        results: events.map((e) => ({
          clientEventId: e.clientEventId,
          result: 'applied' as const,
          ...(e.kind === 'pack.start' ? { response: { id: `pkg-${++starts}` } } : {}),
        })),
        tasks: [],
      };
    }),
  };
  const api = Object.assign(Object.create(FloorApi.prototype) as FloorApi, mocks);
  return { api, mocks, sent };
}

function renderFloor(api: FloorApi, path = '/floor/queue/pack') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/floor/*"
          element={<FloorApp api={api} store={new MemoryStore()} timers={false} />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

function scan(prompt: string | RegExp, code: string) {
  const input = screen.getByLabelText(prompt) as HTMLInputElement;
  input.value = code;
  fireEvent.keyDown(input, { key: 'Enter' });
}

function signedIn(permissions = PERMS) {
  saveDevice({
    deviceId: 'dev-1',
    label: 'HH-01',
    locationId: 'loc-1',
    stationId: null,
    tokenExpiresAt: '2027-03-01T00:00:00Z',
    deviceToken: 'device-token',
  });
  saveSession({
    sessionToken: 'session-token',
    sessionId: 's1',
    expiresAt: '2099-01-01T00:00:00Z',
    user: { userId: 'u1', displayName: 'Asha', permissions },
    pinCheck: null,
  });
}

const events = (sent: OutboxEvent[][]) => sent.flat();

beforeEach(() => localStorage.clear());
afterEach(() => vi.clearAllMocks());

describe('floor pack flow (P8-FL-01)', () => {
  it('packs an order: case barcode, wrong item, manual weight, supervisor override, photo, label, AWB, close', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /SO-1001/ }));
    await screen.findByRole('heading', { name: 'Pack SO-1001' });
    expect(mocks.claim).toHaveBeenCalledWith('pack', ORDER);
    // The bundle's components are listed under the bundle.
    expect(screen.getByText('Bundle KIT-1')).toBeInTheDocument();

    // A wrong item is refused before anything is queued.
    await screen.findByLabelText('Scan item');
    scan('Scan item', '8901234567824');
    expect(await screen.findByText('Wrong item: RICE-1 is not in this order')).toBeInTheDocument();

    // A case barcode counts 6.
    scan('Scan item', '18901234567890');
    expect(await screen.findByText('6 × TEA-250 in box 1')).toBeInTheDocument();
    scan('Scan item', '18901234567890');
    expect(
      await screen.findByText('Too many: only 1 more TEA-250 to pack, this scan is 6'),
    ).toBeInTheDocument();
    scan('Scan item', '8901234567893');
    await screen.findByText('1 × TEA-250 in box 1');
    scan('Scan item', '8901234567800');
    await screen.findByText('1 × COF-100 in box 1');
    expect(screen.getByText(/Bundle KIT-1 is not whole in this box/)).toBeInTheDocument();
    scan('Scan item', '8901234567817');
    await screen.findByText('1 × MUG-1 in box 1');

    // Box, then a typed weight: flagged MANUAL and out of tolerance (expected 2185–2415 g).
    fireEvent.click(screen.getByRole('button', { name: 'Items done: box, weight, photo' }));
    expect(screen.getByRole('button', { name: 'Print label' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /BOX-M/ }));
    await screen.findByText('Expected 2300 g (allowed 2185–2415 g)');
    fireEvent.change(screen.getByLabelText('Weight in grams'), { target: { value: '2600' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use typed weight' }));
    expect(await screen.findByText('MANUAL')).toBeInTheDocument();
    expect(screen.getByText(/Weight out of tolerance/)).toBeInTheDocument();
    expect(screen.getByLabelText('Take photo')).toBeDisabled();

    // The supervisor approves on this handheld (Asha lacks the override permission).
    fireEvent.change(screen.getByLabelText('Override reason'), {
      target: { value: 'weight_mismatch_ok' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Supervisor override' }));
    await screen.findByRole('dialog', { name: 'Supervisor override' });
    fireEvent.change(screen.getByLabelText('Supervisor employee code'), {
      target: { value: 'ravi' },
    });
    for (const d of ['1', '2', '3', '4']) fireEvent.click(screen.getByRole('button', { name: d }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Weight approved by Ravi')).toBeInTheDocument();
    expect(mocks.supervisorPin).toHaveBeenCalledWith('ravi', '1234', 'wms.packing.override_weight');
    expect(mocks.overrideWeight).toHaveBeenCalledWith(
      'pkg-1',
      { reasonCode: 'weight_mismatch_ok' },
      'sup-token',
    );

    // Photo: stored on the device, uploaded, then the label can be printed.
    const photo = new File(['x'], 'box.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Take photo'), { target: { files: [photo] } });
    expect(await screen.findByText('Photo saved and uploaded')).toBeInTheDocument();
    expect(mocks.uploadFile).toHaveBeenCalledWith(expect.any(Blob), {
      kind: 'photo',
      ownerKind: 'package',
      ownerId: 'pkg-1',
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Print label' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Print label' }));
    expect(await screen.findByText('AWB-pkg-1')).toBeInTheDocument();
    expect(mocks.printLabel).toHaveBeenCalledWith('pkg-1');

    // The printed AWB must match; then close.
    expect(screen.getByRole('button', { name: 'Close box' })).toBeDisabled();
    scan('Scan the printed AWB', 'AWB-OTHER');
    expect(
      await screen.findByText("AWB mismatch: this box's label is AWB-pkg-1"),
    ).toBeInTheDocument();
    scan('Scan the printed AWB', 'awb-pkg-1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close box' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Close box' }));
    expect(await screen.findByText('All units packed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add box' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(events(sent).map((e) => e.kind)).toContain('pack.close'));

    const all = events(sent);
    expect(all.map((e) => e.kind)).toEqual([
      'pack.start',
      'pack.item',
      'pack.item',
      'pack.item',
      'pack.item',
      'pack.box',
      'pack.weight',
      'pack.photo',
      'pack.close',
    ]);
    expect(all.every((e) => e.taskKind === 'pack' && e.taskId === ORDER)).toBe(true);
    const start = all[0].clientEventId;
    expect(all[0].payload).toEqual({ stationId: 'st-1' });
    expect(all[1].payload).toEqual({
      packageClientEventId: start,
      barcode: '18901234567890',
      skuId: 'sku-tea',
    });
    expect(all[5].payload).toEqual({ packageClientEventId: start, boxPresetId: 'box-m' });
    expect(all[6].payload).toEqual({
      packageClientEventId: start,
      weightG: 2600,
      source: 'manual',
    });
    expect(all[7].payload).toEqual({ packageId: 'pkg-1', fileId: 'file-photo-1' });
    expect(all[8].payload).toEqual({ packageId: 'pkg-1', awb: 'AWB-pkg-1' });
    expect(mocks.release).toHaveBeenCalledWith('pack', ORDER, 'done');
  });

  it('opens an order by tote scan, packs part of it, adds a box and asks to reprint the first label', async () => {
    signedIn();
    const session = packSession({
      lines: [line({ unitWeightG: null })],
      bundles: [],
      settings: { weightTolerancePct: 5, minToleranceG: 20, photoRequired: false },
    });
    const { api, mocks, sent } = fakeApi(session);
    renderFloor(api);
    await screen.findByLabelText('Scan tote or order');
    scan('Scan tote or order', 'T-01');
    await screen.findByRole('heading', { name: 'Pack SO-1001' });
    expect(mocks.packSession).toHaveBeenCalledWith('T-01');

    await screen.findByLabelText('Scan item');
    scan('Scan item', '18901234567890');
    await screen.findByText('6 × TEA-250 in box 1');
    fireEvent.click(screen.getByRole('button', { name: 'Items done: box, weight, photo' }));
    fireEvent.click(screen.getByRole('button', { name: /BOX-M/ }));
    await screen.findByText(/no weight on file/);
    fireEvent.change(screen.getByLabelText('Weight in grams'), { target: { value: '1650' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use typed weight' }));
    await screen.findByText('MANUAL');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Print label' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Print label' }));
    await screen.findByText('AWB-pkg-1');
    scan('Scan the printed AWB', 'AWB-pkg-1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close box' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Close box' }));

    // One unit is left: add a box; box 1's "1 of 1" label is now stale.
    fireEvent.click(await screen.findByRole('button', { name: 'Add box' }));
    expect(await screen.findByRole('button', { name: /Reprint box 1/ })).toBeInTheDocument();
    scan('Scan item', '8901234567893');
    await screen.findByText('1 × TEA-250 in box 2');
    fireEvent.click(screen.getByRole('button', { name: /Reprint box 1/ }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Reprint box 1/ })).not.toBeInTheDocument(),
    );
    expect(mocks.printLabel).toHaveBeenLastCalledWith('pkg-1');

    await waitFor(() => expect(events(sent).filter((e) => e.kind === 'pack.item')).toHaveLength(2));
    const all = events(sent);
    expect(all.map((e) => e.kind)).toEqual([
      'pack.start',
      'pack.item',
      'pack.box',
      'pack.weight',
      'pack.close',
      'pack.start',
      'pack.item',
    ]);
    // Box 1 was named by its server id once printed; box 2 by its pack.start until then.
    expect(all[4].payload).toEqual({ packageId: 'pkg-1', awb: 'AWB-pkg-1' });
    expect(all[6].payload).toEqual({
      packageClientEventId: all[5].clientEventId,
      barcode: '8901234567893',
      skuId: 'sku-tea',
    });
  });

  it('refuses to print offline with a clear message', async () => {
    signedIn();
    const session = packSession({
      lines: [line({ unitWeightG: null, picked: 1, remaining: 1 })],
      bundles: [],
      settings: { weightTolerancePct: 5, minToleranceG: 20, photoRequired: false },
    });
    const { api, mocks } = fakeApi(session);
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /SO-1001/ }));
    await screen.findByLabelText('Scan item');
    // The connection drops: scans still queue, the label can't be printed.
    mocks.sync.mockRejectedValue(new FloorApiError('unreachable', 0, null, true));
    scan('Scan item', '8901234567893');
    await screen.findByText('1 × TEA-250 in box 1');
    fireEvent.click(screen.getByRole('button', { name: 'Items done: box, weight, photo' }));
    fireEvent.click(screen.getByRole('button', { name: /BOX-M/ }));
    await screen.findByText(/to send/);
    expect(await screen.findByText(/Printing the label needs a connection/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print label' })).toBeDisabled();
  });
});
