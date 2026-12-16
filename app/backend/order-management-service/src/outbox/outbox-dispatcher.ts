import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Queue } from 'bull';
import type { OmsEventEnvelope } from '@oms/shared-types';
import { queuesFor } from './outbox-routing';

export const OUTBOX_QUEUE_MAP = Symbol('OUTBOX_QUEUE_MAP');
export const OUTBOX_DISPATCH_ENABLED = Symbol('OUTBOX_DISPATCH_ENABLED');

export const OUTBOX_BATCH_SIZE = 100;
export const OUTBOX_POLL_MS = 1000;
/** After this many failed publishes the row is dead-lettered (`dead_at`) and not retried. */
export const OUTBOX_MAX_ATTEMPTS = 10;
const MAX_BACKOFF_SECONDS = 300;
const PUBLISH_TIMEOUT_MS = 5000;
const ERROR_LOG_INTERVAL_MS = 60_000;

/** Envelope schema version per event type; bump when an event's `data` shape changes. */
const EVENT_VERSION = 1;

/** An `outbox_events` row as returned by the raw select. */
export interface OutboxRow {
  id: string;
  organisation_id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  request_id: string | null;
  occurred_at: Date | string;
  attempts: number;
}

export function toEnvelope(row: OutboxRow): OmsEventEnvelope {
  return {
    id: row.id,
    type: row.event_type,
    version: EVENT_VERSION,
    occurredAt: new Date(row.occurred_at).toISOString(),
    organisationId: row.organisation_id,
    source: 'order-management-service',
    aggregate: { type: row.aggregate_type, id: row.aggregate_id },
    requestId: row.request_id,
    data: row.payload,
  };
}

/** Seconds to wait before retry number `attempts + 1`: 2, 4, 8 … capped at 5 minutes. */
export function backoffSeconds(attempts: number): number {
  return Math.min(2 ** attempts, MAX_BACKOFF_SECONDS);
}

/**
 * Transactional-outbox relay (Build Spec 1 §12, P1-04). Every second it locks up to 100
 * unpublished rows (`FOR UPDATE SKIP LOCKED`, so several service instances can run it safely),
 * wraps each in the event envelope and adds a job to every subscriber's queue. The Bull job id
 * is the event id, and consumers de-duplicate on it (`runOnce`), so a retried row that had
 * already reached some queues is harmless.
 */
@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastErrorLog = { message: '', at: 0 };

  constructor(
    private readonly dataSource: DataSource,
    @Inject(OUTBOX_QUEUE_MAP) private readonly queues: Record<string, Queue>,
    @Inject(OUTBOX_DISPATCH_ENABLED) private readonly enabled: boolean,
  ) {}

  onModuleInit(): void {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.tick(), OUTBOX_POLL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One poll: drains full batches until a short one; never overlaps itself. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while ((await this.dispatchBatch()) === OUTBOX_BATCH_SIZE);
    } catch (error) {
      this.logThrottled(error);
    } finally {
      this.running = false;
    }
  }

  /** Publishes one batch in one transaction; returns how many rows it picked up. */
  async dispatchBatch(): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const rows: OutboxRow[] = await manager.query(
        `SELECT "id", "organisation_id", "event_type", "aggregate_type", "aggregate_id",
                "payload", "request_id", "occurred_at", "attempts"
           FROM "outbox_events"
          WHERE "published_at" IS NULL AND "dead_at" IS NULL
            AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
          ORDER BY "occurred_at", "id"
          LIMIT $1
          FOR UPDATE SKIP LOCKED`,
        [OUTBOX_BATCH_SIZE],
      );
      for (const row of rows) await this.dispatchRow(manager, row);
      return rows.length;
    });
  }

  private async dispatchRow(manager: EntityManager, row: OutboxRow): Promise<void> {
    try {
      await this.publish(row);
      await manager.query(
        `UPDATE "outbox_events"
            SET "published_at" = now(), "last_error" = NULL, "next_attempt_at" = NULL
          WHERE "id" = $1`,
        [row.id],
      );
    } catch (error) {
      const attempts = row.attempts + 1;
      const dead = attempts >= OUTBOX_MAX_ATTEMPTS;
      const message = error instanceof Error ? error.message : String(error);
      await manager.query(
        `UPDATE "outbox_events"
            SET "attempts" = $2, "last_error" = $3,
                "next_attempt_at" = CASE WHEN $4 THEN NULL ELSE now() + make_interval(secs => $5) END,
                "dead_at" = CASE WHEN $4 THEN now() ELSE NULL END
          WHERE "id" = $1`,
        [row.id, attempts, message.slice(0, 2000), dead, backoffSeconds(attempts)],
      );
      if (dead)
        this.logger.error(
          `Event ${row.id} (${row.event_type}) moved to dead letter after ${attempts} attempts: ${message}`,
        );
    }
  }

  private async publish(row: OutboxRow): Promise<void> {
    const envelope = toEnvelope(row);
    for (const name of queuesFor(row.event_type)) {
      const queue = this.queues[name];
      if (!queue) throw new Error(`No queue registered for subscriber "${name}"`);
      await withTimeout(
        queue.add(row.event_type, envelope, {
          jobId: row.id,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 1000,
        }),
        PUBLISH_TIMEOUT_MS,
        `Queue "${name}" did not accept the job within ${PUBLISH_TIMEOUT_MS} ms`,
      );
    }
  }

  /** The poll runs every second; log a repeating failure (e.g. database down) once a minute. */
  private logThrottled(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const now = Date.now();
    if (message === this.lastErrorLog.message && now - this.lastErrorLog.at < ERROR_LOG_INTERVAL_MS)
      return;
    this.lastErrorLog = { message, at: now };
    this.logger.warn(`Outbox dispatch failed: ${message}`);
  }
}

/** Redis being down makes `queue.add` wait forever; fail instead so the row lock is released. */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
