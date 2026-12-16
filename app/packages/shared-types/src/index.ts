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
