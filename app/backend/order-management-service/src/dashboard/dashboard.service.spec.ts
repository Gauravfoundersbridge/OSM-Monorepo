import 'reflect-metadata';
import { DashboardService } from './dashboard.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const LOC = '987b4945-2e3d-4ef1-9a45-672948045d65';

/** Answers each dashboard query with a plausible row by matching its SQL. */
function fakeDataSource(opts: { channelTables?: boolean } = {}) {
  const calls: [string, unknown[]][] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push([sql, params]);
    if (sql.includes('to_regclass'))
      return [{ connections: !!opts.channelTables, runs: !!opts.channelTables }];
    if (sql.includes('FROM channel_connections'))
      return [
        {
          row: {
            id: 'c1',
            provider: 'shopify',
            name: 'Store',
            status: 'active',
            health: 'ok',
            last_sync_at: null,
          },
        },
      ];
    if (sql.includes('FROM channel_sync_runs'))
      return [
        // Real columns: the query keeps runs with failed > 0 only.
        { row: { connection_id: 'c1', failed: 1 } },
      ];
    if (sql.includes('AS received'))
      return [
        {
          received: 10,
          confirmed: 7,
          allocated: 5,
          packed: 3,
          shipped: 2,
          on_hold: 1,
          cancelled: 1,
        },
      ];
    if (sql.includes('FROM location_cutoffs'))
      return [
        {
          location_id: LOC,
          location_name: 'WH',
          courier_account_id: null,
          courier_label: null,
          cutoff_time: '16:00',
          days: [1],
          at_risk: 4,
        },
      ];
    if (sql.includes('FROM sla_breaches')) return [{ kind: 'ship', n: 3 }];
    if (sql.includes('FROM ndr_cases'))
      return [{ open: 5, '0_24h': 1, '24_48h': 1, '48_72h': 1, '72h_plus': 2 }];
    if (sql.includes('FROM returns')) return [{ pending_approval: 2, pending_receipt: 3 }];
    if (sql.includes('FROM refunds'))
      return [{ pending_approval: 1, processing: 1, failed: 0, pending_paise: '5000' }];
    if (sql.includes('awaiting_customer')) return [{ awaiting_customer: 2, desk_call: 1, held: 1 }];
    if (sql.includes('unnest(o.exceptions)')) return [{ kind: 'unmapped_sku', n: 4 }];
    if (sql.includes('FROM courier_accounts'))
      return [
        {
          id: 'a1',
          label: 'Delhivery',
          provider: 'delhivery',
          health: 'down',
          label_failures_today: 2,
          pickups_missed_7d: 1,
        },
      ];
    if (sql.includes('AS orders_today'))
      return [{ channel: 'shopify', orders_today: 6, unmapped: 1, sync_errors: 0 }];
    return [];
  });
  return { ds: { query } as never, calls };
}

describe('DashboardService', () => {
  it('builds every §7.6 card with a link per number', async () => {
    const { ds } = fakeDataSource();
    const d = await new DashboardService(ds).dashboard(ORG);
    expect(d.funnel.items.map((i) => [i.key, i.count])).toEqual([
      ['received', 10],
      ['confirmed', 7],
      ['allocated', 5],
      ['packed', 3],
      ['shipped', 2],
    ]);
    expect(d.funnel.items[1].link).toMatch(
      /^\/orders\/all\?from=\d{4}-\d{2}-\d{2}&to=.*&tab=confirmed$/,
    );
    expect(d.cutoffs[0]).toMatchObject({ courierLabel: 'Any courier', ordersAtRisk: 4 });
    expect(d.slaBreaches).toMatchObject({ open: 3, link: '/orders/sla?status=open' });
    expect(d.slaBreaches.byKind[0].link).toBe('/orders/sla?status=open&kind=ship');
    expect(d.ndr.byAge.map((b) => b.count)).toEqual([1, 1, 1, 2]);
    expect(d.ndr.byAge[3].link).toBe('/orders/ndr?ageBucket=72h_plus');
    expect(d.returns.pendingApproval).toEqual({ count: 2, link: '/orders/returns?tab=requested' });
    expect(d.refunds.pendingPaise).toBe(5000);
    expect(d.risk.awaitingCustomer.link).toBe('/orders/all?confirm=awaiting_customer');
    expect(d.couriers.labelFailuresToday.count).toBe(2);
    expect(d.couriers.pickupsMissed7d.link).toBe('/orders/shipments/pickups?tab=missed');
    expect(d.topExceptions[0]).toMatchObject({
      key: 'unmapped_sku',
      link: '/orders/exceptions?exception=unmapped_sku',
    });
    expect(d.channels).toMatchObject({ available: false, connections: [] });
    expect(d.channels.ordersToday[0]).toMatchObject({ key: 'shopify', count: 6 });
  });

  it('scopes every query to the organisation and binds filters', async () => {
    const { ds, calls } = fakeDataSource();
    await new DashboardService(ds).dashboard(ORG, { locationId: LOC, channel: "web' --" });
    for (const [sql, params] of calls) {
      if (sql.includes('to_regclass')) continue;
      expect(params[0]).toBe(ORG);
      expect(sql).toMatch(/organisation_id = \$1/);
      expect(sql).not.toContain("web' --");
    }
    const funnel = calls.find(([sql]) => sql.includes('AS received'))!;
    expect(funnel[1]).toEqual([ORG, LOC, "web' --"]);
  });

  it('keeps the channel filter on links', async () => {
    const { ds } = fakeDataSource();
    const d = await new DashboardService(ds).dashboard(ORG, { channel: 'shopify' });
    expect(d.risk.deskCall.link).toBe('/orders/all?channel=shopify&confirm=desk_call');
  });

  it('reads channel connections and 24 h failures once the tables exist', async () => {
    const { ds } = fakeDataSource({ channelTables: true });
    const d = await new DashboardService(ds).dashboard(ORG);
    expect(d.channels.available).toBe(true);
    expect(d.channels.connections[0]).toMatchObject({
      id: 'c1',
      provider: 'shopify',
      name: 'Store',
      failures24h: 1,
    });
  });

  it('rejects a malformed location id', async () => {
    const { ds } = fakeDataSource();
    await expect(new DashboardService(ds).dashboard(ORG, { locationId: 'x' })).rejects.toThrow(
      'UUID',
    );
  });
});
