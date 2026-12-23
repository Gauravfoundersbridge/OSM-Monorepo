import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorApp } from './FloorApp';
import { FloorApi } from './lib/api';
import { saveDevice, saveSession } from './lib/credentials';
import { MemoryStore } from './lib/store';
import {
  DEFAULT_POLICY,
  type Bootstrap,
  type ManifestDetail,
  type OutboxEvent,
  type SyncResponse,
} from './lib/types';

vi.mock('./lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/media')>()),
  // jsdom has no canvas export: the signature PNG is stood in for.
  canvasToPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}));

const NOW = '2026-12-19T10:00:00.000Z';
const PERMS = ['wms.read', 'wms.dispatch.scan'];

const pending = (n: number) => ({
  id: `p${n}`,
  ref: `PKG-BLR-1-100${n}`,
  awb: `AWB${n}`,
  orderId: `SO-${n}`,
  orderNo: `SO-${n}`,
  packageNo: 1,
  packageCount: 1,
  closedAt: NOW,
});

function manifest(over: Partial<ManifestDetail> = {}): ManifestDetail {
  return {
    id: 'mf-1',
    manifestNo: 'MF-BLR-1-0001',
    omsManifestId: null,
    locationId: 'loc-1',
    locationCode: 'BLR-1',
    courierAccountId: 'DELHIVERY',
    status: 'open',
    scannedCount: 0,
    pendingCount: 3,
    exceptionCount: 0,
    createdAt: NOW,
    createdByName: 'Asha',
    closedAt: null,
    closedByName: null,
    exceptionsAcceptedByName: null,
    exceptionReason: null,
    dispatchedAt: null,
    courierRepName: null,
    version: 1,
    packages: [],
    pending: [pending(1), pending(2), pending(3)],
    exceptions: [],
    signature: null,
    ...over,
  };
}

function bootstrap(): Bootstrap {
  return {
    serverTime: NOW,
    location: { id: 'loc-1', code: 'BLR-1', name: 'Bengaluru Main', timezone: 'Asia/Kolkata' },
    device: { deviceId: 'dev-1', label: 'HH-01', stationId: null },
    user: { userId: 'u1', displayName: 'Asha', permissions: PERMS },
    policy: DEFAULT_POLICY,
    masters: { full: true, skus: [], bins: [], reasons: [] },
    tasks: [],
  };
}

function fakeApi() {
  const sent: OutboxEvent[][] = [];
  const mocks = {
    bootstrap: vi.fn().mockResolvedValue(bootstrap()),
    claim: vi.fn().mockResolvedValue({ claimed: true, claimId: 'c1' }),
    release: vi.fn().mockResolvedValue({ released: true }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    logout: vi.fn().mockResolvedValue({ ended: true }),
    dispatchCouriers: vi.fn().mockResolvedValue([
      {
        courierAccountId: 'DELHIVERY',
        packedPackages: 3,
        openManifestId: null,
        openManifestNo: null,
      },
    ]),
    openManifest: vi.fn().mockResolvedValue(manifest()),
    manifest: vi.fn().mockResolvedValue(manifest()),
    supervisorPin: vi.fn().mockResolvedValue({
      overrideId: 'ov-1',
      supervisorToken: 'sup-token',
      permission: 'wms.dispatch.close',
      supervisorName: 'Ravi',
      expiresAt: '2099-01-01T00:00:00Z',
    }),
    closeManifest: vi.fn().mockResolvedValue(
      manifest({
        status: 'closed',
        scannedCount: 2,
        pendingCount: 0,
        exceptionCount: 1,
        exceptionsAcceptedByName: 'Ravi',
        exceptionReason: 'Box damaged, held back',
        packages: [],
        pending: [],
      }),
    ),
    uploadFile: vi.fn().mockResolvedValue({
      id: 'file-sig-1',
      kind: 'signature',
      contentType: 'image/png',
      sizeBytes: 3,
      sha256: 'x',
    }),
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

function scan(prompt: string, code: string) {
  const input = screen.getByLabelText(prompt) as HTMLInputElement;
  input.value = code;
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeAll(() => {
  // jsdom has no 2D canvas; the pad still tracks ink through pointer events.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
beforeEach(() => {
  localStorage.clear();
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
});
afterEach(() => vi.clearAllMocks());

describe('floor dispatch flow (P8-FL-01)', () => {
  it('opens a courier manifest, scans AWBs, closes with exceptions under a supervisor, takes the signature', async () => {
    const { api, mocks, sent } = fakeApi();
    render(
      <MemoryRouter initialEntries={['/floor/queue/dispatch']}>
        <Routes>
          <Route
            path="/floor/*"
            element={<FloorApp api={api} store={new MemoryStore()} timers={false} />}
          />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /DELHIVERY/ }));
    await screen.findByRole('heading', { name: 'Dispatch MF-BLR-1-0001' });
    expect(mocks.openManifest).toHaveBeenCalledWith('DELHIVERY');
    expect(mocks.claim).toHaveBeenCalledWith('dispatch', 'mf-1');

    await screen.findByLabelText('Scan AWB');
    scan('Scan AWB', 'AWB1');
    expect(await screen.findByText('AWB1 · SO-1', { selector: '.fl-msg' })).toBeInTheDocument();
    // Not on this manifest's pending list: refused locally.
    scan('Scan AWB', 'AWB9');
    expect(await screen.findByText(/AWB9 is not waiting on this manifest/)).toBeInTheDocument();
    scan('Scan AWB', 'awb1');
    expect(await screen.findByText('AWB1 is already scanned')).toBeInTheDocument();
    scan('Scan AWB', 'PKG-BLR-1-1002');
    await screen.findByText('AWB2 · SO-2', { selector: '.fl-msg' });
    expect(screen.getByText(/scanned ·/).textContent).toBe('2 scanned · 1 to scan');

    // AWB3 is left: close needs "accept exceptions" and a reason, approved by a supervisor.
    fireEvent.click(screen.getByRole('button', { name: 'Close manifest…' }));
    expect(screen.getByText(/AWB3 · SO-3/)).toBeInTheDocument();
    const close = screen.getByRole('button', { name: 'Close manifest' });
    expect(close).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Accept exceptions/));
    fireEvent.change(screen.getByLabelText('Exception reason'), {
      target: { value: 'Box damaged, held back' },
    });
    fireEvent.click(close);
    await screen.findByRole('dialog', { name: 'Supervisor override' });
    fireEvent.change(screen.getByLabelText('Supervisor employee code'), {
      target: { value: 'ravi' },
    });
    for (const d of ['1', '2', '3', '4']) fireEvent.click(screen.getByRole('button', { name: d }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByRole('heading', { name: 'Courier signature' });
    expect(mocks.supervisorPin).toHaveBeenCalledWith('ravi', '1234', 'wms.dispatch.close');
    expect(mocks.closeManifest).toHaveBeenCalledWith(
      'mf-1',
      { acceptExceptions: true, reason: 'Box damaged, held back' },
      'sup-token',
    );
    // The scans reached the server before the close.
    expect(sent.flat().filter((e) => e.kind === 'dispatch.scan')).toHaveLength(2);

    // Signature: name, vehicle, a stroke on the pad.
    const save = screen.getByRole('button', { name: 'Save signature and dispatch' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Courier representative'), {
      target: { value: 'Mahesh' },
    });
    fireEvent.change(screen.getByLabelText('Vehicle number'), { target: { value: 'KA01AB1234' } });
    const pad = screen.getByLabelText('Courier signature');
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(pad, { clientX: 60, clientY: 40 });
    fireEvent.pointerUp(pad);
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByRole('heading', { name: 'Home' });
    expect(mocks.uploadFile).toHaveBeenCalledWith(expect.any(Blob), {
      kind: 'signature',
      ownerKind: 'manifest',
      ownerId: 'mf-1',
    });
    await waitFor(() =>
      expect(sent.flat().map((e) => e.kind)).toEqual([
        'dispatch.scan',
        'dispatch.scan',
        'dispatch.signature',
      ]),
    );
    const all = sent.flat();
    expect(all.every((e) => e.taskKind === 'dispatch' && e.taskId === 'mf-1')).toBe(true);
    expect(all.map((e) => e.payload)).toEqual([
      { code: 'AWB1' },
      { code: 'PKG-BLR-1-1002' },
      { courierRepName: 'Mahesh', signatureFileId: 'file-sig-1', vehicleNo: 'KA01AB1234' },
    ]);
    expect(mocks.release).toHaveBeenCalledWith('dispatch', 'mf-1', 'done');
  });
});
