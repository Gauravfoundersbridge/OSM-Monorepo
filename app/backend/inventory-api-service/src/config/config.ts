import { registerAs } from '@nestjs/config';

export interface AppConfig {
  serviceName: string;
  port: number;
  authDisabled: boolean;
  authApiServiceUrl: string;
  orderApiServiceUrl: string;
  inventoryApiServiceUrl: string;
  catalogApiServiceUrl: string;
  paymentApiServiceUrl: string;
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
  serviceName: 'inventory-api-service',
  port: readPort('INVENTORY_API_SERVICE_PORT', 3004),
  authDisabled: process.env.AUTH_DISABLED === 'true',
  authApiServiceUrl: process.env.AUTH_API_SERVICE_URL ?? 'http://localhost:3020',
  orderApiServiceUrl: process.env.ORDER_API_SERVICE_URL ?? 'http://localhost:3002',
  inventoryApiServiceUrl: process.env.INVENTORY_API_SERVICE_URL ?? 'http://localhost:3004',
  catalogApiServiceUrl: process.env.CATALOG_API_SERVICE_URL ?? 'http://localhost:3005',
  paymentApiServiceUrl: process.env.PAYMENT_API_SERVICE_URL ?? 'http://localhost:3006',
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
}));
