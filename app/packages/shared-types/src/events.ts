import type { ServiceName } from './index';

/**
 * Envelope every published domain event travels in (Build Spec 1 §12, "envelope per Spec 0
 * section 8"). Queue consumers and outbound webhooks receive this shape; `data` carries the
 * event-specific fields listed in §12.
 *
 * Consumers must be idempotent on `id` and tolerate out-of-order delivery within one aggregate.
 */
export interface OmsEventEnvelope<T = Record<string, unknown>> {
  /** Event id (the outbox row id). Consumers de-duplicate on this. */
  id: string;
  /** Event name, e.g. `oms.order.cancelled`. */
  type: string;
  /** Schema version of `data` for this event type. */
  version: number;
  /** ISO-8601 time the change happened (not the time it was published). */
  occurredAt: string;
  organisationId: string;
  /** Service that published the event. */
  source: ServiceName;
  aggregate: { type: string; id: string };
  /** `x-request-id` of the request that caused the change, when there was one. */
  requestId: string | null;
  data: T;
}
