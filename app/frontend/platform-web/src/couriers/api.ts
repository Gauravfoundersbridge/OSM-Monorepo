import { apiClient } from '../api/client';
import { saveBlob } from '../orders/api';
import { ListResponse } from '../orders/types';
import {
  CourierAccount,
  CourierHealth,
  CourierProvider,
  Coverage,
  CredentialsStatus,
  ImportResult,
  NewCourierAccount,
  RateCard,
  RateCardTerms,
  RateRequest,
  RateSlab,
  RatesResponse,
  ServiceabilityLookup,
  ServiceabilityOverride,
  ZoneRule,
} from './types';

/** Accepts both the list shape and a bare array (design note 04 §4). */
function items<T>(data: ListResponse<T> | T[]): T[] {
  return Array.isArray(data) ? data : (data.items ?? []);
}

const ifMatch = (version: number) => ({ headers: { 'If-Match': String(version) } });

// ---- Courier accounts ----

export async function listProviders(): Promise<CourierProvider[]> {
  return items((await apiClient.get<CourierProvider[]>('/v1/couriers/providers')).data);
}

export async function listCourierAccounts(
  params: { status?: string; provider?: string } = {},
): Promise<CourierAccount[]> {
  return items(
    (
      await apiClient.get<ListResponse<CourierAccount>>('/v1/courier-accounts', {
        params: { ...params, limit: 200 },
      })
    ).data,
  );
}

export async function createCourierAccount(input: NewCourierAccount): Promise<CourierAccount> {
  return (await apiClient.post<CourierAccount>('/v1/courier-accounts', input)).data;
}

export async function updateCourierAccount(
  id: string,
  version: number,
  changes: Partial<NewCourierAccount> & { status?: string },
): Promise<CourierAccount> {
  return (
    await apiClient.patch<CourierAccount>(
      `/v1/courier-accounts/${id}`,
      { ...changes, version },
      ifMatch(version),
    )
  ).data;
}

/** Secrets go one way: the API stores them encrypted and returns only the status. */
export async function saveCredentials(
  id: string,
  values: Record<string, string>,
): Promise<CredentialsStatus> {
  return (
    await apiClient.put<{ credentialsStatus: CredentialsStatus }>(
      `/v1/courier-accounts/${id}/credentials`,
      { values },
    )
  ).data.credentialsStatus;
}

export interface ConnectionTestResult {
  ok: boolean;
  /** true when a real call was made to the courier (P8 live connector, sandbox off). */
  live?: boolean;
  message: string;
  health?: CourierHealth;
}

/** Live connection test (P8): credential check, then a harmless call to the courier. */
export async function testCourierAccount(id: string): Promise<ConnectionTestResult> {
  return (await apiClient.post<ConnectionTestResult>(`/v1/courier-accounts/${id}/test-connection`))
    .data;
}

export async function registerLocation(
  id: string,
  locationId: string,
  courierCode?: string,
): Promise<CourierAccount> {
  return (
    await apiClient.post<CourierAccount>(`/v1/courier-accounts/${id}/register-location`, {
      locationId,
      courierCode: courierCode || undefined,
    })
  ).data;
}

export async function syncServiceability(id: string): Promise<{ status: string; message: string }> {
  return (await apiClient.post(`/v1/courier-accounts/${id}/sync-serviceability`)).data;
}

// ---- Rate cards ----

export async function listRateCards(
  params: { courierAccountId?: string; status?: string } = {},
): Promise<RateCard[]> {
  return items(
    (
      await apiClient.get<ListResponse<RateCard>>('/v1/rate-cards', {
        params: { ...params, limit: 200 },
      })
    ).data,
  );
}

export async function getRateCard(id: string): Promise<RateCard> {
  return (await apiClient.get<RateCard>(`/v1/rate-cards/${id}`)).data;
}

export async function createRateCard(
  input: Partial<RateCardTerms> & {
    courierAccountId: string;
    name: string;
    effectiveFrom: string;
    effectiveTo?: string | null;
  },
): Promise<RateCard> {
  return (await apiClient.post<RateCard>('/v1/rate-cards', input)).data;
}

export async function updateRateCard(
  id: string,
  changes: Partial<RateCardTerms> & {
    name?: string;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  },
): Promise<RateCard> {
  return (await apiClient.patch<RateCard>(`/v1/rate-cards/${id}`, changes)).data;
}

export async function saveSlabs(id: string, slabs: RateSlab[]): Promise<RateCard> {
  return (await apiClient.put<RateCard>(`/v1/rate-cards/${id}/slabs`, { slabs })).data;
}

export async function saveZoneRules(id: string, rules: ZoneRule[]): Promise<RateCard> {
  return (await apiClient.put<RateCard>(`/v1/rate-cards/${id}/zones`, { rules })).data;
}

/** Rate card slab template (CSV or Excel), fetched with tenant headers. */
export async function downloadRateCardTemplate(format: 'csv' | 'xlsx'): Promise<void> {
  const response = await apiClient.get<Blob>(`/v1/rate-cards/template.${format}`, {
    responseType: 'blob',
  });
  saveBlob(response.data, `rate-card-template.${format}`);
}

/** Uploads slab rows from a CSV or Excel (.xlsx) file. */
export async function importRateCardCsv(id: string, file: File): Promise<ImportResult> {
  const form = new FormData();
  form.append('file', file);
  return (
    await apiClient.post<ImportResult>(`/v1/rate-cards/${id}/import`, form, { timeout: 60000 })
  ).data;
}

export async function activateRateCard(id: string): Promise<RateCard> {
  return (await apiClient.post<RateCard>(`/v1/rate-cards/${id}/activate`)).data;
}

export async function cloneRateCard(id: string): Promise<RateCard> {
  return (await apiClient.post<RateCard>(`/v1/rate-cards/${id}/clone`)).data;
}

export async function quoteRates(request: RateRequest): Promise<RatesResponse> {
  const data = (await apiClient.post<RatesResponse>('/v1/shipping/rates', request)).data;
  return { ...data, quotes: data.quotes ?? [] };
}

// ---- Serviceability ----

export async function lookupServiceability(params: {
  pincode: string;
  cod?: boolean;
  weight?: number;
  mode?: string;
}): Promise<ServiceabilityLookup> {
  const data = (
    await apiClient.get<ServiceabilityLookup>('/v1/shipping/serviceability', { params })
  ).data;
  return { ...data, couriers: data.couriers ?? [] };
}

export async function listOverrides(): Promise<ServiceabilityOverride[]> {
  return items(
    (
      await apiClient.get<ListResponse<ServiceabilityOverride>>('/v1/serviceability/overrides', {
        params: { limit: 200 },
      })
    ).data,
  );
}

export async function createOverride(
  input: Omit<ServiceabilityOverride, 'id' | 'createdAt' | 'createdBy'>,
): Promise<ServiceabilityOverride> {
  return (await apiClient.post<ServiceabilityOverride>('/v1/serviceability/overrides', input)).data;
}

export async function deleteOverride(id: string): Promise<void> {
  await apiClient.delete(`/v1/serviceability/overrides/${id}`);
}

export async function getCoverage(): Promise<Coverage> {
  const data = (await apiClient.get<Coverage>('/v1/serviceability/coverage')).data;
  return { ...data, byAccount: data.byAccount ?? [] };
}

export async function importServiceabilityCsv(
  courierAccountId: string,
  file: File,
): Promise<ImportResult> {
  const form = new FormData();
  form.append('file', file);
  form.append('courierAccountId', courierAccountId);
  return (await apiClient.post<ImportResult>('/v1/serviceability/import', form, { timeout: 60000 }))
    .data;
}
