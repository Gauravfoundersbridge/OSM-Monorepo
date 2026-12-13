import { apiClient } from '../api/client';
import { ListResponse } from '../orders/types';
import {
  LocationCalendar,
  LocationCutoff,
  OrderSettingsResponse,
  SlaBreach,
  SlaBreachQuery,
  SlaDefinition,
  SlaSummary,
} from './types';

function items<T>(data: ListResponse<T> | T[]): T[] {
  return Array.isArray(data) ? data : (data.items ?? []);
}

// ---- Order settings (allocation + sla sections persist from Phase 5) ----

export async function getOrderSettings(): Promise<OrderSettingsResponse> {
  return (await apiClient.get<OrderSettingsResponse>('/v1/settings')).data;
}

export async function patchOrderSettings(
  section: 'allocation' | 'sla',
  version: number | undefined,
  changes: Record<string, unknown>,
): Promise<OrderSettingsResponse> {
  return (
    await apiClient.patch<OrderSettingsResponse>(`/v1/settings/${section}`, changes, {
      headers: version === undefined ? {} : { 'If-Match': String(version) },
    })
  ).data;
}

// ---- Definitions, calendars, cut-offs ----

export async function listSlaDefinitions(): Promise<SlaDefinition[]> {
  return items((await apiClient.get<SlaDefinition[]>('/v1/sla-definitions')).data);
}

export async function saveSlaDefinitions(rows: SlaDefinition[]): Promise<SlaDefinition[]> {
  return items((await apiClient.put<SlaDefinition[]>('/v1/sla-definitions', rows)).data);
}

export async function getLocationCalendar(locationId: string): Promise<LocationCalendar> {
  return (await apiClient.get<LocationCalendar>(`/v1/locations/${locationId}/calendar`)).data;
}

export async function saveLocationCalendar(
  locationId: string,
  calendar: LocationCalendar,
): Promise<LocationCalendar> {
  return (await apiClient.put<LocationCalendar>(`/v1/locations/${locationId}/calendar`, calendar))
    .data;
}

export async function getLocationCutoffs(locationId: string): Promise<LocationCutoff[]> {
  return items((await apiClient.get<LocationCutoff[]>(`/v1/locations/${locationId}/cutoffs`)).data);
}

export async function saveLocationCutoffs(
  locationId: string,
  cutoffs: LocationCutoff[],
): Promise<LocationCutoff[]> {
  return items(
    (await apiClient.put<LocationCutoff[]>(`/v1/locations/${locationId}/cutoffs`, cutoffs)).data,
  );
}

// ---- Breaches and summary ----

export async function listSlaBreaches(
  query: SlaBreachQuery = {},
): Promise<ListResponse<SlaBreach>> {
  const data = (await apiClient.get<ListResponse<SlaBreach>>('/v1/sla/breaches', { params: query }))
    .data;
  return {
    ...data,
    items: data.items ?? [],
    nextCursor: data.nextCursor ?? null,
    total: data.total ?? data.items?.length ?? 0,
    facets: data.facets ?? {},
  };
}

export async function resolveSlaBreach(
  id: string,
  reasonCode: string,
  note?: string,
): Promise<SlaBreach> {
  return (await apiClient.post<SlaBreach>(`/v1/sla/breaches/${id}/resolve`, { reasonCode, note }))
    .data;
}

export async function getSlaSummary(
  params: { from?: string; to?: string } = {},
): Promise<SlaSummary> {
  const data = (await apiClient.get<unknown>('/v1/sla/summary', { params })).data;
  return normaliseSlaSummary(data);
}

const BUCKET_LABELS: Record<string, string> = {
  '0_4h': '0–4 h',
  '4_24h': '4–24 h',
  '1_3d': '1–3 d',
  '3d_plus': '3 d+',
};

const hhmm = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/**
 * The API's summary (`openBreaches: { total, byKind }`, `atRisk: { total, … }`, cut-offs with
 * `cutoffAt`, `ageing.byStatus`, nested `performance`) mapped to the flat shape the SLA screens
 * read. Already-flat input (sample data) passes through unchanged.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- normalises an untyped wire payload */
export function normaliseSlaSummary(raw: unknown): SlaSummary {
  const d = (raw ?? {}) as Record<string, any>;
  const ob = d.openBreaches ?? {};
  const openBreaches = (ob.byKind ??
    (typeof ob.total === 'number' ? {} : ob)) as SlaSummary['openBreaches'];
  const atRisk = typeof d.atRisk === 'number' ? d.atRisk : Number(d.atRisk?.total ?? 0);
  const cutoffsToday = ((d.cutoffsToday ?? []) as Record<string, any>[]).map((c) => ({
    locationId: c.locationId,
    locationName: c.locationName ?? '',
    courierAccountId: c.courierAccountId ?? null,
    courierName: c.courierName ?? null,
    cutoffTime: c.cutoffTime ?? (c.cutoffAt ? hhmm(c.cutoffAt) : '—'),
    pendingOrders: Number(c.pendingOrders ?? 0),
  }));
  const p = d.performance ?? {};
  const pct = (flat: unknown, nested: any) =>
    typeof flat === 'number' ? flat : typeof nested?.pct === 'number' ? nested.pct : null;
  let ageing: SlaSummary['ageing'] = Array.isArray(d.ageing) ? d.ageing : undefined;
  if (!ageing && d.ageing?.byStatus) {
    const buckets: string[] = d.ageing.buckets ?? Object.keys(BUCKET_LABELS);
    ageing = buckets.map((bucket) => ({
      bucket: BUCKET_LABELS[bucket] ?? bucket,
      count: Object.values(d.ageing.byStatus as Record<string, Record<string, number>>).reduce(
        (sum, row) => sum + Number(row?.[bucket] ?? 0),
        0,
      ),
    }));
  }
  const reasons = p.breachesByReason ?? {};
  return {
    openBreaches: openBreaches ?? {},
    atRisk,
    cutoffsToday,
    performance: {
      confirmedInSlaPct: pct(p.confirmedInSlaPct, p.confirmed),
      shippedInSlaPct: pct(p.shippedInSlaPct, p.shipped),
      deliveredInPromisePct: pct(p.deliveredInPromisePct, p.delivered),
    },
    byChannel: d.byChannel,
    byLocation: d.byLocation,
    byCourier: d.byCourier,
    byReason:
      d.byReason ??
      Object.entries(reasons).map(([reasonCode, count]) => ({ reasonCode, count: Number(count) })),
    ageing,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
