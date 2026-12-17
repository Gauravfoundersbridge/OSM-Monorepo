import { registerAs } from '@nestjs/config';

export interface AppConfig {
  serviceName: string;
  port: number;
  authDisabled: boolean;
  authApiServiceUrl: string;
  orderManagementServiceUrl: string;
  warehouseManagementServiceUrl: string;
  reconciliationServiceUrl: string;
  analyticsServiceUrl: string;
  accountingServiceUrl: string;
  notificationServiceUrl: string;
  cronSchedulerUrl: string;
  logApiServiceUrl: string;
  apiDocumentation: boolean;
  sentryDsn: string;
  logPretty: boolean;
  redisHost: string;
  redisPort: number;
  redisQueuePrefix: string;
  redisEnableSsl: boolean;
  postgresHost: string;
  postgresPort: number;
  postgresUser: string;
  postgresPassword: string;
  postgresDatabase: string;
  /** Daily recurring-journal run (Books). */
  booksSchedulerEnabled: boolean;
  /**
   * GST Suvidha Provider for IRNs and e-way bills (Books B6). `none` until a GSP is chosen:
   * the JSON is downloaded for the government's bulk tools and the numbers recorded by hand.
   * `mock` gives TEST numbers for demos and tests and is refused in production.
   */
  booksGspMode: 'none' | 'mock';
}

function readGspMode(): 'none' | 'mock' {
  const mode = process.env.BOOKS_GSP_MODE ?? 'none';
  if (mode !== 'none' && mode !== 'mock') throw new Error('BOOKS_GSP_MODE must be none or mock');
  if (mode === 'mock' && process.env.NODE_ENV === 'production')
    throw new Error('BOOKS_GSP_MODE=mock is not allowed in production');
  return mode;
}

function readPort(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`${name} must be a valid port`);
  return port;
}

export const appConfig = registerAs('app', (): AppConfig => ({
  serviceName: 'accounting-service',
  port: readPort('ACCOUNTING_SERVICE_PORT', 3006),
  authDisabled: process.env.AUTH_DISABLED === 'true',
  authApiServiceUrl: process.env.AUTH_API_SERVICE_URL ?? 'http://localhost:3020',
  orderManagementServiceUrl: process.env.ORDER_MANAGEMENT_SERVICE_URL ?? 'http://localhost:3002',
  warehouseManagementServiceUrl:
    process.env.WAREHOUSE_MANAGEMENT_SERVICE_URL ?? 'http://localhost:3004',
  reconciliationServiceUrl: process.env.RECONCILIATION_SERVICE_URL ?? 'http://localhost:3010',
  analyticsServiceUrl: process.env.ANALYTICS_SERVICE_URL ?? 'http://localhost:3012',
  accountingServiceUrl: process.env.ACCOUNTING_SERVICE_URL ?? 'http://localhost:3006',
  notificationServiceUrl: process.env.NOTIFICATION_SERVICE_URL ?? 'http://localhost:3008',
  cronSchedulerUrl: process.env.CRON_SCHEDULER_URL ?? 'http://localhost:3022',
  logApiServiceUrl: process.env.LOG_API_SERVICE_URL ?? 'http://localhost:3021',
  apiDocumentation: process.env.API_DOCUMENTATION === 'true',
  sentryDsn: process.env.SENTRY_DSN ?? '',
  logPretty: process.env.LOG_PRETTY === 'true',
  redisHost: process.env.REDIS_HOST ?? 'localhost',
  redisPort: readPort('REDIS_PORT', 6379),
  redisQueuePrefix: process.env.REDIS_QUEUE_PREFIX ?? 'oms',
  redisEnableSsl: process.env.REDIS_ENABLE_SSL === 'true',
  postgresHost: process.env.POSTGRES_HOST ?? 'localhost',
  postgresPort: readPort('POSTGRES_PORT', 5432),
  postgresUser: process.env.POSTGRES_USER ?? 'oms',
  postgresPassword: process.env.POSTGRES_PASSWORD ?? 'replace-me',
  postgresDatabase: process.env.POSTGRES_DATABASE ?? 'oms',
  booksSchedulerEnabled: process.env.BOOKS_SCHEDULER_ENABLED !== 'false',
  booksGspMode: readGspMode(),
}));
