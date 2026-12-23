import 'reflect-metadata';
import { WmsPermission } from '@oms/shared-types';
import { DataSource } from 'typeorm';
import { CountsService } from '../../counts/counts.service';
import { GrnsService } from '../../inbound/grns.service';
import { PutawayService } from '../../inbound/putaway.service';
import { QcService } from '../../inbound/qc.service';
import { MovesService } from '../../inventory/operations/moves.service';
import { DispatchService } from '../../outbound/dispatch.service';
import { PackingService } from '../../outbound/packing.service';
import { PickingService } from '../../outbound/picking.service';
import { ReturnsService } from '../../returns/returns.service';
import { AuditService } from '../../audit/audit.service';
import { FloorDeviceCtx, FloorSessionCtx } from '../floor-context';
import { FLOOR_TASK_KINDS, FloorEventDto } from './floor-work.dto';
import { EVENT_PERMISSION, FloorSyncService } from './floor-sync.service';
import { FloorWorkService, TASK_PERMISSION } from './floor-work.service';

const TASK = '0a000000-0000-4000-8000-0000000000a1';
const EXP = '0b000000-0000-4000-8000-0000000000b1';
const SKU = '0c000000-0000-4000-8000-0000000000c1';
const FILE = '0d000000-0000-4000-8000-0000000000d1';
const AT = '2026-12-01T10:00:00.000Z';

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
      employeeCode: 'count',
      displayName: 'Counter',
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
  task?: { kind: 'count' | 'return'; id: string },
): FloorEventDto => ({
  clientEventId: `01JFLOORP9${String(seq++).padStart(4, '0')}`.padEnd(26, '0'),
  kind,
  occurredAt: AT,
  ...(task ? { taskKind: task.kind, taskId: task.id } : {}),
  payload,
});

function harness(permissions: WmsPermission[]) {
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
  const counts = {
    submit: jest.fn().mockResolvedValue({
      id: TASK,
      locationId: 'loc-1',
      status: 'completed',
      lines: [{ status: 'recount' }, { status: 'match' }],
      expected: [],
    }),
  };
  const returns = {
    complete: jest.fn().mockResolvedValue({ id: 'rr-1', status: 'graded', items: [] }),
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
    {} as PackingService,
    {} as DispatchService,
    counts as unknown as CountsService,
    returns as unknown as ReturnsService,
  );
  return {
    counts,
    returns,
    sync: (events: FloorEventDto[]) => service.sync(device, sessionWith(permissions), { events }),
  };
}

describe('floor count and return events (P9-FL-01)', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('adds count and return task kinds and event permissions', () => {
    expect(FLOOR_TASK_KINDS).toEqual(expect.arrayContaining(['count', 'return']));
    expect(TASK_PERMISSION.count).toBe('wms.counts.execute');
    expect(TASK_PERMISSION.return).toBe('wms.returns.grade');
    expect(EVENT_PERMISSION['count.submit']).toBe('wms.counts.execute');
    expect(EVENT_PERMISSION['return.complete']).toBe('wms.returns.grade');
  });

  it('submits an offline count as of its occurredAt and warns about a recount', async () => {
    const h = harness(['wms.read', 'wms.counts.execute']);
    const e = ev(
      'count.submit',
      { lines: [{ skuId: SKU, countedQty: 7 }] },
      { kind: 'count', id: TASK },
    );
    const out = await h.sync([e]);
    expect(out.results[0]).toMatchObject({ result: 'applied' });
    expect(out.results[0].warning).toMatch(/^RECOUNT/);
    expect(h.counts.submit).toHaveBeenCalledWith(
      expect.anything(),
      TASK,
      expect.objectContaining({ occurredAt: AT, clientEventId: e.clientEventId }),
      { floor: true },
    );
    // Replays are answered from the first result.
    const again = await h.sync([e]);
    expect(again.results[0].result).toBe('duplicate');
    expect(h.counts.submit).toHaveBeenCalledTimes(1);
  });

  it('rejects a count without its task, and counts without permission', async () => {
    const h = harness(['wms.read', 'wms.counts.execute']);
    const out = await h.sync([ev('count.submit', { lines: [], emptyBin: true })]);
    expect(out.results[0]).toMatchObject({ result: 'rejected' });
    const denied = harness(['wms.read']);
    const res = await denied.sync([
      ev('count.submit', { lines: [], emptyBin: true }, { kind: 'count', id: TASK }),
    ]);
    expect(res.results[0].error).toMatch(/cannot send count.submit/);
  });

  it('completes a return in one event, the task naming the expected return', async () => {
    const h = harness(['wms.read', 'wms.returns.receive', 'wms.returns.grade']);
    const e = ev(
      'return.complete',
      { code: 'AWB1', items: [{ skuId: SKU, qty: 1, grade: 'C', photoFileIds: [FILE] }] },
      { kind: 'return', id: EXP },
    );
    const out = await h.sync([e]);
    expect(out.results[0]).toMatchObject({ result: 'applied' });
    expect(h.returns.complete).toHaveBeenCalledWith(
      expect.anything(),
      'loc-1',
      expect.objectContaining({ expectedReturnId: EXP, code: 'AWB1' }),
      e.clientEventId,
    );
  });

  it('refuses a return without the receive permission or with a bad grade', async () => {
    const gradeOnly = harness(['wms.read', 'wms.returns.grade']);
    const res = await gradeOnly.sync([
      ev('return.complete', { items: [{ skuId: SKU, qty: 1, grade: 'A' }] }),
    ]);
    expect(res.results[0].error).toMatch(/cannot receive returns/);
    const h = harness(['wms.read', 'wms.returns.receive', 'wms.returns.grade']);
    const bad = await h.sync([
      ev('return.complete', { items: [{ skuId: SKU, qty: 1, grade: 'Z' }] }),
    ]);
    expect(bad.results[0]).toMatchObject({ result: 'rejected' });
    expect(h.returns.complete).not.toHaveBeenCalled();
  });
});

describe('floor count tasks (P9-FL-01)', () => {
  it('claims a count task through CountsService and drops the claim if that fails', async () => {
    const queries: string[] = [];
    const m = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('INSERT INTO wms.floor_task_claims'))
          return [{ id: 'claim-1', claimed_at: new Date() }];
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
    const claim = jest
      .fn()
      .mockRejectedValueOnce(new Error('RECOUNT_SAME_USER: a different person must count it'))
      .mockResolvedValueOnce({});
    const service = new FloorWorkService(
      dataSource,
      {} as AuditService,
      {} as PickingService,
      {} as PackingService,
      { claim } as unknown as CountsService,
      {} as ReturnsService,
    );
    jest.spyOn(service, 'tasks').mockResolvedValue([
      {
        kind: 'count',
        id: TASK,
        ref: 'CT-BLR-1001',
        title: 'A-01-01-A-1',
        detail: 'blind · recount',
        qty: null,
        open: true,
        claimedBy: null,
        updatedAt: AT,
      },
    ]);
    const session = sessionWith(['wms.read', 'wms.counts.execute']);
    await expect(
      service.claim(device, session, { taskKind: 'count', taskId: TASK }),
    ).rejects.toThrow(/RECOUNT_SAME_USER/);
    expect(queries.some((q) => q.includes('UPDATE wms.floor_task_claims SET released_at'))).toBe(
      true,
    );
    await expect(
      service.claim(device, session, { taskKind: 'count', taskId: TASK }),
    ).resolves.toMatchObject({ claimed: true });
    expect(claim).toHaveBeenCalledTimes(2);
  });
});
