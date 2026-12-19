import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorApp } from './FloorApp';
import { FloorApi, FloorApiError } from './lib/api';
import { saveDevice, saveSession } from './lib/credentials';
import { LAST_SYNC_KEY } from './lib/outbox';
import { MemoryStore } from './lib/store';
import {
  DEFAULT_POLICY,
  type Bootstrap,
  type FloorTask,
  type OutboxEvent,
  type SyncResponse,
} from './lib/types';

const NOW = '2026-12-18T10:00:00.000Z';
const putaway: FloorTask = {
  kind: 'putaway',
  id: 'task-1',
  ref: 'PA-0001',
  title: 'TEA-250 · Tea 250 g',
  detail: 'to A-01-01',
  qty: 10,
  open: true,
  claimedBy: null,
  updatedAt: NOW,
};
const qc: FloorTask = {
  kind: 'qc',
  id: 'line-1',
  ref: 'GRN-7/1',
  title: 'TEA-250 · Tea 250 g',
  detail: 'B1',
  qty: 5,
  open: true,
  claimedBy: null,
  updatedAt: NOW,
};

function bootstrap(tasks: FloorTask[] = [putaway, qc]): Bootstrap {
  const bin = (id: string, code: string, zoneKind = 'storage') => ({
    id,
    code,
    barcode: code,
    zone: 'A',
    zoneKind,
    status: 'active',
    isPickable: true,
    pickSequence: 1,
    updatedAt: NOW,
  });
  return {
    serverTime: NOW,
    location: { id: 'loc-1', code: 'BLR-1', name: 'Bengaluru Main', timezone: 'Asia/Kolkata' },
    device: { deviceId: 'dev-1', label: 'HH-01', stationId: null },
    user: { userId: 'u1', displayName: 'Asha', permissions: [] },
    policy: DEFAULT_POLICY,
    masters: {
      full: true,
      skus: [
        {
          id: 'sku-1',
          code: 'TEA-250',
          name: 'Tea 250 g',
          uom: 'each',
          isBatchTracked: false,
          isExpiryTracked: false,
          isSerialCaptured: false,
          status: 'active',
          updatedAt: NOW,
          barcodes: [{ barcode: '8901234567893', kind: 'unit', qtyPer: 1 }],
        },
      ],
      bins: [bin('bin-a', 'A-01-01'), bin('bin-b', 'B-02-02'), bin('bin-r', 'RCV-01', 'receiving')],
      reasons: [
        { kind: 'override', code: 'bin_full', label: 'Bin full', requiresPhoto: false },
        { kind: 'damage', code: 'crushed', label: 'Crushed', requiresPhoto: false },
      ],
    },
    tasks,
  };
}

const PERMS = [
  'wms.read',
  'wms.inbound.receive',
  'wms.inbound.qc',
  'wms.putaway.execute',
  'wms.stock.move',
];

/** A FloorApi whose every call is a mock; the sync mock applies everything unless told otherwise. */
function fakeApi() {
  const sent: OutboxEvent[][] = [];
  const mocks = {
    register: vi.fn().mockResolvedValue({
      deviceId: 'dev-1',
      label: 'HH-01',
      locationId: 'loc-1',
      stationId: null,
      tokenExpiresAt: '2027-03-01T00:00:00Z',
      policy: DEFAULT_POLICY,
      deviceToken: 'device-token',
    }),
    device: vi.fn().mockResolvedValue({
      deviceId: 'dev-1',
      label: 'HH-01',
      locationId: 'loc-1',
      stationId: null,
      tokenExpiresAt: '2027-03-01T00:00:00Z',
      policy: DEFAULT_POLICY,
    }),
    login: vi.fn().mockResolvedValue({
      sessionId: 's1',
      sessionToken: 'session-token',
      expiresAt: '2099-01-01T00:00:00Z',
      idleLockMinutes: 10,
      user: { userId: 'u1', displayName: 'Asha', permissions: PERMS },
      device: { deviceId: 'dev-1', label: 'HH-01', stationId: null },
      locationId: 'loc-1',
    }),
    unlock: vi.fn().mockResolvedValue({ sessionId: 's1', expiresAt: '2099-01-01T00:00:00Z' }),
    logout: vi.fn().mockResolvedValue({ ended: true }),
    bootstrap: vi.fn().mockResolvedValue(bootstrap()),
    claim: vi.fn().mockResolvedValue({ claimed: true, claimId: 'c1' }),
    release: vi.fn().mockResolvedValue({ released: true }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    lookup: vi.fn(),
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

function renderFloor(api: FloorApi, store = new MemoryStore(), path = '/floor') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/floor/*" element={<FloorApp api={api} store={store} timers={false} />} />
      </Routes>
    </MemoryRouter>,
  );
  return store;
}

/** A keyboard-wedge scan: characters then Enter into the focused hidden input. */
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

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('floor app', () => {
  it('registers from the QR, signs in with code + PIN, and lands on Home with queue counts', async () => {
    const { api, mocks } = fakeApi();
    renderFloor(api);
    expect(screen.getByRole('heading', { name: 'Register this device' })).toBeInTheDocument();
    scan('Scan the registration QR', '{"kind":"wms-floor-device","code":"ABCD-EFGH-JK"}');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(mocks.register).toHaveBeenCalledWith('ABCD-EFGH-JK');

    fireEvent.change(screen.getByLabelText('Employee code'), { target: { value: 'asha' } });
    for (const d of ['4', '8', '2', '1']) fireEvent.click(screen.getByRole('button', { name: d }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await screen.findByRole('heading', { name: 'Home' });
    expect(mocks.login).toHaveBeenCalledWith('asha', '4821');
    expect(JSON.parse(localStorage.getItem('wms-floor-session')!).sessionToken).toBe(
      'session-token',
    );
    const putawayTile = await screen.findByRole('button', { name: /Put-away/ });
    expect(putawayTile).toHaveTextContent('1');
    // Pick, Pack, Dispatch, Count and Return need their permissions (P7–P9).
    expect(screen.queryByRole('button', { name: /^Pick/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pack/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Count/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Return/ })).not.toBeInTheDocument();
  });

  it('puts away into another bin with a reason, offline, then sends it when back online', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    // Start offline after the bootstrap: the claim and the first sync can't reach the server.
    const offline = new FloorApiError('unreachable', 0, null, true);
    renderFloor(api);
    await screen.findByRole('button', { name: /Put-away/ });
    mocks.claim.mockRejectedValue(offline);
    mocks.sync.mockRejectedValueOnce(offline);

    fireEvent.click(screen.getByRole('button', { name: /Put-away/ }));
    fireEvent.click(await screen.findByRole('button', { name: /PA-0001/ }));
    await screen.findByRole('heading', { name: 'Put-away PA-0001' });

    scan('Scan label PA-0001', 'WRONG');
    expect(await screen.findByText('That is not label PA-0001')).toBeInTheDocument();
    scan('Scan label PA-0001', 'pa-0001');
    scan('Scan bin A-01-01', 'RCV-01');
    expect(await screen.findByText('RCV-01 is in a receiving zone')).toBeInTheDocument();
    scan('Scan bin A-01-01', 'B-02-02');
    await screen.findByText('Into B-02-02');
    fireEvent.change(screen.getByLabelText('Why not A-01-01?'), { target: { value: 'bin_full' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(screen.getByText(/Offline/)).toBeInTheDocument());
    expect(screen.getByText(/1 to send/)).toBeInTheDocument();
    // The finished task is hidden locally while it waits to be sent.
    expect(screen.getByRole('button', { name: /Put-away/ })).toHaveTextContent('0');

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(screen.getByText(/All sent/)).toBeInTheDocument());
    const event = sent.flat().find((e) => e.kind === 'putaway.complete')!;
    expect(event).toMatchObject({
      taskKind: 'putaway',
      taskId: 'task-1',
      userId: 'u1',
      payload: { lines: [{ toBinId: 'bin-b', qty: 10, overrideReason: 'bin_full' }] },
    });
    expect(event.clientEventId).toMatch(/^[0-9A-Z]{26}$/);
  });

  it('records a QC result with rejected units and a reason', async () => {
    signedIn();
    const { api, mocks, sent } = fakeApi();
    renderFloor(api, new MemoryStore(), '/floor/queue/qc');
    fireEvent.click(await screen.findByRole('button', { name: /GRN-7\/1/ }));
    await screen.findByRole('heading', { name: 'QC GRN-7/1' });
    scan('Scan TEA-250 to confirm', '8901234567893');
    fireEvent.change(await screen.findByLabelText('Accepted'), { target: { value: '3' } });
    expect(screen.getByText('Rejected: 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'crushed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('heading', { name: 'Home' });
    await waitFor(() => expect(sent.flat().some((e) => e.kind === 'qc.result')).toBe(true));
    expect(sent.flat().find((e) => e.kind === 'qc.result')!.payload).toEqual({
      grnLineId: 'line-1',
      acceptedQty: 3,
      rejectedQty: 2,
      reasonCode: 'crushed',
      rejectedTo: 'damaged',
    });
    expect(mocks.release).toHaveBeenCalledWith('qc', 'line-1', 'done');
  });

  it('shows refused actions in the exceptions inbox', async () => {
    signedIn();
    const { api, mocks } = fakeApi();
    mocks.sync.mockImplementation(async (events: OutboxEvent[]) => ({
      serverTime: NOW,
      results: events.map((e) => ({
        clientEventId: e.clientEventId,
        result: 'rejected',
        error: 'INSUFFICIENT_AVAILABLE: A-01-01 holds 0',
      })),
    }));
    renderFloor(api, new MemoryStore(), '/floor/move');
    await screen.findByRole('heading', { name: 'Move' });
    await waitFor(() => expect(mocks.bootstrap).toHaveBeenCalled());
    scan('Scan the bin to move from', 'A-01-01');
    scan(/Scan item in A-01-01/, '8901234567893');
    fireEvent.click(await screen.findByRole('button', { name: 'Next: scan the to-bin' }));
    scan('Scan the bin to move into', 'B-02-02');
    expect(await screen.findByText(/refused by the server/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '‹ Back' }));
    fireEvent.click(await screen.findByRole('link', { name: /^Exceptions/ }));
    expect(await screen.findByText('Move 1 × TEA-250 A-01-01 → B-02-02')).toBeInTheDocument();
    expect(screen.getByText('INSUFFICIENT_AVAILABLE: A-01-01 holds 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('Nothing refused.')).toBeInTheDocument();
  });

  it('blocks new tasks after 4 hours without a sync', async () => {
    signedIn();
    const { api, mocks } = fakeApi();
    mocks.bootstrap.mockRejectedValue(new FloorApiError('unreachable', 0, null, true));
    mocks.sync.mockRejectedValue(new FloorApiError('unreachable', 0, null, true));
    const store = new MemoryStore();
    await store.set('boot', {
      userId: 'u1',
      location: bootstrap().location,
      policy: DEFAULT_POLICY,
      masters: bootstrap().masters,
      tasks: [putaway],
      mastersAt: NOW,
      tasksAt: NOW,
    });
    await store.set(LAST_SYNC_KEY, new Date(Date.now() - 5 * 3_600_000).toISOString());
    renderFloor(api, store);
    expect(await screen.findByText(/New tasks are blocked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Put-away/ }));
    fireEvent.click(await screen.findByRole('button', { name: /PA-0001/ }));
    expect(
      await screen.findByText(/connect and sync before starting new tasks/),
    ).toBeInTheDocument();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it('locks when the server says the session is idle, and unlocks with the PIN', async () => {
    signedIn();
    const { api, mocks } = fakeApi();
    mocks.sync.mockRejectedValueOnce(
      new FloorApiError('SESSION_IDLE_LOCKED: Screen locked', 401, 'SESSION_IDLE_LOCKED'),
    );
    renderFloor(api);
    await screen.findByRole('heading', { name: 'Locked' });
    for (const d of ['4', '8', '2', '1']) fireEvent.click(screen.getByRole('button', { name: d }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    });
    await screen.findByRole('heading', { name: 'Home' });
    expect(mocks.unlock).toHaveBeenCalledWith('4821');
  });

  it('sends a revoked device back to registration', async () => {
    signedIn();
    const { api, mocks } = fakeApi();
    mocks.bootstrap.mockRejectedValue(
      new FloorApiError('DEVICE_REVOKED: Device HH-01 was revoked', 403, 'DEVICE_REVOKED'),
    );
    renderFloor(api);
    await screen.findByRole('heading', { name: 'Register this device' });
    expect(screen.getByText('Device HH-01 was revoked')).toBeInTheDocument();
    expect(localStorage.getItem('wms-floor-device')).toBeNull();
  });
});
