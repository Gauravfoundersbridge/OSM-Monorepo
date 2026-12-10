import { EntityManager } from 'typeorm';
import type { OmsEventEnvelope } from '@oms/shared-types';

export type RunOnceResult<T> = { applied: true; result: T } | { applied: false };

/**
 * Applies `fn` at most once per (event id, consumer) — the idempotent-consumer rule of Build
 * Spec 1 §12. Call it inside the consumer's transaction: the marker row and `fn`'s writes
 * commit or roll back together, so a failed handler can be retried and a redelivered event
 * that already succeeded is skipped.
 */
export async function runOnce<T>(
  manager: EntityManager,
  event: Pick<OmsEventEnvelope, 'id' | 'organisationId'>,
  consumer: string,
  fn: (manager: EntityManager) => Promise<T>,
): Promise<RunOnceResult<T>> {
  const inserted: unknown[] = await manager.query(
    `INSERT INTO "processed_events" ("event_id", "consumer", "organisation_id")
     VALUES ($1, $2, $3)
     ON CONFLICT ("event_id", "consumer") DO NOTHING
     RETURNING "event_id"`,
    [event.id, consumer, event.organisationId],
  );
  if (inserted.length === 0) return { applied: false };
  return { applied: true, result: await fn(manager) };
}
