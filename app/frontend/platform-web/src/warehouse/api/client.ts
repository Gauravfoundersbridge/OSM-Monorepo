import axios from 'axios';
import { organisationId } from '../../api/client';

/** Dev-only acting user (task.md D-05). Sent as `x-wms-user` while AUTH_DISABLED=true. */
export const DEV_USER_STORAGE_KEY = 'wms-dev-user';
export const DEFAULT_DEV_USER = 'opshead';

export function devUser(): string {
  try {
    return localStorage.getItem(DEV_USER_STORAGE_KEY) || DEFAULT_DEV_USER;
  } catch {
    return DEFAULT_DEV_USER;
  }
}

export function setDevUser(code: string): void {
  try {
    localStorage.setItem(DEV_USER_STORAGE_KEY, code);
  } catch {
    /* storage unavailable: the default user is used */
  }
}

export function warehouseBaseUrl(): string {
  return (
    window.__ENV__?.WAREHOUSE_API_BASE_URL ??
    import.meta.env.VITE_WAREHOUSE_API_BASE_URL ??
    'http://localhost:3004'
  );
}

/**
 * Axios instance for warehouse-management-service (P1-FE-01). Forwards Authorization,
 * x-request-id and x-organisation-id like the orders client, plus the dev user header.
 */
export const warehouseClient = axios.create({ baseURL: warehouseBaseUrl(), timeout: 8000 });

warehouseClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('oms-token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  config.headers['x-request-id'] ??= crypto.randomUUID();
  config.headers['x-organisation-id'] ??= organisationId();
  config.headers['x-wms-user'] ??= devUser();
  return config;
});

/** Reads `exceptionMessage` from the backend's standard error shape. */
export function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { exceptionMessage?: string } | undefined;
    if (data?.exceptionMessage) return data.exceptionMessage;
    if (!error.response) return `Warehouse service unreachable at ${warehouseBaseUrl()}`;
    return error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}
