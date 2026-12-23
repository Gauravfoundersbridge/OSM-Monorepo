import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorApp } from './FloorApp';
import { FloorApi, FloorApiError } from './lib/api';
import { countCacheKey, type CountWork } from './lib/count';
import { saveDevice, saveSession } from './lib/credentials';
import { MemoryStore } from './lib/store';
import {
  DEFAULT_POLICY,
  type Bootstrap,
  type FloorCountTask,
  type FloorTask,
  type OutboxEvent,
  type SyncResponse,
} from './lib/types';

const NOW = '2026-12-19T10:00:00.000Z';
const CT = 'ct-1';
const PERMS = ['wms.read', 'wms.counts.execute'];

const countTask = (detail = 'blind'): FloorTask => ({
  kind: 'count',
  id: CT,
  ref: 'CT-BLR-1-0001',
  title: 'A-01-01',
  detail,
  qty: null,
  open: true,
  claimedBy: null,
  updatedAt: NOW,
});

function detail(blind: boolean): FloorCountTask {
  const q = (n: number) => (blind ? {} : { expectedQty: n });
  return {
    id: CT,
    taskNo: 'CT-BLR-1-0001',
    status: 'open',
    binId: 'bin-a',
    binCode: 'A-01-01',
    blind,
    recountOf: null,
    tolerancePct: 2,
    expected: [
      {
        skuId: 'sku-tea',
        skuCode: 'TEA-250',
        skuName: 'Tea 250 g',
        batchId: null,
        batchNo: null,
        ...q(7),
      },
      {
        skuId: 'sku-cof',
        skuCode: 'COF-100',
        skuName: 'Coffee 100 g',
        batchId: null,
        batchNo: null,
        ...q(3),
      },
    ],
  };
}

function bootstrap(task: FloorTask): Bootstrap {
  const bin = (id: string, code: string) => ({
    id,
    code,
    barcode: code,
    zone: code[0],
    zoneKind: 'storage',
    status: 'active',
    isPickable: true,
    pickSequence: 1,
    updatedAt: NOW,
  });
  const sku = (
    id: string,
    code: string,
    name: string,
    barcodes: { barcode: string; kind: string; qtyPer: number }[],
  ) => ({
    id,
    code,
    name,
    uom: 'each',
    isBatchTracked: false,
    isExpiryTracked: false,
    isSerialCaptured: false,
    status: 'active',
    updatedAt: NOW,
    barcodes,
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
        sku('sku-tea', 'TEA-250', 'Tea 250 g', [
          { barcode: '8901234567893', kind: 'unit', qtyPer: 1 },
          { barcode: '18901234567890', kind: 'case', qtyPer: 6 },
        ]),
        sku('sku-cof', 'COF-100', 'Coffee 100 g', [
          { barcode: '8901234567800', kind: 'unit', qtyPer: 1 },
        ]),
        sku('sku-rice', 'RICE-1', 'Rice 1 kg', [
          { barcode: '8901234567824', kind: 'unit', qtyPer: 1 },
        ]),
      ],
      bins: [bin('bin-a', 'A-01-01'), bin('bin-b', 'B-02-02')],
      reasons: [],
    },
    tasks: [task],
  };
}

function fakeApi(blind = true) {
  const sent: OutboxEvent[][] = [];
  const mocks = {
    bootstrap: vi.fn().mockResolvedValue(bootstrap(countTask(blind ? 'blind' : 'informed'))),
    claim: vi.fn().mockResolvedValue({ claimed: true, claimId: 'c1' }),
    release: vi.fn().mockResolvedValue({ released: true }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    logout: vi.fn().mockResolvedValue({ ended: true }),
    countTask: vi.fn().mockResolvedValue(detail(blind)),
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

function renderFloor(api: FloorApi, store = new MemoryStore()) {
  render(
    <MemoryRouter initialEntries={['/floor/queue/count']}>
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

const events = (sent: OutboxEvent[][]) => sent.flat();

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('floor count flow (P9-FL-01)', () => {
  it('counts a blind bin without ever showing expected quantities', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi(true);
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /CT-BLR-1-0001/ }));
    await screen.findByRole('heading', { name: 'Count CT-BLR-1-0001' });
    expect(mocks.claim).toHaveBeenCalledWith('count', CT);

    await screen.findByLabelText('Scan bin A-01-01');
    scan('Scan bin A-01-01', 'B-02-02');
    expect(await screen.findByText('Wrong bin: count A-01-01')).toBeInTheDocument();
    scan('Scan bin A-01-01', 'A-01-01');

    // A case of tea counts 6, one more unit makes 7; then coffee and a rice unit.
    scan('Scan item', '18901234567890');
    scan(/Scan more TEA-250/, '8901234567893');
    expect(screen.getByLabelText('Units counted')).toHaveValue('7');
    // Scanning another item finishes the tea.
    scan(/Scan more TEA-250/, '8901234567800');
    fireEvent.change(screen.getByLabelText('Units counted'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // Blind: an item the bin should not hold gets no warning.
    scan('Scan item', '8901234567824');
    expect(screen.queryByText(/not expected/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    const table = screen.getByRole('table', { name: 'Counted' });
    expect(within(table).queryByText('Expected')).not.toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(screen.queryByText('3')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bin done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(events(sent).map((e) => e.kind)).toEqual(['count.submit']));
    const [submit] = events(sent);
    expect(submit.taskKind).toBe('count');
    expect(submit.taskId).toBe(CT);
    expect(submit.payload).toEqual({
      lines: [
        { skuId: 'sku-tea', countedQty: 7 },
        { skuId: 'sku-cof', countedQty: 2 },
        { skuId: 'sku-rice', countedQty: 1 },
      ],
    });
    expect(mocks.release).toHaveBeenCalledWith('count', CT, 'done');
  });

  it('shows expected vs counted on an informed count and confirms an empty bin', async () => {
    signedIn();
    const { api, sent } = fakeApi(false);
    renderFloor(api);
    fireEvent.click(await screen.findByRole('button', { name: /CT-BLR-1-0001/ }));
    await screen.findByLabelText('Scan bin A-01-01');
    scan('Scan bin A-01-01', 'A-01-01');
    const table = await screen.findByRole('table', { name: 'Counted' });
    expect(within(table).getByText('Expected')).toBeInTheDocument();
    expect(within(table).getByText('7')).toBeInTheDocument();
    expect(within(table).getByText('-7')).toBeInTheDocument();
    // Informed: an unexpected item is flagged.
    scan('Scan item', '8901234567824');
    expect(await screen.findByText('RICE-1 is not expected in A-01-01')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Units counted'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    // Nothing counted: Bin done asks to confirm the bin is empty.
    fireEvent.click(screen.getByRole('button', { name: 'Bin done' }));
    expect(await screen.findByRole('alertdialog', { name: 'Empty bin' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to counting' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bin done' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, the bin is empty' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(events(sent)).toHaveLength(1));
    expect(events(sent)[0].kind).toBe('count.submit');
    expect(events(sent)[0].payload).toEqual({ lines: [], emptyBin: true });
  });

  it('counts offline from the device copy and sends count.submit when back online', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi(true);
    const offline = new FloorApiError('unreachable', 0, null, true);
    mocks.claim.mockRejectedValue(offline);
    mocks.countTask.mockRejectedValue(offline);
    mocks.release.mockRejectedValue(offline);
    const store = new MemoryStore();
    // Opened once while online earlier: the task (and a first count) is on the device.
    const cached: CountWork = {
      task: detail(true),
      binConfirmed: true,
      counts: [
        {
          skuId: 'sku-tea',
          skuCode: 'TEA-250',
          skuName: 'Tea 250 g',
          batchId: null,
          batchNo: null,
          qty: 4,
        },
      ],
    };
    await store.set(countCacheKey(CT), cached);
    renderFloor(api, store);
    fireEvent.click(await screen.findByRole('button', { name: /CT-BLR-1-0001/ }));
    mocks.sync.mockRejectedValue(offline);

    await screen.findByLabelText('Scan item');
    scan('Scan item', '8901234567893');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // Each step is kept on the device.
    await waitFor(async () =>
      expect((await store.get<CountWork>(countCacheKey(CT)))!.counts[0].qty).toBe(5),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bin done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(screen.getByText(/1 to send/)).toBeInTheDocument());
    // The counted bin is hidden while it waits to be sent.
    expect(screen.getByRole('button', { name: /Count/ })).toHaveTextContent('0');
    expect(await store.get(countCacheKey(CT))).toBeUndefined();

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
    expect(events(sent).map((e) => e.kind)).toEqual(['count.submit']);
    expect(events(sent)[0].payload).toEqual({ lines: [{ skuId: 'sku-tea', countedQty: 5 }] });
    // The device time of the count is what the server evaluates against.
    expect(Date.parse(events(sent)[0].occurredAt)).toBeLessThanOrEqual(Date.now());
  });
});
