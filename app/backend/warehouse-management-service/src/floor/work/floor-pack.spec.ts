import 'reflect-metadata';
import { CountsService } from '../../counts/counts.service';
import { ReturnsService } from '../../returns/returns.service';
import { WmsPermission } from '@oms/shared-types';
import { DataSource } from 'typeorm';
import { GrnsService } from '../../inbound/grns.service';
import { PutawayService } from '../../inbound/putaway.service';
import { QcService } from '../../inbound/qc.service';
import { MovesService } from '../../inventory/operations/moves.service';
import { DispatchService } from '../../outbound/dispatch.service';
import { PackingService } from '../../outbound/packing.service';
import { PickingService } from '../../outbound/picking.service';
import { FloorDeviceCtx, FloorSessionCtx } from '../floor-context';
import { FLOOR_EVENT_KINDS, FloorEventDto } from './floor-work.dto';
import { EVENT_PERMISSION, FloorSyncService, storedPayload, taskIdOf } from './floor-sync.service';
import { FloorWorkService, TASK_PERMISSION } from './floor-work.service';

const ORDER = '0a000000-0000-4000-8000-0000000000a1';
const PKG = '0b000000-0000-4000-8000-0000000000b1';
const MF = '0c000000-0000-4000-8000-0000000000c1';
const FILE = '0d000000-0000-4000-8000-0000000000d1';
const AT = '2026-12-01T10:00:00.000Z';

const device: FloorDeviceCtx = {
  deviceId: 'dev-1',
  organisationId: 'org-1',
  locationId: 'loc-1',
  stationId: '0e000000-0000-4000-8000-0000000000e1',
  label: 'PACK-01',
  tokenExpiresAt: new Date('2027-03-01'),
  presentedTokenHash: 'x',
};

function sessionWith(permissions: WmsPermission[]): FloorSessionCtx {
  return {
    sessionId: 's1',
    userId: 'u1',
    expiresAt: new Date('2099-01-01'),
    actor: {
      userId: 'u1',
      employeeCode: 'pack',
      displayName: 'Packer',
      organisationId: 'org-1',
      roles: ['floor'],
      permissions,
      locationIds: ['loc-1'],
    },
  };
}

let seq = 0;
const ev = (
  kind: FloorEventDto['kind'],
  payload: Record<string, unknown>,
  task: { kind: 'pack' | 'dispatch'; id: string } = { kind: 'pack', id: ORDER },
): FloorEventDto => ({
  clientEventId: `01JFLOORPACK${String(seq++).padStart(4, '0')}`.padEnd(26, '0'),
  kind,
  occurredAt: AT,
  taskKind: task.kind,
  taskId: task.id,
  payload,
});

/** FloorSyncService with an in-memory floor_events table and mocked packing / dispatch. */
function harness(
  permissions: WmsPermission[] = ['wms.read', 'wms.packing.execute', 'wms.dispatch.scan'],
) {
  const stored = new Map<string, { result: string; error: string | null; response: unknown }>();
  const payloads = new Map<string, unknown>();
  const dataSource = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM wms.floor_events WHERE')) {
        const row = stored.get(String(params[1]));
        return row ? [row] : [];
      }
      if (sql.includes('FROM wms.packages WHERE organisation_id = $1 AND client_event_id = $2'))
        return String(params[1]).startsWith('01JFLOORPACK0000') ? [{ id: PKG }] : [];
      if (sql.includes('INSERT INTO wms.floor_events')) {
        payloads.set(String(params[2]), JSON.parse(String(params[8])));
        stored.set(String(params[2]), {
          result: String(params[10]),
          error: (params[11] as string | null) ?? null,
          response: JSON.parse(String(params[12])),
        });
      }
      return [];
    }),
  } as unknown as DataSource;
  const packing = {
    create: jest.fn().mockResolvedValue({ id: PKG, status: 'open' }),
    addItem: jest.fn().mockResolvedValue({ package: { id: PKG }, added: [], warnings: [] }),
    setBox: jest.fn().mockResolvedValue({ id: PKG }),
    weigh: jest.fn().mockResolvedValue({ id: PKG, weightStatus: 'out_of_tolerance' }),
    addPhoto: jest.fn().mockResolvedValue({ id: PKG }),
    close: jest.fn().mockResolvedValue({ package: { id: PKG }, orderPacked: true }),
  };
  const dispatch = {
    scan: jest.fn().mockResolvedValue({ duplicate: false, manifestId: MF }),
    signature: jest.fn().mockResolvedValue({ dispatchedPackages: 1 }),
  };
  const work = { releaseFinished: jest.fn(), tasks: jest.fn().mockResolvedValue([]) };
  const service = new FloorSyncService(
    dataSource,
    work as unknown as FloorWorkService,
    {} as GrnsService,
    {} as QcService,
    {} as PutawayService,
    {} as MovesService,
    {} as PickingService,
    packing as unknown as PackingService,
    dispatch as unknown as DispatchService,
    {} as CountsService,
    {} as ReturnsService,
  );
  const session = sessionWith(permissions);
  return {
    packing,
    dispatch,
    payloads,
    sync: (events: FloorEventDto[]) => service.sync(device, session, { events }),
  };
}

describe('floor pack and dispatch events (P8-FL-01)', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('gives pack events wms.packing.execute and dispatch events wms.dispatch.scan', () => {
    for (const kind of FLOOR_EVENT_KINDS.filter((k) => k.startsWith('pack.')))
      expect(EVENT_PERMISSION[kind]).toBe('wms.packing.execute');
    for (const kind of FLOOR_EVENT_KINDS.filter((k) => k.startsWith('dispatch.')))
      expect(EVENT_PERMISSION[kind]).toBe('wms.dispatch.scan');
    expect(TASK_PERMISSION.pack).toBe('wms.packing.execute');
    expect(TASK_PERMISSION.dispatch).toBe('wms.dispatch.scan');
  });

  it('needs the right task kind and id', () => {
    expect(taskIdOf({ taskKind: 'pack', taskId: ORDER }, 'pack', 'the order')).toBe(ORDER);
    expect(() => taskIdOf({ taskKind: 'pick', taskId: ORDER }, 'pack', 'the order')).toThrow(
      /taskKind "pack"/,
    );
    expect(() => taskIdOf({ taskKind: 'dispatch' }, 'dispatch', 'the manifest')).toThrow(
      /manifest/,
    );
  });

  it('runs an offline pack: start, items by packageClientEventId, box, weight, photo, close', async () => {
    const { packing, sync } = harness();
    const start = ev('pack.start', { boxPresetId: FILE });
    const events = [
      start,
      ev('pack.item', { packageClientEventId: start.clientEventId, barcode: '8901', qty: 2 }),
      ev('pack.box', { packageId: PKG, lengthMm: 300, widthMm: 200, heightMm: 100 }),
      ev('pack.weight', { packageId: PKG, weightG: 950, source: 'scale' }),
      ev('pack.photo', { packageId: PKG, fileId: FILE }),
      ev('pack.close', { packageId: PKG, awb: 'DEL000000001' }),
    ];
    const res = await sync(events);
    expect(res.results.map((r) => r.result)).toEqual(Array(6).fill('applied'));
    expect(packing.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orderId: ORDER,
        boxPresetId: FILE,
        stationId: device.stationId,
        clientEventId: start.clientEventId,
      }),
    );
    expect(packing.addItem).toHaveBeenCalledWith(
      expect.anything(),
      PKG,
      expect.objectContaining({ barcode: '8901', qty: 2, clientEventId: events[1].clientEventId }),
    );
    expect(packing.weigh.mock.calls[0][2]).toMatchObject({ weightG: 950, source: 'scale' });
    // An out-of-tolerance weight is applied but warns: printing needs a supervisor.
    expect(res.results[3].warning).toMatch(/WEIGHT_OUT_OF_TOLERANCE/);
    expect(packing.addPhoto).toHaveBeenCalledWith(expect.anything(), PKG, FILE);
    expect(packing.close.mock.calls[0][2]).toMatchObject({
      awb: 'DEL000000001',
      clientEventId: events[5].clientEventId,
    });
  });

  it('rejects a pack event whose package never opened on the server', async () => {
    const { packing, sync } = harness();
    const res = await sync([
      ev('pack.item', { packageClientEventId: '01JNEVEROPENED0000000000AA', barcode: 'X' }),
    ]);
    expect(res.results[0]).toMatchObject({ result: 'rejected' });
    expect(res.results[0].error).toMatch(/not opened on the server/);
    expect(packing.addItem).not.toHaveBeenCalled();
  });

  it('refuses pack events from a role without packing', async () => {
    const { packing, sync } = harness(['wms.read', 'wms.dispatch.scan']);
    const res = await sync([ev('pack.start', {})]);
    expect(res.results[0]).toMatchObject({ result: 'rejected' });
    expect(packing.create).not.toHaveBeenCalled();
  });

  it('scans AWBs onto the manifest and records the courier signature', async () => {
    const { dispatch, sync } = harness();
    const task = { kind: 'dispatch' as const, id: MF };
    const res = await sync([
      ev('dispatch.scan', { code: 'DEL000000001' }, task),
      ev('dispatch.signature', { courierRepName: 'Ravi', signatureFileId: FILE }, task),
    ]);
    expect(res.results.map((r) => r.result)).toEqual(['applied', 'applied']);
    expect(dispatch.scan).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ manifestId: MF, code: 'DEL000000001' }),
      'dev-1',
    );
    expect(dispatch.signature).toHaveBeenCalledWith(
      expect.anything(),
      MF,
      expect.objectContaining({ courierRepName: 'Ravi', signatureFileId: FILE }),
      'dev-1',
    );
  });

  it('never stores image data in floor_events', () => {
    expect(storedPayload({ fileId: FILE, dataUrl: 'x'.repeat(5000) })).toEqual({
      fileId: FILE,
      dataUrl: '[5000 characters omitted]',
    });
  });
});
