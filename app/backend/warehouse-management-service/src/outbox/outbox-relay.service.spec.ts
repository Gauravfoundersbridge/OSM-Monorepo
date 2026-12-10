import { ConfigService } from '@nestjs/config';
import { Queue } from 'bull';
import { DataSource, EntityManager } from 'typeorm';
import { OutboxEvent } from './entities/outbox-event.entity';
import { OutboxRelayService, toEnvelope } from './outbox-relay.service';

function event(id: string, attempts = 0): OutboxEvent {
  return {
    id,
    organisationId: '00000000-0000-4000-8000-000000000001',
    eventType: 'wms.system.ping',
    aggregateKind: 'system',
    aggregateId: 'wms',
    payload: { n: 1 },
    occurredAt: new Date('2026-12-10T00:00:00Z'),
    publishedAt: null,
    attempts,
    lastError: null,
    createdAt: new Date(),
  };
}

function setup(rows: OutboxEvent[], add: jest.Mock) {
  const update = jest.fn();
  const builder = {
    where: () => builder,
    orderBy: () => builder,
    limit: () => builder,
    setLock: () => builder,
    setOnLocked: () => builder,
    getMany: async () => rows,
  };
  const manager = {
    getRepository: () => ({ createQueryBuilder: () => builder }),
    update,
  } as unknown as EntityManager;
  const dataSource = {
    transaction: (work: (m: EntityManager) => Promise<number>) => work(manager),
  } as unknown as DataSource;
  const config = { getOrThrow: () => ({ outboxRelayIntervalMs: 0 }) } as unknown as ConfigService;
  const relay = new OutboxRelayService(dataSource, config, { add } as unknown as Queue);
  return { relay, update };
}

describe('OutboxRelayService', () => {
  it('maps rows to the shared event envelope', () => {
    expect(toEnvelope(event('e1'))).toEqual({
      eventId: 'e1',
      eventType: 'wms.system.ping',
      organisationId: '00000000-0000-4000-8000-000000000001',
      aggregateKind: 'system',
      aggregateId: 'wms',
      occurredAt: '2026-12-10T00:00:00.000Z',
      payload: { n: 1 },
    });
  });

  it('publishes each row with its event id as the job id and marks it published', async () => {
    const add = jest.fn().mockResolvedValue({});
    const { relay, update } = setup([event('e1'), event('e2')], add);
    await expect(relay.drainOnce()).resolves.toBe(2);
    expect(add).toHaveBeenCalledWith(
      'wms.system.ping',
      expect.objectContaining({ eventId: 'e1' }),
      expect.objectContaining({ jobId: 'e1' }),
    );
    expect(update).toHaveBeenCalledWith(
      OutboxEvent,
      'e1',
      expect.objectContaining({ attempts: 1, lastError: null }),
    );
  });

  it('records the error and leaves the row unpublished when the queue fails', async () => {
    const add = jest.fn().mockRejectedValue(new Error('redis down'));
    const { relay, update } = setup([event('e1', 2)], add);
    await expect(relay.drainOnce()).resolves.toBe(0);
    expect(update).toHaveBeenCalledWith(OutboxEvent, 'e1', {
      attempts: 3,
      lastError: 'redis down',
    });
  });
});
