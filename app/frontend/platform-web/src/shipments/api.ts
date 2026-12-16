import { apiClient } from '../api/client';
import {
  CreateShipmentInput,
  ListPage,
  ManifestDetail,
  ManifestRow,
  NotificationRow,
  PackageInput,
  PickupRow,
  PublicTracking,
  ShipmentBulkAction,
  ShipmentBulkResult,
  ShipmentListItem,
  ShipmentPage,
  ShipmentRecord,
  ShippingDashboard,
  TrackingEvent,
  TrackingPageSettings,
} from './types';

/** Query for GET /v1/shipments (design note 05). Empty values are dropped. */
export type ShipmentQuery = Record<string, string | number | boolean | undefined>;

function clean(params: ShipmentQuery): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null),
  ) as Record<string, string | number | boolean>;
}

function asPage<T>(data: Partial<ListPage<T>> | T[]): ListPage<T> {
  if (Array.isArray(data)) return { items: data, nextCursor: null, total: data.length, facets: {} };
  return {
    items: data.items ?? [],
    nextCursor: data.nextCursor ?? null,
    total: data.total ?? data.items?.length ?? 0,
    facets: data.facets ?? {},
  };
}

/** Base URL of the order service, for links that open files in a new tab. */
export function apiUrl(path: string): string {
  const base = (apiClient.defaults.baseURL ?? '').replace(/\/$/, '');
  return `${base}${path}`;
}

export const fileUrl = (fileId: string): string => apiUrl(`/v1/shipping/files/${fileId}`);

/** Downloads a stored file with the tenant header and opens it (labels, manifests, POD). */
export async function openFile(fileId: string, filename?: string): Promise<void> {
  const response = await apiClient.get<Blob>(`/v1/shipping/files/${fileId}`, {
    responseType: 'blob',
    timeout: 30_000,
  });
  const url = URL.createObjectURL(response.data);
  const opened = window.open(url, '_blank');
  if (!opened) {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename ?? 'document';
    link.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---- Shipments ----

export async function listShipments(params: ShipmentQuery): Promise<ShipmentPage> {
  return asPage<ShipmentListItem>(
    (await apiClient.get<ShipmentPage>('/v1/shipments', { params: clean(params) })).data,
  ) as ShipmentPage;
}

export async function exportShipments(params: ShipmentQuery): Promise<Blob> {
  return (
    await apiClient.get<Blob>('/v1/shipments/export', {
      params: clean(params),
      responseType: 'blob',
      timeout: 30_000,
    })
  ).data;
}

export async function getShipment(id: string): Promise<ShipmentRecord> {
  return (await apiClient.get<ShipmentRecord>(`/v1/shipments/${id}`)).data;
}

export async function createShipment(input: CreateShipmentInput): Promise<ShipmentRecord> {
  return (await apiClient.post<ShipmentRecord>('/v1/shipments', input, { timeout: 30_000 })).data;
}

export async function generateLabel(
  id: string,
): Promise<{ awb: string; labelFileId: string; labelZplFileId: string | null }> {
  return (await apiClient.post(`/v1/shipments/${id}/label`, {}, { timeout: 30_000 })).data;
}

export async function bulkShipments(
  action: ShipmentBulkAction,
  ids: string[],
  reason?: string,
): Promise<ShipmentBulkResult> {
  return (
    await apiClient.post<ShipmentBulkResult>(
      '/v1/shipments/bulk',
      { action, ids, reason },
      { timeout: 60_000 },
    )
  ).data;
}

/** Record actions: cancel, change-courier, mark-delivered, mark-lost, convert-rto, reattempt. */
export async function shipmentAction(
  id: string,
  action: string,
  body: Record<string, unknown> = {},
): Promise<ShipmentRecord | unknown> {
  return (await apiClient.post(`/v1/shipments/${id}/${action}`, body, { timeout: 30_000 })).data;
}

export async function updatePackages(id: string, packages: PackageInput[]): Promise<unknown> {
  return (await apiClient.put(`/v1/shipments/${id}/packages`, { packages })).data;
}

export async function listShipmentEvents(id: string): Promise<TrackingEvent[]> {
  const data = (
    await apiClient.get<TrackingEvent[] | { items: TrackingEvent[] }>(`/v1/shipments/${id}/events`)
  ).data;
  return Array.isArray(data) ? data : (data.items ?? []);
}

export async function refreshTracking(id: string): Promise<unknown> {
  return (await apiClient.post(`/v1/shipments/${id}/refresh-tracking`, {}, { timeout: 30_000 }))
    .data;
}

// ---- Manifests ----

export async function listManifests(params: ShipmentQuery): Promise<ListPage<ManifestRow>> {
  return asPage((await apiClient.get('/v1/shipments/manifests', { params: clean(params) })).data);
}

export async function createManifest(input: {
  locationId: string;
  courierAccountId: string;
  pickupDate: string;
}): Promise<ManifestRow> {
  return (await apiClient.post<ManifestRow>('/v1/shipments/manifests', input)).data;
}

export async function getManifest(id: string): Promise<ManifestDetail> {
  return (await apiClient.get<ManifestDetail>(`/v1/shipments/manifests/${id}`)).data;
}

export async function addToManifest(id: string, shipmentIds: string[]): Promise<unknown> {
  return (await apiClient.post(`/v1/shipments/manifests/${id}/items`, { shipmentIds })).data;
}

export async function removeFromManifest(id: string, shipmentId: string): Promise<unknown> {
  return (await apiClient.delete(`/v1/shipments/manifests/${id}/items/${shipmentId}`)).data;
}

export async function closeManifest(id: string): Promise<ManifestRow> {
  return (
    await apiClient.post<ManifestRow>(
      `/v1/shipments/manifests/${id}/close`,
      {},
      { timeout: 30_000 },
    )
  ).data;
}

// ---- Pickups ----

export async function listPickups(params: ShipmentQuery): Promise<ListPage<PickupRow>> {
  return asPage((await apiClient.get('/v1/shipments/pickups', { params: clean(params) })).data);
}

export async function schedulePickup(input: {
  locationId: string;
  courierAccountId: string;
  pickupDate: string;
  slot?: string;
}): Promise<PickupRow> {
  return (await apiClient.post<PickupRow>('/v1/shipments/pickups', input, { timeout: 30_000 }))
    .data;
}

export async function cancelPickup(id: string): Promise<unknown> {
  return (await apiClient.post(`/v1/shipments/pickups/${id}/cancel`, {})).data;
}

// ---- Tracking ----

export async function listTracking(params: ShipmentQuery): Promise<ShipmentPage> {
  return asPage(
    (await apiClient.get('/v1/tracking', { params: clean(params) })).data,
  ) as ShipmentPage;
}

export async function listNotifications(params: ShipmentQuery): Promise<ListPage<NotificationRow>> {
  return asPage(
    (await apiClient.get('/v1/tracking/notifications', { params: clean(params) })).data,
  );
}

export async function getTrackingSettings(): Promise<TrackingPageSettings> {
  return (await apiClient.get<TrackingPageSettings>('/v1/settings/tracking-page')).data;
}

export async function saveTrackingSettings(
  settings: TrackingPageSettings,
): Promise<TrackingPageSettings> {
  return (await apiClient.put<TrackingPageSettings>('/v1/settings/tracking-page', settings)).data;
}

export async function simulateTracking(shipmentId: string, to: string): Promise<unknown> {
  return (await apiClient.post(`/v1/tracking/simulate/${shipmentId}`, { to })).data;
}

/** Public page: no tenant header (the slug names the brand). */
export async function getPublicTracking(slug: string, ref: string): Promise<PublicTracking> {
  return (
    await apiClient.get<PublicTracking>(
      `/v1/public/track/${encodeURIComponent(slug)}/${encodeURIComponent(ref)}`,
      { headers: { 'x-organisation-id': '' } },
    )
  ).data;
}

// ---- Dashboard ----

export async function getShippingDashboard(params: ShipmentQuery): Promise<ShippingDashboard> {
  return (
    await apiClient.get<ShippingDashboard>('/v1/shipping/dashboard', {
      params: clean(params),
      timeout: 20_000,
    })
  ).data;
}
