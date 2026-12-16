import { EntityManager } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { OutboxEvent } from './outbox-event.entity';

export interface NewOutboxEvent {
  organisationId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  requestId?: string | null;
}

/**
 * Queues an event inside the caller's transaction. Always pass the transaction's manager:
 * the event must commit or roll back together with the change it describes.
 */
export async function addOutboxEvent(manager: EntityManager, event: NewOutboxEvent): Promise<void> {
  await manager.insert(OutboxEvent, {
    ...event,
    requestId: event.requestId ?? null,
  } as QueryDeepPartialEntity<OutboxEvent>);
}
