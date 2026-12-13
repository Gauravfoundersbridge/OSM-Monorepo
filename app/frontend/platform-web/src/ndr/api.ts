import { apiClient } from '../api/client';
import {
  AddressInput,
  CallOutcome,
  DEFAULT_NDR_SETTINGS,
  NdrBulkAction,
  NdrBulkResult,
  NdrCaseRecord,
  NdrListQuery,
  NdrPage,
  NdrSettings,
  NdrSummary,
  ReplyButton,
} from './types';

/** Accepts both the list shape and a bare array. */
function items<T>(data: { items?: T[] } | T[] | null | undefined): T[] {
  if (Array.isArray(data)) return data;
  return data?.items ?? [];
}

// ---- Workbench ----

export async function listNdrCases(query: NdrListQuery = {}): Promise<NdrPage> {
  const params: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== '' && value !== false) params[key] = value as never;
  const data = (await apiClient.get<NdrPage>('/v1/ndr', { params })).data;
  return {
    items: items(data),
    nextCursor: data?.nextCursor ?? null,
    total: data?.total,
    facets: data?.facets ?? {},
  };
}

export async function getNdrSummary(
  params: { from?: string; to?: string } = {},
): Promise<NdrSummary> {
  const d = ((await apiClient.get<Partial<NdrSummary>>('/v1/ndr/summary', { params })).data ??
    {}) as Partial<NdrSummary>;
  return {
    open: d.open ?? 0,
    byTab: d.byTab ?? {},
    byAge: d.byAge ?? {},
    byReason: d.byReason ?? [],
    byCourier: d.byCourier ?? [],
    byAttempt: d.byAttempt ?? {},
    responseRate: d.responseRate ?? null,
    avgHoursToAction: d.avgHoursToAction ?? null,
    conversionRate: d.conversionRate ?? null,
    rtoSavedPaise: d.rtoSavedPaise ?? 0,
    fakeAttemptRate: d.fakeAttemptRate ?? null,
  };
}

const record = (data: NdrCaseRecord): NdrCaseRecord => ({
  ...data,
  attempts: data.attempts ?? [],
  contacts: data.contacts ?? [],
  events: data.events ?? [],
  availableActions: data.availableActions ?? [],
});

export async function getNdrCase(id: string): Promise<NdrCaseRecord> {
  return record((await apiClient.get<NdrCaseRecord>(`/v1/ndr/${id}`)).data);
}

export async function listShipmentNdrCases(shipmentId: string): Promise<NdrCaseRecord[]> {
  return items((await apiClient.get<NdrCaseRecord[]>(`/v1/shipments/${shipmentId}/ndr`)).data).map(
    record,
  );
}

// ---- Case actions (each returns the updated record) ----

const act = async (id: string, path: string, body: object = {}): Promise<NdrCaseRecord> =>
  record((await apiClient.post<NdrCaseRecord>(`/v1/ndr/${id}/${path}`, body)).data);

export const sendNdrPrompt = (id: string, channel: 'whatsapp' | 'sms' | 'email' = 'whatsapp') =>
  act(id, 'contact', { channel });

export const logNdrCall = (
  id: string,
  input: { outcome: CallOutcome; note?: string; date?: string; address?: AddressInput },
) => act(id, 'contact', { channel: 'call', ...input });

export const reattemptNdr = (
  id: string,
  input: { date?: string; instructions?: string; slot?: string } = {},
) => act(id, 'reattempt', input);

export const updateNdrAddress = (id: string, address: AddressInput) =>
  act(id, 'update-address', address);

export const rtoNdr = (id: string, reason?: string) => act(id, 'rto', reason ? { reason } : {});

export const markNdrFake = (id: string, statement: string) => act(id, 'mark-fake', { statement });

export const ackNdrCourier = (
  id: string,
  input: { accepted: boolean; reference?: string; note?: string },
) => act(id, 'courier-ack', input);

export const assignNdr = (id: string, assignedTo: string | null) =>
  act(id, 'assign', { assignedTo });

export const noteNdr = (id: string, note: string) => act(id, 'note', { note });

export const closeNdr = (id: string, note?: string) => act(id, 'close', note ? { note } : {});

/** Dev only: behaves as if the customer tapped a button on the latest prompt. */
export const simulateNdrReply = (
  id: string,
  input: { button: ReplyButton; date?: string; address?: AddressInput; text?: string },
) => act(id, 'simulate-reply', input);

export async function bulkNdrAction(
  action: NdrBulkAction,
  ids: string[],
  extra: { date?: string; instructions?: string; assignedTo?: string | null; reason?: string } = {},
): Promise<NdrBulkResult> {
  return (
    await apiClient.post<NdrBulkResult>(
      `/v1/ndr/bulk/${action}`,
      { ids, ...extra },
      { timeout: 60000 },
    )
  ).data;
}

// ---- Settings (`ndr` section of order settings) ----

export async function getNdrSettings(): Promise<{ settings: NdrSettings; version?: number }> {
  const data = (
    await apiClient.get<{ version?: number; ndr?: Partial<NdrSettings> }>('/v1/settings')
  ).data;
  return {
    settings: {
      ...DEFAULT_NDR_SETTINGS,
      ...(data?.ndr ?? {}),
      courierNdrEmails: { ...(data?.ndr?.courierNdrEmails ?? {}) },
    },
    version: data?.version,
  };
}

export async function saveNdrSettings(
  version: number | undefined,
  changes: Partial<NdrSettings>,
): Promise<{ settings: NdrSettings; version?: number }> {
  const data = (
    await apiClient.patch<{ version?: number; ndr?: Partial<NdrSettings> }>(
      '/v1/settings/ndr',
      changes,
      { headers: version === undefined ? {} : { 'If-Match': String(version) } },
    )
  ).data;
  return {
    settings: { ...DEFAULT_NDR_SETTINGS, ...(data?.ndr ?? {}) },
    version: data?.version,
  };
}
