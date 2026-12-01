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
  | 'order-api-service'
  | 'inventory-api-service'
  | 'catalog-api-service'
  | 'payment-api-service'
  | 'notification-service'
  | 'cron-scheduler'
  | 'log-tracer';
