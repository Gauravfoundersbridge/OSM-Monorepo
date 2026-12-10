import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bull';
import { DataSource } from 'typeorm';
import { WmsEventEnvelope, WmsEventType } from '@oms/shared-types';
import { AppConfig } from '../config/config';
import { OutboxEvent } from './entities/outbox-event.entity';

export const WMS_EVENTS_QUEUE = 'wms-events';
const BATCH_SIZE = 100;

export function toEnvelope(event: OutboxEvent): WmsEventEnvelope {
  return {
    eventId: event.id,
    eventType: event.eventType as WmsEventType,
    organisationId: event.organisationId,
    aggregateKind: event.aggregateKind,
    aggregateId: event.aggregateId,
    occurredAt: new Date(event.occurredAt).toISOString(),
    payload: event.payload,
  };
}

/**
 * Drains unpublished outbox rows to the Bull queue `wms-events` (P1-BE-05).
 * Rows are claimed with FOR UPDATE SKIP LOCKED so several instances can run; the Bull job id is
 * the event id, and consumers must still be idempotent on `eventId`.
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    @InjectQueue(WMS_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  onModuleInit(): void {
    const interval = this.config.getOrThrow<AppConfig>('app').outboxRelayIntervalMs;
    if (interval > 0) this.timer = setInterval(() => void this.tick(), interval);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.drainOnce();
    } catch (error) {
      this.logger.warn(`Outbox relay pass failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Publishes one batch. Returns how many rows were published. */
  async drainOnce(): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager
        .getRepository(OutboxEvent)
        .createQueryBuilder('event')
        .where('event.published_at IS NULL')
        .orderBy('event.occurred_at', 'ASC')
        .limit(BATCH_SIZE)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();
      let published = 0;
      for (const row of rows) {
        try {
          await this.queue.add(row.eventType, toEnvelope(row), {
            jobId: row.id,
            attempts: 5,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: 1000,
          });
          await manager.update(OutboxEvent, row.id, {
            publishedAt: new Date(),
            attempts: row.attempts + 1,
            lastError: null,
          });
          published += 1;
        } catch (error) {
          await manager.update(OutboxEvent, row.id, {
            attempts: row.attempts + 1,
            lastError: (error as Error).message.slice(0, 500),
          });
        }
      }
      return published;
    });
  }
}
