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
  /** Secret pepper for customer phone/email hashes (§14). Changing it orphans existing hashes. */
  customerHashPepper: string;
  /**
   * AES-256-GCM key for courier account credentials (P2-04): 64 hex characters or base64 of 32
   * bytes. Empty in development falls back to a fixed dev key (with a warning).
   */
  courierCredentialsKey: string;
  /** P3: courier calls go to the sandbox adapter (default outside production). */
  courierSandbox: boolean;
  /** Delhivery API base URL (staging by default). */
  delhiveryBaseUrl: string;
  /** Base URL per courier provider (design note 09); `<PROVIDER>_BASE_URL` overrides. */
  courierBaseUrls: Record<string, string>;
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
  serviceName: 'order-management-service',
  port: readPort('ORDER_MANAGEMENT_SERVICE_PORT', 3002),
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
  customerHashPepper: process.env.CUSTOMER_HASH_PEPPER ?? 'replace-me',
  courierCredentialsKey: process.env.COURIER_CREDENTIALS_KEY ?? '',
  courierSandbox: process.env.COURIER_SANDBOX
    ? process.env.COURIER_SANDBOX === 'true'
    : process.env.NODE_ENV !== 'production',
  delhiveryBaseUrl: process.env.DELHIVERY_BASE_URL ?? 'https://staging-express.delhivery.com',
  courierBaseUrls: {
    delhivery: process.env.DELHIVERY_BASE_URL ?? 'https://staging-express.delhivery.com',
    xpressbees: process.env.XPRESSBEES_BASE_URL ?? 'https://shipment.xbees.in/api',
    ecom_express: process.env.ECOM_EXPRESS_BASE_URL ?? 'https://clbeta.ecomexpress.in',
    ecom_express_tracking:
      process.env.ECOM_EXPRESS_TRACKING_URL ?? 'https://clbeta.ecomexpress.in/track_me/api/mawbd/',
    bluedart: process.env.BLUEDART_BASE_URL ?? 'https://apigateway-sandbox.bluedart.com',
    dtdc: process.env.DTDC_BASE_URL ?? 'https://demodashboardapi.shipsy.in',
    dtdc_tracking: process.env.DTDC_TRACKING_URL ?? 'https://blktracksvc.dtdc.com/dtdc-api',
    shadowfax: process.env.SHADOWFAX_BASE_URL ?? 'https://dale.staging.shadowfax.in',
    shiprocket: process.env.SHIPROCKET_BASE_URL ?? 'https://apiv2.shiprocket.in/v1/external',
    clickpost: process.env.CLICKPOST_BASE_URL ?? 'https://www.clickpost.in',
  },
}));
