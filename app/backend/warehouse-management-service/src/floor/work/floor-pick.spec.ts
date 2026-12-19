import { CountsService } from '../../counts/counts.service';
import { ReturnsService } from '../../returns/returns.service';
import { WmsPermission } from '@oms/shared-types';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { GrnsService } from '../../inbound/grns.service';
import { PutawayService } from '../../inbound/putaway.service';
import { QcService } from '../../inbound/qc.service';
import { MovesService } from '../../inventory/operations/moves.service';
import { DispatchService } from '../../outbound/dispatch.service';
import { PackingService } from '../../outbound/packing.service';
import { PickingService } from '../../outbound/picking.service';
import { FloorDeviceCtx, FloorSessionCtx } from '../floor-context';
import { FLOOR_EVENT_KINDS, FloorEventDto } from './floor-work.dto';
import { EVENT_PERMISSION, FloorSyncService, picklistIdOf } from './floor-sync.service';
import { FloorWorkService, TASK_PERMISSION } from './floor-work.service';

const PL = '0a000000-0000-4000-8000-000000000001';
const LINE = '0b000000-0000-4000-8000-000000000001';
const BIN = '0c000000-0000-4000-8000-000000000001';
const SKU = '0d000000-0000-4000-8000-000000000001';
const AT = '2026-12-18T10:00:00.000Z';

const device: FloorDeviceCtx = {
  deviceId: 'dev-1',
  organisationId: 'org-1',
  locationId: 'loc-1',
  stationId: null,
  label: 'HH-01',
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
      employeeCode: 'asha',
      displayName: 'Asha',
      organisationId: 'org-1',
      roles: ['floor'],
      permissions,
      locationIds: ['loc-1'],
    },
  };
}

const ev = (
  id: string,
  kind: FloorEventDto['kind'],
  payload: Record<string, unknown>,
  at = AT,
): FloorEventDto => ({
  clientEventId: `01JFLOORPICK${id}`.padEnd(26, '0'),
  kind,
  occurredAt: at,
  taskKind: 'pick',
  taskId: PL,
  payload,
});

/** FloorSyncService with an in-memory floor_events table and a mocked PickingService. */
function harness(permissions: WmsPermission[] = ['wms.read', 'wms.picking.execute']) {
  const stored = new Map<string, { result: string; error: string | null; response: unknown }>();
  const dataSource = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM wms.floor_events WHERE')) {
        const row = stored.get(String(params[1]));
        return row ? [row] : [];
      }
      if (sql.includes('INSERT INTO wms.floor_events'))
        stored.set(String(params[2]), {
          result: String(params[10]),
          error: (params[11] as string | null) ?? null,
          response: JSON.parse(String(params[12])),
        });
      return [];
    }),
  } as unknown as DataSource;
  const picking = {
    setTotes: jest.fn().mockResolvedValue({ id: PL, toteCodes: ['T-01'] }),
    confirm: jest.fn().mockResolvedValue({ picklistId: PL, replayed: false, warnings: [] }),
    short: jest.fn().mockResolvedValue({ picklistId: PL, outcome: 'short', qtyShort: 2 }),
    skip: jest.fn().mockResolvedValue({ picklistId: PL, next: null }),
    next: jest.fn().mockResolvedValue({ picklistId: PL, status: 'completed', next: null }),
  };
  const work = { releaseFinished: jest.fn(), tasks: jest.fn().mockResolvedValue([]) };
  const service = new FloorSyncService(
    dataSource,
    work as unknown as FloorWorkService,
    {} as GrnsService,
    {} as QcService,
    {} as PutawayService,
    {} as MovesService,
    picking as unknown as PickingService,
    {} as PackingService,
    {} as DispatchService,
    {} as CountsService,
    {} as ReturnsService,
  );
  const session = sessionWith(permissions);
  return {
    picking,
    stored,
    sync: (events: FloorEventDto[]) => service.sync(device, session, { events }),
  };
}

describe('floor pick events (P7-FL-01)', () => {
  it('gives every floor event kind a permission, picks needing wms.picking.execute', () => {
    for (const kind of FLOOR_EVENT_KINDS) expect(EVENT_PERMISSION[kind]).toBeDefined();
    for (const kind of FLOOR_EVENT_KINDS.filter((k) => k.startsWith('pick.')))
      expect(EVENT_PERMISSION[kind]).toBe('wms.picking.execute');
    expect(TASK_PERMISSION.pick).toBe('wms.picking.execute');
  });

  it('needs taskKind "pick" and a pick list id', () => {
    expect(picklistIdOf({ taskKind: 'pick', taskId: PL })).toBe(PL);
    expect(() => picklistIdOf({ taskKind: 'putaway', taskId: PL })).toThrow(/taskKind "pick"/);
    expect(() => picklistIdOf({ taskKind: 'pick' })).toThrow(/pick list/);
  });

  it('applies totes, confirm, short, skip and complete through PickingService', async () => {
    const { picking, sync } = harness();
    const events = [
      ev('A', 'pick.totes', { toteCodes: ['T-01'] }),
      ev('B', 'pick.confirm', { lineId: LINE, binId: BIN, skuId: SKU, qty: 3, toteSlot: 1 }),
      ev('C', 'pick.short', { lineId: LINE, reasonCode: 'not_found', qty: 2, note: 'empty' }),
      ev('D', 'pick.skip', { lineId: LINE }),
      ev('E', 'pick.complete', { dropOffBinId: BIN }),
    ];
    const res = await sync(events);
    expect(res.results.map((r) => r.result)).toEqual([
      'applied',
      'applied',
      'applied',
      'applied',
      'applied',
    ]);
    expect(picking.setTotes).toHaveBeenCalledWith(expect.anything(), PL, { toteCodes: ['T-01'] });
    const [, id, confirm] = picking.confirm.mock.calls[0];
    expect(id).toBe(PL);
    expect(confirm).toMatchObject({
      lineId: LINE,
      binId: BIN,
      skuId: SKU,
      qty: 3,
      toteSlot: 1,
      clientEventId: events[1].clientEventId,
      occurredAt: AT,
    });
    expect(picking.short).toHaveBeenCalledWith(
      expect.anything(),
      PL,
      LINE,
      expect.objectContaining({
        reasonCode: 'not_found',
        qty: 2,
        note: 'empty',
        clientEventId: events[2].clientEventId,
      }),
    );
    expect(picking.skip).toHaveBeenCalledWith(expect.anything(), PL, LINE);
    expect(picking.next).toHaveBeenCalledWith(expect.anything(), PL);
  });

  it('answers a replayed pick from the first result without picking twice', async () => {
    const { picking, sync } = harness();
    const confirm = ev('B', 'pick.confirm', {
      lineId: LINE,
      binCode: 'A-01',
      barcode: 'X',
      qty: 1,
    });
    await sync([confirm]);
    const again = await sync([confirm]);
    expect(again.results[0]).toMatchObject({
      result: 'duplicate',
      response: { firstResult: 'applied' },
    });
    expect(picking.confirm).toHaveBeenCalledTimes(1);
  });

  it('rejects a wrong-bin scan with the reason and keeps going', async () => {
    const { picking, sync } = harness();
    picking.confirm.mockRejectedValueOnce(
      new WmsError('WRONG_BIN', 'Pick TEA from A-01, not B-02'),
    );
    const res = await sync([
      ev('B', 'pick.confirm', { lineId: LINE, binCode: 'B-02', skuId: SKU, qty: 1 }),
      ev('D', 'pick.skip', { lineId: LINE }, '2026-12-18T10:01:00.000Z'),
    ]);
    expect(res.results[0]).toMatchObject({
      result: 'rejected',
      error: 'WRONG_BIN: Pick TEA from A-01, not B-02',
    });
    expect(res.results[1].result).toBe('applied');
  });

  it('passes batch-swap warnings back to the device', async () => {
    const { picking, sync } = harness();
    picking.confirm.mockResolvedValueOnce({
      picklistId: PL,
      warnings: ['WRONG_BATCH: picked batch B2 instead of the allocated one'],
    });
    const res = await sync([
      ev('B', 'pick.confirm', { lineId: LINE, binId: BIN, skuId: SKU, qty: 1 }),
    ]);
    expect(res.results[0]).toMatchObject({
      result: 'applied',
      warning: 'WRONG_BATCH: picked batch B2 instead of the allocated one',
    });
  });

  it('refuses completion while units are still open, a short without a reason, and pickers without permission', async () => {
    const { picking, sync } = harness();
    picking.next.mockResolvedValueOnce({
      picklistId: PL,
      status: 'in_progress',
      next: { binId: BIN, binCode: 'A-01', lineIds: [LINE], remaining: 4 },
    });
    const res = await sync([
      ev('E', 'pick.complete', {}),
      ev('C', 'pick.short', { lineId: LINE }, '2026-12-18T10:01:00.000Z'),
    ]);
    expect(res.results[0].error).toBe('INVALID_STATUS: 4 unit(s) are still open in A-01');
    expect(res.results[1].result).toBe('rejected');
    expect(picking.short).not.toHaveBeenCalled();

    const noPerm = harness(['wms.read']);
    const refused = await noPerm.sync([ev('D', 'pick.skip', { lineId: LINE })]);
    expect(refused.results[0]).toMatchObject({
      result: 'rejected',
      error: 'Your role cannot send pick.skip events',
    });
  });
});

describe('floor pick claims (P7-FL-01)', () => {
  function workHarness(assign: jest.Mock) {
    const queries: string[] = [];
    const m = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('INSERT INTO wms.floor_task_claims'))
          return [{ id: 'claim-1', claimed_at: new Date(AT) }];
        return [];
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (fn: (mgr: typeof m) => unknown) => fn(m)),
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('UPDATE wms.floor_task_claims')) return [[{ id: 'claim-1' }], 1];
        return [];
      }),
    } as unknown as DataSource;
    const service = new FloorWorkService(
      dataSource,
      {} as AuditService,
      {
        assign,
      } as unknown as PickingService,
      {} as PackingService,
      {} as CountsService,
      {} as ReturnsService,
    );
    jest.spyOn(service, 'tasks').mockResolvedValue([
      {
        kind: 'pick',
        id: PL,
        ref: 'PL-BLR-1-1001',
        title: 'Cluster pick · 4 order(s)',
        detail: 'WV-BLR-1-1001 · 3 bin(s)',
        qty: 9,
        open: true,
        claimedBy: null,
        updatedAt: AT,
      },
    ]);
    return { service, queries };
  }

  it('assigns the pick list to whoever claims it', async () => {
    const assign = jest.fn().mockResolvedValue({ id: PL, assignedTo: 'u1' });
    const { service } = workHarness(assign);
    const session = sessionWith(['wms.read', 'wms.picking.execute']);
    await expect(
      service.claim(device, session, { taskKind: 'pick', taskId: PL }),
    ).resolves.toMatchObject({
      claimed: true,
    });
    expect(assign).toHaveBeenCalledWith(
      expect.objectContaining({ organisationId: 'org-1', actor: session.actor }),
      PL,
      {},
    );
  });

  it('drops the claim again when the list is already someone else’s', async () => {
    const assign = jest
      .fn()
      .mockRejectedValue(new WmsError('TASK_CLAIMED', 'Pick list PL-1 is already taken'));
    const { service, queries } = workHarness(assign);
    const session = sessionWith(['wms.read', 'wms.picking.execute']);
    await expect(service.claim(device, session, { taskKind: 'pick', taskId: PL })).rejects.toThrow(
      'TASK_CLAIMED',
    );
    expect(queries.some((q) => q.includes('UPDATE wms.floor_task_claims SET released_at'))).toBe(
      true,
    );
  });

  it('refuses pick lists to people who cannot pick', async () => {
    const { service } = workHarness(jest.fn());
    await expect(
      service.claim(device, sessionWith(['wms.read']), { taskKind: 'pick', taskId: PL }),
    ).rejects.toThrow('Your role cannot take pick tasks');
  });
});
