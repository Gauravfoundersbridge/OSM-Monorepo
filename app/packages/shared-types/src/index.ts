export enum OrderStatus {
  Pending = 'pending',
}

export interface HealthResponse {
  status: 'ok';
  service: ServiceName;
  timestamp: string;
}

export type ServiceName =
  | 'auth-service'
  | 'order-management-service'
  | 'warehouse-management-service'
  | 'reconciliation-service'
  | 'analytics-service'
  | 'accounting-service'
  | 'notification-service'
  | 'cron-scheduler'
  | 'log-tracer';

export * from './wms';
export type { OmsEventEnvelope } from './events';

/**
 * Domain event envelope shared by every module (Spec 0 §8). Accounting posts journals from
 * these (`POST /books/posting/events`); step 3 interlinking sends the same shape over Bull.
 * Money inside `data` is always whole paise.
 */
export interface DomainEvent<TData = Record<string, unknown>> {
  id: string;
  /** `<module>.<entity>.<past-tense verb>`, e.g. `oms.order.invoiced`. */
  type: string;
  version?: number;
  organisation_id?: string;
  /** Legal entity whose books the event affects. */
  entity_id: string;
  occurred_at: string;
  aggregate?: { kind: string; id: string };
  data: TData;
}
