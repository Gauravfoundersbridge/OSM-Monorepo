import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Ctx } from '../common/request-context';
import { InventoryQueryService, OUTBOUND_STAGES, outboundStages } from './inventory-query.service';

const ORG = '00000000-0000-4000-8000-000000000001';
const BLR = '00000000-0000-4000-8000-0000000000b1';
const DEL = '00000000-0000-4000-8000-0000000000d1';

const ctx = (locationIds: string[] | null): Ctx => ({
  organisationId: ORG,
  actor: {
    userId: 'u1',
    employeeCode: 'pick.blr1',
    displayName: 'Picker',
    organisationId: ORG,
    roles: ['floor'],
    permissions: ['wms.read'],
    locationIds,
  },
});

/** Answers each dashboard query by what it selects; records the parameters it was given. */
function harness() {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes('FROM wms.outbound_orders WHERE') && sql.includes('GROUP BY status'))
      return [
        {
          stage: 'picking',
          orders: 4,
          units: 9,
          pastCutoff: 1,
          dueSoon: 2,
          nextCutoffAt: '2026-12-18T12:00:00Z',
        },
        { stage: 'ready', orders: 16, units: 30, pastCutoff: 3, dueSoon: 5, nextCutoffAt: null },
      ];
    if (sql.includes('"draftWaves"'))
      return [
        {
          draftWaves: 1,
          openPicklists: 3,
          unassignedPicklists: 1,
          shortLinesToday: 2,
          shortUnitsToday: 3,
          openShortCounts: 1,
          ordersWithShort: 1,
          flaggedOrders: 0,
        },
      ];
    if (sql.includes('"openPackages"'))
      return [
        {
          openPackages: 2,
          packedToday: 5,
          awaitingManifest: 4,
          unpackRequired: 1,
          putBackOrders: 1,
          weightOverridesToday: 1,
          flaggedSkuWeights: 0,
        },
      ];
    if (sql.includes('"openManifests"'))
      return [
        {
          openManifests: 1,
          awaitingSignature: 0,
          dispatchedPackagesToday: 7,
          dispatchedOrdersToday: 6,
          exceptions: 1,
        },
      ];
    if (sql.includes('putaway_tasks t JOIN')) return [{ tasks: 0, units: 0, oldest: null }];
    if (sql.includes("l.kind = 'in_transit'")) return [{ qty: 0 }];
    if (sql.includes('EXPIRY') || sql.includes('GROUP BY 1')) return [];
    if (sql.includes('LIMIT 10')) return [];
    return [{ inTransit: 0 }];
  });
  const service = new InventoryQueryService({ query } as unknown as DataSource);
  return { service, calls };
}

describe('dashboard summary: outbound block (P7)', () => {
  it('lists every outbound stage once, in flow order, zero-filled', () => {
    const rows = outboundStages([
      { stage: 'picked', orders: 2, units: 3 },
      { stage: 'ready', orders: 5, units: 7, pastCutoff: 1, nextCutoffAt: '2026-12-18T10:00:00Z' },
    ]);
    expect(rows.map((r) => r.stage)).toEqual([...OUTBOUND_STAGES]);
    expect(rows[0]).toEqual({
      stage: 'ready',
      orders: 5,
      units: 7,
      pastCutoff: 1,
      dueSoon: 0,
      nextCutoffAt: '2026-12-18T10:00:00.000Z',
    });
    expect(rows.find((r) => r.stage === 'waved')).toEqual({
      stage: 'waved',
      orders: 0,
      units: 0,
      pastCutoff: 0,
      dueSoon: 0,
      nextCutoffAt: null,
    });
  });

  it('returns stages, pick work and short picks, with no cost fields', async () => {
    const { service } = harness();
    const d = await service.dashboard(ctx(null));
    expect(d.outbound.stages).toHaveLength(OUTBOUND_STAGES.length);
    expect(d.outbound.stages[0]).toMatchObject({ stage: 'ready', orders: 16, pastCutoff: 3 });
    expect(d.outbound.stages[2]).toMatchObject({ stage: 'picking', orders: 4, dueSoon: 2 });
    expect(d.outbound).toMatchObject({
      draftWaves: 1,
      openPicklists: 3,
      unassignedPicklists: 1,
      shortLinesToday: 2,
      shortUnitsToday: 3,
      openShortCounts: 1,
      ordersWithShort: 1,
      flaggedOrders: 0,
    });
    expect(JSON.stringify(d.outbound)).not.toMatch(/paise|cost|value/i);
  });

  it('adds packing and dispatch figures (P8)', async () => {
    const { service } = harness();
    const d = await service.dashboard(ctx(null));
    expect(d.outbound.packing).toMatchObject({
      openPackages: 2,
      unpackRequired: 1,
      putBackOrders: 1,
    });
    expect(d.outbound.dispatch).toMatchObject({
      openManifests: 1,
      dispatchedPackagesToday: 7,
      exceptions: 1,
    });
  });

  it('scopes the outbound queries to the caller locations, like the other blocks', async () => {
    const { service, calls } = harness();
    await service.dashboard(ctx([BLR]));
    const outbound = calls.filter(
      (c) =>
        (c.sql.includes('outbound_orders') || c.sql.includes('picklists')) &&
        !c.sql.includes('wms.packages'),
    );
    expect(outbound).toHaveLength(2);
    for (const c of outbound) expect(c.params.slice(0, 3)).toEqual([ORG, [BLR], OUTBOUND_STAGES]);
    const p8 = calls.filter(
      (c) => c.sql.includes('wms.packages') || c.sql.includes('wms.manifests'),
    );
    expect(p8).toHaveLength(2);
    for (const c of p8) expect(c.params).toEqual([ORG, [BLR]]);

    const narrowed = harness();
    await narrowed.service.dashboard(ctx(null), DEL);
    for (const c of narrowed.calls.filter((x) => x.sql.includes('outbound_orders')))
      expect(c.params[1]).toEqual([DEL]);
    await expect(harness().service.dashboard(ctx([BLR]), DEL)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
