import { apiClient } from '../api/client';
import { saveBlob } from '../orders/api';
import {
  BankDetailsInput,
  BulkResult,
  CreateRefundInput,
  CreateReturnInput,
  DEFAULT_REFUNDS_SETTINGS,
  DEFAULT_RETURNS_SETTINGS,
  DEFAULT_RTO_SETTINGS,
  PickupOption,
  PolicyCheck,
  QcGrade,
  RefundListQuery,
  RefundPage,
  RefundRecord,
  RefundRow,
  RefundSource,
  RefundSummary,
  ReturnListQuery,
  ReturnPage,
  ReturnRecord,
  ReturnRow,
  ReturnSummary,
  RtoDisposition,
  RtoListQuery,
  RtoPage,
  RtoRow,
  RtoSummary,
  SettingsSections,
} from './types';

/** Accepts both the list shape and a bare array. */
function items<T>(data: { items?: T[] } | T[] | null | undefined): T[] {
  if (Array.isArray(data)) return data;
  return data?.items ?? [];
}

const params = (query: object): Record<string, string | number> => {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== null && value !== '') out[key] = value as never;
  return out;
};

// ---- Returns ----

export async function listReturns(query: ReturnListQuery = {}): Promise<ReturnPage> {
  const data = (await apiClient.get<ReturnPage>('/v1/returns', { params: params(query) })).data;
  return {
    items: items(data),
    nextCursor: data?.nextCursor ?? null,
    total: data?.total,
    facets: data?.facets ?? {},
  };
}

export async function getReturnSummary(): Promise<ReturnSummary> {
  const d = ((await apiClient.get<Partial<ReturnSummary>>('/v1/returns/summary')).data ??
    {}) as Partial<ReturnSummary>;
  return {
    pendingApproval: d.pendingApproval ?? 0,
    pendingReceipt: d.pendingReceipt ?? 0,
    pendingQc: d.pendingQc ?? 0,
    refundPending: d.refundPending ?? 0,
    reasons30d: d.reasons30d ?? [],
  };
}

export async function checkReturnPolicy(input: {
  orderId: string;
  lines: { orderLineId: string; qty: number }[];
  reason?: string;
}): Promise<PolicyCheck> {
  const data = (
    await apiClient.get<PolicyCheck>('/v1/returns/policy-check', {
      params: params({
        orderId: input.orderId,
        lines: input.lines.map((l) => `${l.orderLineId}:${l.qty}`).join(','),
        reason: input.reason,
      }),
    })
  ).data;
  return { ...data, lines: data.lines ?? [], orderLines: data.orderLines ?? [] };
}

const returnRecord = (data: ReturnRecord): ReturnRecord => ({
  ...data,
  items: data.items ?? [],
  timeline: data.timeline ?? [],
  actions: data.actions ?? [],
  photos: data.photos ?? [],
});

export async function createReturn(input: CreateReturnInput): Promise<ReturnRecord> {
  return returnRecord((await apiClient.post<ReturnRecord>('/v1/returns', input)).data);
}

export async function getReturn(id: string): Promise<ReturnRecord> {
  return returnRecord((await apiClient.get<ReturnRecord>(`/v1/returns/${id}`)).data);
}

const act = async (id: string, path: string, body: object = {}): Promise<ReturnRecord> =>
  returnRecord(
    (await apiClient.post<ReturnRecord>(`/v1/returns/${id}/${path}`, body, { timeout: 20000 }))
      .data,
  );

export const approveReturn = (
  id: string,
  input: { refundProposalPaise?: number; refundMethod?: RefundSource; note?: string },
) => act(id, 'approve', input);
export const rejectReturn = (id: string, reason: string) => act(id, 'reject', { reason });
export const schedulePickup = (id: string, courierAccountId?: string) =>
  act(id, 'schedule-pickup', courierAccountId ? { courierAccountId } : {});
export const cancelPickup = (id: string) => act(id, 'cancel-pickup');
export const simulateReverse = (id: string, step: 'picked_up' | 'in_transit' | 'delivered') =>
  act(id, 'simulate-reverse', { step });
export const markReturnReceived = (id: string, locationId?: string) =>
  act(id, 'mark-received', locationId ? { locationId } : {});
export const gradeReturn = (
  id: string,
  input: { items: { itemId: string; grade: QcGrade; notes?: string }[]; notes?: string },
) => act(id, 'grade', input);
export const raiseReturnClaim = (id: string, note: string) => act(id, 'raise-claim', { note });
export const closeReturn = (id: string, note?: string) => act(id, 'close', note ? { note } : {});
export const noteReturn = (id: string, note: string) => act(id, 'note', { note });

export async function getPickupOptions(id: string): Promise<PickupOption[]> {
  return items(
    (await apiClient.get<PickupOption[]>(`/v1/returns/${id}/pickup-options`, { timeout: 20000 }))
      .data,
  );
}

export async function listOrderReturns(orderId: string): Promise<ReturnRow[]> {
  return items((await apiClient.get<ReturnRow[]>(`/v1/orders/${orderId}/returns`)).data);
}

// ---- Refunds ----

export async function listRefunds(query: RefundListQuery = {}): Promise<RefundPage> {
  const data = (await apiClient.get<RefundPage>('/v1/refunds', { params: params(query) })).data;
  return {
    items: items(data),
    nextCursor: data?.nextCursor ?? null,
    total: data?.total,
    totalAmountPaise: data?.totalAmountPaise,
    facets: data?.facets ?? {},
  };
}

export async function getRefundSummary(): Promise<RefundSummary> {
  return (await apiClient.get<RefundSummary>('/v1/refunds/summary')).data ?? {};
}

const refundRecord = (data: RefundRecord): RefundRecord => ({
  ...data,
  approvals: data.approvals ?? [],
  timeline: data.timeline ?? [],
  actions: data.actions ?? [],
});

export async function getRefund(id: string): Promise<RefundRecord> {
  return refundRecord((await apiClient.get<RefundRecord>(`/v1/refunds/${id}`)).data);
}

export async function createRefund(input: CreateRefundInput): Promise<RefundRecord> {
  return refundRecord((await apiClient.post<RefundRecord>('/v1/refunds', input)).data);
}

/** `actor` goes out as `x-user-id`: approvals need a name to tell two approvers apart. */
const refundAct = async (
  id: string,
  path: string,
  body: object = {},
  actor?: string,
): Promise<RefundRecord> =>
  refundRecord(
    (
      await apiClient.post<RefundRecord>(`/v1/refunds/${id}/${path}`, body, {
        timeout: 20000,
        headers: actor ? { 'x-user-id': actor } : {},
      })
    ).data,
  );

export const approveRefund = (id: string, note?: string, actor?: string) =>
  refundAct(id, 'approve', note ? { note } : {}, actor);
export const rejectRefund = (id: string, reason: string, actor?: string) =>
  refundAct(id, 'reject', { reason }, actor);
export const executeRefund = (id: string) => refundAct(id, 'execute');
export const retryRefund = (id: string) => refundAct(id, 'retry');
export const markRefundCompleted = (id: string, input: { utr?: string; reference?: string }) =>
  refundAct(id, 'mark-completed', input);

export async function updateRefundBankDetails(
  id: string,
  bankDetails: BankDetailsInput,
): Promise<RefundRecord> {
  return refundRecord(
    (await apiClient.patch<RefundRecord>(`/v1/refunds/${id}/bank-details`, bankDetails)).data,
  );
}

/** The API answers `{ results, approved }`; screens get succeeded / failed counts. */
export async function bulkApproveRefunds(ids: string[], actor?: string): Promise<BulkResult> {
  const data = (
    await apiClient.post<{ results?: BulkResult['results']; approved?: number }>(
      '/v1/refunds/bulk/approve',
      { ids },
      { timeout: 60000, headers: actor ? { 'x-user-id': actor } : {} },
    )
  ).data;
  const results = data?.results ?? [];
  const succeeded = data?.approved ?? results.filter((r) => r.ok).length;
  return { results, succeeded, failed: results.filter((r) => !r.ok).length };
}

export async function downloadBankTransfers(): Promise<void> {
  const response = await apiClient.get<Blob>('/v1/refunds/bank-transfer-export', {
    responseType: 'blob',
    timeout: 30000,
  });
  saveBlob(response.data, 'refund-bank-transfers.csv');
}

export async function listOrderRefunds(orderId: string): Promise<RefundRow[]> {
  return items((await apiClient.get<RefundRow[]>(`/v1/orders/${orderId}/refunds`)).data);
}

// ---- RTO ----

export async function listRto(query: RtoListQuery = {}): Promise<RtoPage> {
  const data = (await apiClient.get<RtoPage>('/v1/returns/rto', { params: params(query) })).data;
  return {
    items: items(data),
    nextCursor: data?.nextCursor ?? null,
    total: data?.total,
    facets: data?.facets ?? {},
  };
}

export async function getRtoSummary(): Promise<RtoSummary> {
  const d = ((await apiClient.get<Partial<RtoSummary>>('/v1/returns/rto/summary')).data ??
    {}) as Partial<RtoSummary>;
  return {
    inTransit: d.inTransit ?? 0,
    awaitingReceipt: d.awaitingReceipt ?? 0,
    claims: d.claims ?? 0,
    rtoFreightPaise: d.rtoFreightPaise ?? 0,
    rtoRate30d: d.rtoRate30d ?? null,
    byReason: d.byReason ?? [],
    byCourier: d.byCourier ?? [],
  };
}

export async function receiveRto(
  id: string,
  input: { disposition: RtoDisposition; notes?: string },
): Promise<RtoRow> {
  return (await apiClient.post<RtoRow>(`/v1/returns/rto/${id}/receive`, input)).data;
}

export async function raiseRtoClaim(id: string): Promise<RtoRow> {
  return (await apiClient.post<RtoRow>(`/v1/returns/rto/${id}/raise-claim`, {})).data;
}

// ---- Settings (`returns`, `refunds`, `rto` sections of order settings) ----

type Section = keyof SettingsSections;
const DEFAULTS: SettingsSections = {
  returns: DEFAULT_RETURNS_SETTINGS,
  refunds: DEFAULT_REFUNDS_SETTINGS,
  rto: DEFAULT_RTO_SETTINGS,
};

export async function getSettingsSection<S extends Section>(
  section: S,
): Promise<{ settings: SettingsSections[S]; version?: number }> {
  const data = (
    await apiClient.get<{ version?: number } & Partial<Record<Section, object>>>('/v1/settings')
  ).data;
  return {
    settings: { ...DEFAULTS[section], ...(data?.[section] ?? {}) } as SettingsSections[S],
    version: data?.version,
  };
}

export async function saveSettingsSection<S extends Section>(
  section: S,
  version: number | undefined,
  changes: Partial<SettingsSections[S]>,
): Promise<{ settings: SettingsSections[S]; version?: number }> {
  const data = (
    await apiClient.patch<{ version?: number } & Partial<Record<Section, object>>>(
      `/v1/settings/${section}`,
      changes,
      { headers: version === undefined ? {} : { 'If-Match': String(version) } },
    )
  ).data;
  return {
    settings: { ...DEFAULTS[section], ...(data?.[section] ?? {}) } as SettingsSections[S],
    version: data?.version,
  };
}
