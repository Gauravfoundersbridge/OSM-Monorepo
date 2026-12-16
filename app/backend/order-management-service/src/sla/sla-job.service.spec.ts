import { DataSource } from 'typeorm';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { queuesFor } from '../outbox/outbox-routing';
import { SlaJobService } from './sla-job.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const DUE = new Date('2026-12-14T08:30:00Z');

/** In-memory stand-in for the breach table, driven by the SQL the job sends. */
function setup(dueRows: Record<string, unknown>[]) {
  const breaches: {
    id: string;
    order_id: string;
    shipment_id: string | null;
    kind: string;
    resolved: boolean;
  }[] = [];
  const insert = jest.fn(async () => ({}));
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('pg_try_advisory_xact_lock')) return [{ ok: true }];
    if (sql.includes("'confirm' AS kind")) return dueRows;
    if (sql.includes("s.status = 'ndr'")) return [];
    if (sql.startsWith('SELECT id, order_id, shipment_id, kind FROM sla_breaches'))
      return breaches.filter((b) => !b.resolved);
    if (sql.includes('INSERT INTO sla_breaches')) {
      const rows = JSON.parse(params[0] as string) as Record<string, string | null>[];
      return rows
        .map((r, i) => {
          const id = `b${breaches.length + i + 1}`;
          return {
            id,
            organisation_id: r.org,
            order_id: r.order_id,
            shipment_id: r.shipment_id,
            kind: r.kind,
            due_at: r.due_at,
          };
        })
        .map((row) => {
          breaches.push({
            id: row.id,
            order_id: row.order_id as string,
            shipment_id: row.shipment_id,
            kind: row.kind as string,
            resolved: false,
          });
          return row;
        });
    }
    if (sql.includes('UPDATE sla_breaches SET resolved_at')) {
      for (const b of breaches) if ((params[0] as string[]).includes(b.id)) b.resolved = true;
      return [];
    }
    return [];
  });
  const manager = { query, insert };
  const dataSource = {
    transaction: jest.fn(async (work: (m: unknown) => unknown) => work(manager)),
  };
  const job = new SlaJobService(dataSource as unknown as DataSource);
  return { job, query, insert, breaches };
}

const due = (orderId: string, kind: string) => ({
  organisation_id: ORG,
  order_id: orderId,
  shipment_id: null,
  kind,
  due_at: DUE,
});

describe('SlaJobService', () => {
  it('opens breaches once, emits oms.sla.breached, and a second run changes nothing', async () => {
    const { job, insert, breaches } = setup([due('o1', 'confirm'), due('o2', 'ship')]);
    const first = await job.run(ORG, new Date('2026-12-14T10:00:00Z'));
    expect(first).toEqual({ skipped: false, due: 2, opened: 2, closed: 0 });
    expect(breaches).toHaveLength(2);
    const events = (insert.mock.calls as unknown as [unknown, Record<string, unknown>][])
      .filter(([target]) => target === OutboxEvent)
      .map(([, row]) => row);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      organisationId: ORG,
      eventType: 'oms.sla.breached',
      aggregateId: 'o1',
      payload: { orderId: 'o1', shipmentId: null, kind: 'confirm', dueAt: DUE.toISOString() },
    });

    const second = await job.run(ORG, new Date('2026-12-14T10:05:00Z'));
    expect(second).toEqual({ skipped: false, due: 2, opened: 0, closed: 0 });
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it('closes a breach when the order is no longer overdue and clears the flag', async () => {
    const rows = [due('o1', 'confirm')];
    const { job, query, breaches } = setup(rows);
    await job.run(ORG);
    rows.length = 0; // the order got confirmed
    const result = await job.run(ORG);
    expect(result.closed).toBe(1);
    expect(breaches[0].resolved).toBe(true);
    const sqls = query.mock.calls.map(([sql]) => sql as string);
    expect(sqls.some((s) => s.includes('SET sla_breached = false'))).toBe(true);
  });

  it('skips when another instance holds the lock', async () => {
    const { job, query } = setup([due('o1', 'confirm')]);
    query.mockImplementationOnce(async () => [{ ok: false }]);
    expect(await job.run()).toEqual({ skipped: true, due: 0, opened: 0, closed: 0 });
  });

  it('routes oms.sla.breached to notifications and webhooks', () => {
    expect(queuesFor('oms.sla.breached').sort()).toEqual([
      'notifications.events',
      'webhooks.events',
    ]);
  });
});
