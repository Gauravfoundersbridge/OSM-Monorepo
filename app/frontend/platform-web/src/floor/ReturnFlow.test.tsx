import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  type ExpectedReturn,
  type FloorTask,
  type OutboxEvent,
  type ReturnLookup,
  type SyncResponse,
} from './lib/types';

vi.mock('./lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/media')>()),
  // jsdom has no canvas: the compressed photo is stood in for.
  compressImage: vi.fn(async () => ({
    dataUrl: 'data:image/jpeg;base64,/9j/AAAA',
    sizeBytes: 150_000,
    contentType: 'image/jpeg',
  })),
}));

const NOW = '2026-12-19T10:00:00.000Z';
const ER = 'er-1';
const PERMS = ['wms.read', 'wms.returns.receive', 'wms.returns.grade'];

const returnTask: FloorTask = {
  kind: 'return',
  id: ER,
  ref: 'AWB123',
  title: 'SO-1 · Return',
  detail: '2 line(s)',
  qty: 3,
  open: true,
  claimedBy: null,
  updatedAt: NOW,
};

const expected: ExpectedReturn = {
  id: ER,
  locationId: 'loc-1',
  locationCode: 'BLR-1',
  kind: 'return',
  omsReturnId: 'RET-9',
  omsShipmentId: null,
  orderId: 'ord-1',
  orderNo: 'SO-1',
  awb: 'AWB123',
  courierAccountId: null,
  expectedOn: null,
  reasonCode: null,
  status: 'expected',
  receiptId: null,
  receiptNo: null,
  lines: [
    {
      orderLineId: 'ol-1',
      skuId: 'sku-tea',
      skuCode: 'TEA-250',
      skuName: 'Tea 250 g',
      qty: 2,
      batchId: null,
      batchNo: null,
    },
    {
      orderLineId: 'ol-2',
      skuId: 'sku-cof',
      skuCode: 'COF-100',
      skuName: 'Coffee 100 g',
      qty: 1,
      batchId: null,
      batchNo: null,
    },
  ],
  unitCount: 3,
  ageDays: 2,
  createdAt: NOW,
};

const ref = (code: string) => ({ binId: `bin-${code}`, binCode: code });
const suggestions = {
  returns: ref('RET-01'),
  refurbish: ref('REF-01'),
  damaged: ref('DMG-01'),
  quarantine: ref('QUA-01'),
};
const lookup = (exp: ExpectedReturn | null): ReturnLookup => ({
  expected: exp,
  receipt: null,
  suggestions: { ...suggestions, restockBySku: { 'sku-tea': ref('A-01-01') } },
});

function bootstrap(): Bootstrap {
  const bin = (code: string, zoneKind: string) => ({
    id: `bin-${code}`,
    code,
    barcode: code,
    zone: code[0],
    zoneKind,
    status: 'active',
    isPickable: zoneKind === 'storage',
    pickSequence: 1,
    updatedAt: NOW,
  });
  const sku = (id: string, code: string, name: string, barcode: string) => ({
    id,
    code,
    name,
    uom: 'each',
    isBatchTracked: false,
    isExpiryTracked: false,
    isSerialCaptured: false,
    status: 'active',
    updatedAt: NOW,
    barcodes: [{ barcode, kind: 'unit', qtyPer: 1 }],
  });
  return {
    serverTime: NOW,
    location: { id: 'loc-1', code: 'BLR-1', name: 'Bengaluru Main', timezone: 'Asia/Kolkata' },
    device: { deviceId: 'dev-1', label: 'HH-01', stationId: null },
    user: { userId: 'u1', displayName: 'Asha', permissions: PERMS },
    policy: DEFAULT_POLICY,
    masters: {
      full: true,
      skus: [
        sku('sku-tea', 'TEA-250', 'Tea 250 g', '8901234567893'),
        sku('sku-cof', 'COF-100', 'Coffee 100 g', '8901234567800'),
      ],
      bins: [
        bin('A-01-01', 'storage'),
        bin('RET-01', 'returns'),
        bin('REF-01', 'qc'),
        bin('DMG-01', 'damaged'),
        bin('QUA-01', 'quarantine'),
      ],
      reasons: [],
    },
    tasks: [returnTask],
    returns: {
      gradeRules: {
        A: {
          disposition: 'restock',
          toState: 'available',
          zoneKind: 'returns',
          photoRequired: false,
        },
        B: { disposition: 'refurbish', toState: 'qc_hold', zoneKind: 'qc', photoRequired: true },
        C: { disposition: 'damaged', toState: 'damaged', zoneKind: 'damaged', photoRequired: true },
        D: { disposition: 'claim', toState: null, zoneKind: null, photoRequired: true },
        E: {
          disposition: 'quarantine',
          toState: 'returned',
          zoneKind: 'quarantine',
          photoRequired: true,
        },
      },
      suggestions,
    },
  };
}

function fakeApi() {
  const sent: OutboxEvent[][] = [];
  let files = 0;
  const mocks = {
    bootstrap: vi.fn().mockResolvedValue(bootstrap()),
    claim: vi.fn().mockResolvedValue({ claimed: true, claimId: 'c1' }),
    release: vi.fn().mockResolvedValue({ released: true }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    logout: vi.fn().mockResolvedValue({ ended: true }),
    returnLookup: vi.fn(async (code: string) =>
      lookup(['AWB123', 'SO-1'].includes(code.toUpperCase()) ? expected : null),
    ),
    uploadFile: vi.fn(async () => ({
      id: `file-${++files}`,
      kind: 'photo',
      contentType: 'image/jpeg',
      sizeBytes: 150_000,
      sha256: 'x',
    })),
    sync: vi.fn(async (events: OutboxEvent[]): Promise<SyncResponse> => {
      sent.push(events);
      return {
        serverTime: NOW,
        results: events.map((e) => ({ clientEventId: e.clientEventId, result: 'applied' })),
        tasks: [],
      };
    }),
  };
  const api = Object.assign(Object.create(FloorApi.prototype) as FloorApi, mocks);
  return { api, mocks, sent };
}

function renderFloor(api: FloorApi) {
  render(
    <MemoryRouter initialEntries={['/floor/queue/return']}>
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

function signedIn() {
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
    user: { userId: 'u1', displayName: 'Asha', permissions: PERMS },
    pinCheck: null,
  });
}

const photo = () => new File(['x'], 'item.jpg', { type: 'image/jpeg' });
const events = (sent: OutboxEvent[][]) => sent.flat();

beforeEach(() => localStorage.clear());
afterEach(() => vi.clearAllMocks());

describe('floor return flow (P9-FL-01)', () => {
  it('receives an expected return: grade A to the restock bin, grade C with a photo, wrong bin override', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /AWB123/ }));
    await screen.findByRole('heading', { name: 'Return AWB123' });
    expect(mocks.claim).toHaveBeenCalledWith('return', ER);

    // The parcel scan must be this return.
    await screen.findByText(/order SO-1 · AWB AWB123 · 3 unit\(s\)/);
    scan('Scan AWB or order', 'AWB999');
    expect(
      await screen.findByText('This parcel is not AWB123: scan the AWB of AWB123'),
    ).toBeInTheDocument();
    scan('Scan AWB or order', 'awb123');
    await screen.findByText('Expected items');

    // Two tea units, grade A → the SKU's restock bin.
    scan('Scan item', '8901234567893');
    scan(/Scan more TEA-250/, '8901234567893');
    expect(screen.getByLabelText('Units')).toHaveValue('2');
    fireEvent.click(screen.getByRole('button', { name: 'Next: grade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grade A' }));
    await screen.findByLabelText('Scan bin A-01-01');
    scan('Scan bin A-01-01', 'A-01-01');

    // Coffee, grade C: blocked until a photo is uploaded; then the damaged bin, overridden.
    scan('Scan item', '8901234567800');
    fireEvent.click(screen.getByRole('button', { name: 'Next: grade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grade C' }));
    expect(screen.getByRole('button', { name: 'Next: bin' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Take photo'), { target: { files: [photo()] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next: bin' })).toBeEnabled());
    expect(mocks.uploadFile).toHaveBeenCalledWith(expect.any(Blob), {
      kind: 'photo',
      ownerKind: 'return_receipt',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next: bin' }));
    scan('Scan bin DMG-01', 'QUA-01');
    expect(
      await screen.findByText('Suggested bin is DMG-01, you scanned QUA-01'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use QUA-01 anyway' }));

    const table = await screen.findByRole('table', { name: 'Graded items' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(events(sent).map((e) => e.kind)).toEqual(['return.complete']));
    const [done] = events(sent);
    expect(done.taskKind).toBe('return');
    expect(done.taskId).toBe(ER);
    expect(done.payload).toEqual({
      expectedReturnId: ER,
      code: 'awb123',
      items: [
        { skuId: 'sku-tea', qty: 2, orderLineId: 'ol-1', grade: 'A', toBinId: 'bin-A-01-01' },
        {
          skuId: 'sku-cof',
          qty: 1,
          orderLineId: 'ol-2',
          grade: 'C',
          photoFileIds: ['file-1'],
          toBinId: 'bin-QUA-01',
        },
      ],
    });
    expect(mocks.release).toHaveBeenCalledWith('return', ER, 'done');
  });

  it('needs a parcel photo for missing units, sent as grade D', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /AWB123/ }));
    await screen.findByLabelText('Scan AWB or order');
    scan('Scan AWB or order', 'SO-1');
    await screen.findByText('Expected items');
    scan('Scan item', '8901234567893');
    fireEvent.click(screen.getByRole('button', { name: 'Next: grade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grade B' }));
    // B without a photo can't go on.
    expect(screen.getByRole('button', { name: 'Next: bin' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Take photo'), { target: { files: [photo()] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next: bin' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Next: bin' }));
    scan('Scan bin REF-01', 'REF-01');

    // One tea and the coffee never arrived: Done waits for a photo of the opened parcel.
    await screen.findByText(/1 × TEA-250, 1 × COF-100/);
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(
      screen.getByText(/a photo of the opened parcel for the missing units/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Photo of opened parcel'), {
      target: { files: [photo()] },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(events(sent)).toHaveLength(1));
    expect(mocks.uploadFile).toHaveBeenCalledTimes(2);
    expect(events(sent)[0].payload).toEqual({
      expectedReturnId: ER,
      code: 'SO-1',
      items: [
        {
          skuId: 'sku-tea',
          qty: 1,
          orderLineId: 'ol-1',
          grade: 'B',
          photoFileIds: ['file-1'],
          toBinId: 'bin-REF-01',
        },
        {
          skuId: 'sku-tea',
          qty: 1,
          orderLineId: 'ol-1',
          grade: 'D',
          missing: true,
          photoFileIds: ['file-2'],
        },
        {
          skuId: 'sku-cof',
          qty: 1,
          orderLineId: 'ol-2',
          grade: 'D',
          missing: true,
          photoFileIds: ['file-2'],
        },
      ],
    });
  });

  it('receives an unexpected parcel scanned in the queue: everything to quarantine, no task', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    renderFloor(api);
    await screen.findByLabelText('Scan AWB or order');
    scan('Scan AWB or order', 'AWB999');
    expect(await screen.findByRole('alertdialog', { name: 'Unexpected return' })).toHaveTextContent(
      'AWB999 is not expected here',
    );
    expect(mocks.returnLookup).toHaveBeenCalledWith('AWB999');
    fireEvent.click(screen.getByRole('button', { name: 'Receive as unexpected' }));
    await screen.findByText(/everything goes to\s+quarantine/);
    scan('Scan item', '8901234567893');
    fireEvent.click(screen.getByRole('button', { name: 'Next: grade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grade A' }));
    scan('Scan bin QUA-01', 'QUA-01');
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(events(sent)).toHaveLength(1));
    const [done] = events(sent);
    expect(done.kind).toBe('return.complete');
    expect(done.taskKind).toBeUndefined();
    expect(done.taskId).toBeUndefined();
    expect(done.payload).toEqual({
      code: 'AWB999',
      sourceKind: 'unexpected',
      items: [{ skuId: 'sku-tea', qty: 1, grade: 'A', toBinId: 'bin-QUA-01' }],
    });
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it('offline: explains that photos need a connection and queues an unexpected return', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    const offline = new FloorApiError('unreachable', 0, null, true);
    renderFloor(api);
    await screen.findByLabelText('Scan AWB or order');
    mocks.returnLookup.mockRejectedValue(offline);
    mocks.sync.mockRejectedValue(offline);
    scan('Scan AWB or order', 'AWB555');
    const dialog = await screen.findByRole('alertdialog', { name: 'Unexpected return' });
    expect(dialog).toHaveTextContent("can't be asked about AWB555");
    fireEvent.click(screen.getByRole('button', { name: 'Receive as unexpected' }));
    scan('Scan item', '8901234567800');
    fireEvent.click(screen.getByRole('button', { name: 'Next: grade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grade E' }));
    expect(
      screen.getByText('Photos need a connection: connect to take it, or choose grade A.'),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Take photo'), { target: { files: [photo()] } });
    expect(
      await screen.findByText(
        'Photos need a connection. Connect to upload, or Pause and come back.',
      ),
    ).toBeInTheDocument();
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Change grade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grade A' }));
    scan('Scan bin QUA-01', 'QUA-01');
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(screen.getByText(/1 to send/)).toBeInTheDocument());

    mocks.sync.mockImplementation(async (evs: OutboxEvent[]) => {
      sent.push(evs);
      return {
        serverTime: NOW,
        results: evs.map((e) => ({ clientEventId: e.clientEventId, result: 'applied' })),
        tasks: [],
      } as SyncResponse;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(screen.getByText(/All sent/)).toBeInTheDocument());
    expect(events(sent)[0].payload).toEqual({
      code: 'AWB555',
      sourceKind: 'unexpected',
      items: [{ skuId: 'sku-cof', qty: 1, grade: 'A', toBinId: 'bin-QUA-01' }],
    });
  });
});
