import { apiClient } from '../api/client';
import { ListResponse } from '../orders/types';
import {
  AllocateInput,
  AllocationOptions,
  AllocationRecord,
  AllocationRule,
  ChannelRule,
  CourierPerformanceRow,
  PerformanceGroupBy,
  RuleInput,
  RuleOutcome,
  SimulateRequest,
  SimulationResult,
  SplitInput,
  SplitResult,
  StockStubRow,
} from './types';

/** Accepts both the list shape and a bare array. */
function items<T>(data: ListResponse<T> | T[] | { items?: T[]; rows?: T[] }): T[] {
  if (Array.isArray(data)) return data;
  return ('items' in data && data.items) || ('rows' in data && data.rows) || [];
}

// ---- Rule outcome wire format ----
// The API (`@oms/oms-domain` RuleOutcome) lists couriers as `couriers: [{ courierAccountId, mode }]`
// for priority lists and weighted splits; the editor keeps `courierAccountIds` / `splits`.

type WireOutcome = Record<string, unknown> & { kind: string };

export function outcomeToWire(o: RuleOutcome): WireOutcome {
  if (o.kind === 'priority_list')
    return {
      kind: 'priority_list',
      couriers: o.courierAccountIds.map((courierAccountId) => ({
        courierAccountId,
        mode: o.mode ?? null,
      })),
    };
  if (o.kind === 'weighted_split') return { kind: 'weighted_split', couriers: o.splits };
  return o as unknown as WireOutcome;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- normalises an untyped wire payload */
export function outcomeFromWire(raw: unknown): RuleOutcome {
  const o = (raw ?? { kind: 'strategy', strategy: 'balanced' }) as Record<string, any>;
  if (o.kind === 'priority_list')
    return {
      kind: 'priority_list',
      courierAccountIds:
        o.courierAccountIds ?? (o.couriers ?? []).map((c: any) => c.courierAccountId),
      mode: o.mode ?? o.couriers?.find((c: any) => c.mode)?.mode ?? undefined,
    };
  if (o.kind === 'weighted_split')
    return { kind: 'weighted_split', splits: o.splits ?? o.couriers ?? [] };
  return o as RuleOutcome;
}

/* eslint-enable @typescript-eslint/no-explicit-any */

const ruleFromWire = (r: AllocationRule): AllocationRule => ({
  ...r,
  outcome: outcomeFromWire(r.outcome),
});
const inputToWire = <T extends Partial<RuleInput>>(r: T) =>
  r.outcome ? { ...r, outcome: outcomeToWire(r.outcome) } : r;

// ---- Order allocation ----

export async function getAllocationOptions(orderId: string): Promise<AllocationOptions> {
  return (await apiClient.get<AllocationOptions>(`/v1/orders/${orderId}/allocation/options`)).data;
}

/** Empty body = take the recommendation; a different choice needs `reason`. */
export async function allocateOrder(
  orderId: string,
  input: AllocateInput = {},
): Promise<AllocationRecord> {
  return (await apiClient.post<AllocationRecord>(`/v1/orders/${orderId}/allocate`, input)).data;
}

export async function deallocateOrder(orderId: string, reason: string): Promise<void> {
  await apiClient.post(`/v1/orders/${orderId}/deallocate`, { reason });
}

/** Empty body = run courier allocation now (courier deferred to pack, addendum A7). */
export async function assignCourier(
  orderId: string,
  input: { courierAccountId?: string; mode?: string; reason?: string; packedWeightG?: number } = {},
): Promise<AllocationRecord> {
  return (await apiClient.post<AllocationRecord>(`/v1/orders/${orderId}/assign-courier`, input))
    .data;
}

/** Addendum A2: release + reserve at the new location, new allocation row. */
export async function changeShipFrom(
  orderId: string,
  input: { locationId: string; reason: string },
): Promise<AllocationRecord> {
  return (await apiClient.post<AllocationRecord>(`/v1/orders/${orderId}/change-ship-from`, input))
    .data;
}

export async function splitOrder(orderId: string, input: SplitInput): Promise<SplitResult> {
  return (await apiClient.post<SplitResult>(`/v1/orders/${orderId}/split`, input)).data;
}

export async function listAllocations(orderId: string): Promise<AllocationRecord[]> {
  return items((await apiClient.get<AllocationRecord[]>(`/v1/orders/${orderId}/allocations`)).data);
}

// ---- Rules ----

export async function listRules(): Promise<AllocationRule[]> {
  return items((await apiClient.get<AllocationRule[]>('/v1/allocation-rules')).data).map(
    ruleFromWire,
  );
}

export async function createRule(input: RuleInput): Promise<AllocationRule> {
  return ruleFromWire(
    (await apiClient.post<AllocationRule>('/v1/allocation-rules', inputToWire(input))).data,
  );
}

export async function updateRule(
  id: string,
  version: number,
  changes: Partial<RuleInput>,
): Promise<AllocationRule> {
  return ruleFromWire(
    (
      await apiClient.patch<AllocationRule>(`/v1/allocation-rules/${id}`, inputToWire(changes), {
        headers: { 'If-Match': String(version) },
      })
    ).data,
  );
}

export async function deleteRule(id: string): Promise<void> {
  await apiClient.delete(`/v1/allocation-rules/${id}`);
}

export async function reorderRules(ids: string[]): Promise<void> {
  await apiClient.put('/v1/allocation-rules/order', { ids });
}

export async function simulateRules(request: SimulateRequest = {}): Promise<SimulationResult> {
  const data = (
    await apiClient.post<SimulationResult>(
      '/v1/allocation-rules/simulate',
      { ...request, rules: request.rules?.map(inputToWire) },
      {
        timeout: 60000,
      },
    )
  ).data;
  return { ...data, rows: data.rows ?? [] };
}

// ---- Courier performance ----

export async function getCourierPerformance(params: {
  from?: string;
  to?: string;
  groupBy: PerformanceGroupBy;
}): Promise<CourierPerformanceRow[]> {
  return items(
    (await apiClient.get<CourierPerformanceRow[]>('/v1/courier-performance', { params })).data,
  );
}

// ---- WMS stand-in and channel → location rules ----

export async function listStockStub(): Promise<StockStubRow[]> {
  return items((await apiClient.get<StockStubRow[]>('/v1/stock-stub')).data);
}

export async function saveStockStub(
  rows: { locationId: string; skuId: string; onHand: number }[],
): Promise<StockStubRow[]> {
  return items((await apiClient.put<StockStubRow[]>('/v1/stock-stub', { rows })).data);
}

export async function getChannelRules(locationId: string): Promise<ChannelRule[]> {
  return items(
    (await apiClient.get<ChannelRule[]>(`/v1/locations/${locationId}/channel-rules`)).data,
  );
}

export async function saveChannelRules(
  locationId: string,
  rules: ChannelRule[],
): Promise<ChannelRule[]> {
  return items(
    (await apiClient.put<ChannelRule[]>(`/v1/locations/${locationId}/channel-rules`, rules)).data,
  );
}
