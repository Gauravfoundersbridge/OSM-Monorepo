import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { WmsEventType } from '@oms/shared-types';
import { OutboxEvent } from './entities/outbox-event.entity';

export interface OutboxInput {
  organisationId: string;
  eventType: WmsEventType;
  aggregateKind: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt?: Date;
}

/**
 * Writes events into `wms.outbox_events` using the caller's transaction manager, so the event
 * exists if and only if the business change commits (task.md §9, P1-BE-05).
 */
@Injectable()
export class OutboxService {
  async enqueue(manager: EntityManager, input: OutboxInput): Promise<OutboxEvent> {
    const repository = manager.getRepository(OutboxEvent);
    return repository.save(
      repository.create({ ...input, occurredAt: input.occurredAt ?? new Date(), attempts: 0 }),
    );
  }
}
