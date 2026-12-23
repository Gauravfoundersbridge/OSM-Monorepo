import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorApp } from './FloorApp';
import { FloorApi, FloorApiError } from './lib/api';
import { saveDevice, saveSession } from './lib/credentials';
import { pickCacheKey } from './lib/pick';
import { MemoryStore } from './lib/store';
import {
  DEFAULT_POLICY,
  type Bootstrap,
  type FloorTask,
  type OutboxEvent,
  type PickLine,
  type PickListDetail,
  type SyncResponse,
} from './lib/types';

const NOW = '2026-12-18T10:00:00.000Z';
const PL = 'pl-1';
const PERMS = ['wms.read', 'wms.picking.execute'];

const pickTask: FloorTask = {
  kind: 'pick',
  id: PL,
  ref: 'PL-BLR-1-1001',
  title: 'Cluster pick · 2 order(s)',
  detail: 'WV-BLR-1-1001 · 2 bin(s)',
  qty: 5,
  open: true,
  claimedBy: null,
  updatedAt: NOW,
};

const line = (over: Partial<PickLine>): PickLine => ({
  id: 'l1',
  sequence: 1,
  status: 'open',
  orderId: 'SO-1',
  orderNo: 'SO-1',
  skuId: 'sku-tea',
  skuCode: 'TEA-250',
  skuName: 'Tea 250 g',
  binId: 'bin-a',
  binCode: 'A-01-01',
  zoneCode: 'A',
  batchId: null,
  batchNo: null,
  expiresOn: null,
  qtyToPick: 2,
  qtyPicked: 0,
  qtyShort: 0,
  remaining: 2,
  toteSlot: 1,
  toteCode: null,
  shortReason: null,
  skippedAt: null,
  ...over,
});

/** Cluster list: order 1 takes 2 tea from A-01-01, order 2 takes 3 coffee from B-02-02. */
function clusterList(): PickListDetail {
  return {
    id: PL,
    picklistNo: 'PL-BLR-1-1001',
    kind: 'cluster',
    status: 'assigned',
    locationId: 'loc-1',
    waveNo: 'WV-BLR-1-1001',
    orderCount: 2,
    unitCount: 5,
    toteCodes: [],
    lines: [
      line({}),
      line({
        id: 'l2',
        sequence: 2,
        orderId: 'SO-2',
        orderNo: 'SO-2',
        skuId: 'sku-cof',
        skuCode: 'COF-100',
        skuName: 'Coffee 100 g',
        binId: 'bin-b',
        binCode: 'B-02-02',
        qtyToPick: 3,
        remaining: 3,
        toteSlot: 2,
      }),
    ],
  };
}

/** Single-order list with totes already on it (offline test). */
function singleList(): PickListDetail {
  const base = clusterList();
  return {
    ...base,
    kind: 'single',
    orderCount: 1,
    toteCodes: ['T-09'],
    lines: base.lines.map((l) => ({ ...l, orderId: 'SO-1', toteSlot: 1, toteCode: 'T-09' })),
  };
}

function bootstrap(tasks: FloorTask[] = [pickTask]): Bootstrap {
  const bin = (id: string, code: string, zoneKind = 'pick') => ({
    id,
    code,
    barcode: code,
    zone: code[0],
    zoneKind,
    status: 'active',
    isPickable: true,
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
        bin('bin-a', 'A-01-01'),
        bin('bin-b', 'B-02-02'),
        bin('bin-c', 'C-03-03'),
        bin('bin-pack', 'PACK-01', 'packing'),
      ],
      reasons: [
        { kind: 'short_pick', code: 'not_found', label: 'Not found', requiresPhoto: false },
      ],
    },
    tasks,
  };
}

function fakeApi(list: PickListDetail = clusterList()) {
  const sent: OutboxEvent[][] = [];
  const mocks = {
    bootstrap: vi.fn().mockResolvedValue(bootstrap()),
    claim: vi.fn().mockResolvedValue({ claimed: true, claimId: 'c1' }),
    release: vi.fn().mockResolvedValue({ released: true }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    logout: vi.fn().mockResolvedValue({ ended: true }),
    picklist: vi.fn().mockResolvedValue(list),
    pickAlternatives: vi.fn().mockResolvedValue({ lineId: 'l2', qty: 3, offer: null, others: [] }),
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

function renderFloor(api: FloorApi, store = new MemoryStore(), path = '/floor/queue/pick') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/floor/*" element={<FloorApp api={api} store={store} timers={false} />} />
      </Routes>
    </MemoryRouter>,
  );
  return store;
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

const kinds = (sent: OutboxEvent[][]) => sent.flat().map((e) => e.kind);

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('floor pick flow (P7-FL-01)', () => {
  it('picks a cluster list: totes, wrong bin, item, qty, tote slot, short pick, drop-off', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /PL-BLR-1-1001/ }));
    await screen.findByRole('heading', { name: 'Pick PL-BLR-1-1001' });
    expect(mocks.claim).toHaveBeenCalledWith('pick', PL);

    // A cluster cart: one tote per order, in slot order.
    scan('Scan tote for slot 1', 't-01');
    scan('Scan tote for slot 2', 'T-02');
    await waitFor(() => expect(kinds(sent)).toContain('pick.totes'));

    // First stop: A-01-01. The wrong bin is refused.
    await screen.findByLabelText('Scan bin A-01-01');
    scan('Scan bin A-01-01', 'B-02-02');
    expect(await screen.findByText('Wrong bin: go to A-01-01')).toBeInTheDocument();
    scan('Scan bin A-01-01', 'A-01-01');
    scan('Scan item', '8901234567800');
    expect(await screen.findByText(/COF-100 is not picked here: pick TEA-250/)).toBeInTheDocument();
    scan('Scan item', '8901234567893');
    scan(/Scan more TEA-250/, '8901234567893');
    expect(screen.getByLabelText('Units picked')).toHaveValue('2');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    scan('Scan tote for slot 1', 'T-02');
    expect(await screen.findByText('Wrong tote: put it in slot 1, tote T-01')).toBeInTheDocument();
    scan('Scan tote for slot 1', 'T-01');

    // Second stop: B-02-02, nothing there: short pick with a reason (no other bin offered).
    await screen.findByLabelText('Scan bin B-02-02');
    scan('Scan bin B-02-02', 'B-02-02');
    fireEvent.click(await screen.findByRole('button', { name: 'Short pick' }));
    await waitFor(() => expect(mocks.pickAlternatives).toHaveBeenCalledWith(PL, 'l2'));
    expect(screen.getByRole('button', { name: 'Record short' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'not_found' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record short' }));

    // Every line is done: drop-off and complete.
    await screen.findByLabelText('Scan the drop-off point');
    scan('Scan the drop-off point', 'PACK-01');
    expect(await screen.findByText('PACK-01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(kinds(sent)).toContain('pick.complete'));

    const events = sent.flat();
    expect(events.map((e) => e.kind)).toEqual([
      'pick.totes',
      'pick.confirm',
      'pick.short',
      'pick.complete',
    ]);
    expect(events.every((e) => e.taskKind === 'pick' && e.taskId === PL)).toBe(true);
    expect(events[0].payload).toEqual({ toteCodes: ['T-01', 'T-02'] });
    expect(events[1].payload).toEqual({
      lineId: 'l1',
      binId: 'bin-a',
      skuId: 'sku-tea',
      qty: 2,
      toteSlot: 1,
    });
    expect(events[2].payload).toEqual({ lineId: 'l2', reasonCode: 'not_found', qty: 3 });
    expect(events[3].payload).toEqual({ dropOffBinId: 'bin-pack' });
    expect(mocks.release).toHaveBeenCalledWith('pick', PL, 'done');
  });

  it('takes the offered bin on a short pick, and the path moves there', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi(singleList());
    mocks.pickAlternatives.mockResolvedValue({
      lineId: 'l1',
      qty: 2,
      offer: { binId: 'bin-c', binCode: 'C-03-03', batchId: null, qty: 10 },
      others: [],
    });
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /PL-BLR-1-1001/ }));
    await screen.findByLabelText('Scan bin A-01-01');
    scan('Scan bin A-01-01', 'A-01-01');
    fireEvent.click(await screen.findByRole('button', { name: 'Short pick' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'not_found' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Pick from C-03-03 instead' }));
    // The line keeps its place in the path, now in C-03-03.
    await screen.findByLabelText('Scan bin C-03-03');
    expect(screen.getByText(/× TEA-250/)).toBeInTheDocument();
    await waitFor(() => expect(kinds(sent)).toContain('pick.short'));
    expect(sent.flat().find((e) => e.kind === 'pick.short')!.payload).toEqual({
      lineId: 'l1',
      reasonCode: 'not_found',
      qty: 2,
      alternativeBinId: 'bin-c',
    });
  });

  it('walks the list offline from the device copy, skips and returns, then replays it on reconnect', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    const offline = new FloorApiError('unreachable', 0, null, true);
    mocks.claim.mockRejectedValue(offline);
    mocks.picklist.mockRejectedValue(offline);
    mocks.release.mockRejectedValue(offline);
    const store = new MemoryStore();
    await store.set(pickCacheKey(PL), singleList());
    renderFloor(api, store);
    fireEvent.click(await screen.findByRole('button', { name: /PL-BLR-1-1001/ }));
    mocks.sync.mockRejectedValue(offline);

    // Skip A-01-01: B-02-02 comes first, A-01-01 comes back at the end.
    await screen.findByLabelText('Scan bin A-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Skip bin' }));
    await screen.findByLabelText('Scan bin B-02-02');
    scan('Scan bin B-02-02', 'B-02-02');
    scan('Scan item', '8901234567800');
    fireEvent.change(screen.getByLabelText('Units picked'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await screen.findByLabelText('Scan bin A-01-01');
    scan('Scan bin A-01-01', 'A-01-01');
    scan('Scan item', '8901234567893');
    fireEvent.click(screen.getByRole('button', { name: 'Short pick' }));
    // Found 1 of 2: that one is picked, the other is short.
    await screen.findByText(/1 open on this line/);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'not_found' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record short' }));
    // The device copy keeps the progress for a reopen.
    await waitFor(async () =>
      expect(
        (await store.get<PickListDetail>(pickCacheKey(PL)))!.lines.map((l) => l.status),
      ).toEqual(['short', 'picked']),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Complete' }));

    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(screen.getByText(/Offline/)).toBeInTheDocument());
    expect(screen.getByText(/5 to send/)).toBeInTheDocument();
    // The finished list is hidden locally while it waits to be sent.
    expect(screen.getByRole('button', { name: /Pick/ })).toHaveTextContent('0');

    // Back online: the outbox replays in the order the picker worked; a replay the server
    // already has is answered "duplicate" and leaves the outbox too.
    mocks.sync.mockImplementation(async (events: OutboxEvent[]) => {
      sent.push(events);
      return {
        serverTime: NOW,
        results: events.map((e, i) => ({
          clientEventId: e.clientEventId,
          result: i === 0 ? 'duplicate' : 'applied',
        })),
        tasks: [],
      } as SyncResponse;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(screen.getByText(/All sent/)).toBeInTheDocument());
    const events = sent.flat();
    expect(events.map((e) => e.kind)).toEqual([
      'pick.skip',
      'pick.confirm',
      'pick.confirm',
      'pick.short',
      'pick.complete',
    ]);
    expect(events.map((e) => e.clientEventId)).toEqual(
      [...events.map((e) => e.clientEventId)].sort(),
    );
    expect(events[1].payload).toEqual({ lineId: 'l2', binId: 'bin-b', skuId: 'sku-cof', qty: 3 });
    expect(events[2].payload).toEqual({ lineId: 'l1', binId: 'bin-a', skuId: 'sku-tea', qty: 1 });
    expect(events[3].payload).toEqual({ lineId: 'l1', reasonCode: 'not_found', qty: 1 });
    expect(await store.get(pickCacheKey(PL))).toBeUndefined();
  });
});
