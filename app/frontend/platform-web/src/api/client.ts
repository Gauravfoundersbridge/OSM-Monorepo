import axios, { AxiosInstance } from 'axios';
import { selectedBrandId } from './brands';

/** Development tenant used when no organisation is configured. */
export const DEV_ORGANISATION_ID = '00000000-0000-4000-8000-000000000001';

/** Tenant for every API call: the brand picked in the header, then configured org, then dev. */
export function organisationId(): string {
  return (
    selectedBrandId() ||
    window.__ENV__?.ORGANISATION_ID ||
    import.meta.env.VITE_ORGANISATION_ID ||
    DEV_ORGANISATION_ID
  );
}

export const apiClient = axios.create({
  baseURL:
    window.__ENV__?.API_BASE_URL ?? import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3002',
  timeout: 5000,
});

/** accounting-service (Books). Same headers as every module; only the address differs. */
export const accountingClient = axios.create({
  baseURL:
    window.__ENV__?.ACCOUNTING_API_BASE_URL ??
    import.meta.env.VITE_ACCOUNTING_API_BASE_URL ??
    'http://localhost:3006',
  timeout: 15000,
});

/** Session, request id and tenant headers shared by every module's client. */
function withPlatformHeaders(client: AxiosInstance): void {
  client.interceptors.request.use((config) => {
    const token = localStorage.getItem('oms-token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
    config.headers['x-request-id'] ??= crypto.randomUUID();
    // Tenant header until real login (B-14) puts the organisation in the token.
    config.headers['x-organisation-id'] ??= organisationId();
    return config;
  });
}

withPlatformHeaders(apiClient);
withPlatformHeaders(accountingClient);

export const authClient = axios.create({
  baseURL:
    window.__ENV__?.AUTH_BASE_URL ?? import.meta.env.VITE_AUTH_BASE_URL ?? 'http://localhost:3020',
  timeout: 5000,
});
