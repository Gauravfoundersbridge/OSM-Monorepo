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
  nodeEnv: string;
  /** How often the outbox relay drains `wms.outbox_events`, in ms. 0 disables it. */
  outboxRelayIntervalMs: number;
  /** Local-disk FileStore root (D-10, P1-BE-06). */
  fileStoreDir: string;
}

function readPort(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`${name} must be a valid port`);
  return port;
}

function readNonNegativeInt(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0)
    throw new Error(`${name} must be a non-negative integer`);
  return parsed;
}

export const appConfig = registerAs('app', (): AppConfig => ({
  serviceName: 'warehouse-management-service',
  port: readPort('WAREHOUSE_MANAGEMENT_SERVICE_PORT', 3004),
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
  nodeEnv: process.env.NODE_ENV ?? 'development',
  outboxRelayIntervalMs: readNonNegativeInt('WMS_OUTBOX_RELAY_INTERVAL_MS', 5000),
  fileStoreDir: process.env.FILE_STORE_DIR ?? './var/files',
}));
