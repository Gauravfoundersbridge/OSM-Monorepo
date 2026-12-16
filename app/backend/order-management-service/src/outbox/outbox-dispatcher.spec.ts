import { DataSource, EntityManager } from 'typeorm';
import { Queue } from 'bull';
import {
  OUTBOX_BATCH_SIZE,
  OUTBOX_MAX_ATTEMPTS,
  OutboxDispatcher,
  OutboxRow,
  backoffSeconds,
  toEnvelope,
} from './outbox-dispatcher';
import { OUTBOX_QUEUES, queuesFor } from './outbox-routing';

const ORG = '11111111-1111-4111-8111-111111111111';

function row(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    organisation_id: ORG,
    event_type: 'oms.order.cancelled',
    aggregate_type: 'order',
    aggregate_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    payload: { orderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', reason: 'customer_request' },
    request_id: 'req-1',
    occurred_at: new Date('2026-12-10T10:00:00.000Z'),
    attempts: 0,
    ...overrides,
  };
}

function setup(rows: OutboxRow[], failingQueue?: string) {
  const sql: { text: string; params: unknown[] }[] = [];
  const manager = {
    query: jest.fn(async (text: string, params: unknown[] = []) => {
      sql.push({ text: text.replace(/\s+/g, ' ').trim(), params });
      return text.includes('SELECT') ? rows : [];
    }),
  } as unknown as EntityManager;
  const dataSource = {
    transaction: jest.fn((fn: (m: EntityManager) => Promise<unknown>) => fn(manager)),
  } as unknown as DataSource;
  const queues: Record<string, Queue> = {};
  const added: { queue: string; name: string; data: unknown; opts: unknown }[] = [];
  for (const name of Object.values(OUTBOX_QUEUES))
    queues[name] = {
      add: jest.fn(async (jobName: string, data: unknown, opts: unknown) => {
        if (name === failingQueue) throw new Error('redis unavailable');
        added.push({ queue: name, name: jobName, data, opts });
      }),
    } as unknown as Queue;
  const dispatcher = new OutboxDispatcher(dataSource, queues, false);
  const updates = () => sql.filter((s) => s.text.startsWith('UPDATE'));
  return { dispatcher, sql, added, updates };
}

describe('outbox routing (§12 consumers)', () => {
  it('sends cancellations to WMS, Books and webhooks', () => {
    expect(queuesFor('oms.order.cancelled').sort()).toEqual(
      ['books.events', 'webhooks.events', 'wms.events'].sort(),
    );
  });

  it('does not send order creation to WMS (nothing to do until allocated)', () => {
    expect(queuesFor('oms.order.created')).not.toContain('wms.events');
    expect(queuesFor('oms.order.created')).toEqual(
      expect.arrayContaining(['books.events', 'recon.events', 'webhooks.events']),
    );
  });

  it('matches shipment events by prefix and includes notifications', () => {
    expect(queuesFor('oms.shipment.delivered')).toEqual(
      expect.arrayContaining([
        'books.events',
        'recon.events',
        'wms.events',
        'notifications.events',
      ]),
    );
  });

  it('sends events with no module consumer to webhooks only', () => {
    expect(queuesFor('oms.allocation.decided')).toEqual(['webhooks.events']);
    expect(queuesFor('oms.something.new')).toEqual(['webhooks.events']);
  });
});

describe('toEnvelope', () => {
  it('wraps the row in the event envelope', () => {
    expect(toEnvelope(row())).toEqual({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      type: 'oms.order.cancelled',
      version: 1,
      occurredAt: '2026-12-10T10:00:00.000Z',
      organisationId: ORG,
      source: 'order-management-service',
      aggregate: { type: 'order', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
      requestId: 'req-1',
      data: { orderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', reason: 'customer_request' },
    });
  });
});

describe('OutboxDispatcher', () => {
  it('locks a batch of pending rows with SKIP LOCKED', async () => {
    const { dispatcher, sql } = setup([]);
    await dispatcher.dispatchBatch();
    expect(sql[0].text).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql[0].text).toContain('"published_at" IS NULL AND "dead_at" IS NULL');
    expect(sql[0].params).toEqual([OUTBOX_BATCH_SIZE]);
  });

  it('adds one job per subscriber queue with the event id as job id, then marks it published', async () => {
    const { dispatcher, added, updates } = setup([row()]);
    expect(await dispatcher.dispatchBatch()).toBe(1);
    expect(added.map((a) => a.queue).sort()).toEqual(
      ['books.events', 'webhooks.events', 'wms.events'].sort(),
    );
    for (const job of added) {
      expect(job.name).toBe('oms.order.cancelled');
      expect(job.opts).toMatchObject({ jobId: row().id });
      expect(job.data).toMatchObject({ id: row().id, organisationId: ORG });
    }
    expect(updates()).toHaveLength(1);
    expect(updates()[0].text).toContain('"published_at" = now()');
    expect(updates()[0].params).toEqual([row().id]);
  });

  it('records the error and schedules a retry with backoff when a queue fails', async () => {
    const { dispatcher, updates } = setup([row({ attempts: 2 })], 'books.events');
    await dispatcher.dispatchBatch();
    const [update] = updates();
    expect(update.text).not.toContain('"published_at" = now()');
    expect(update.params).toEqual([row().id, 3, 'redis unavailable', false, backoffSeconds(3)]);
  });

  it('dead-letters a row on its tenth failed attempt', async () => {
    const { dispatcher, updates } = setup(
      [row({ attempts: OUTBOX_MAX_ATTEMPTS - 1 })],
      'webhooks.events',
    );
    await dispatcher.dispatchBatch();
    expect(updates()[0].params[1]).toBe(OUTBOX_MAX_ATTEMPTS);
    expect(updates()[0].params[3]).toBe(true);
  });

  it('keeps publishing the rest of the batch after one row fails', async () => {
    const good = row({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      event_type: 'oms.order.allocated',
    });
    const { dispatcher, updates } = setup([row(), good], 'books.events');
    await dispatcher.dispatchBatch();
    expect(updates()).toHaveLength(2);
    expect(updates()[1].text).toContain('"published_at" = now()');
  });

  it('caps the backoff at five minutes', () => {
    expect(backoffSeconds(1)).toBe(2);
    expect(backoffSeconds(9)).toBe(300);
  });

  it('does not start polling when disabled', () => {
    const spy = jest.spyOn(global, 'setInterval');
    setup([]).dispatcher.onModuleInit();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('does not overlap ticks and swallows database errors', async () => {
    const { dispatcher } = setup([]);
    const batch = jest
      .spyOn(dispatcher, 'dispatchBatch')
      .mockRejectedValueOnce(new Error('relation "outbox_events" does not exist'));
    await expect(Promise.all([dispatcher.tick(), dispatcher.tick()])).resolves.toBeDefined();
    expect(batch).toHaveBeenCalledTimes(1);
  });
});
