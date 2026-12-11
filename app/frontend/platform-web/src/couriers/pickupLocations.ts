import { apiClient } from '../api/client';

export type LocationType = 'warehouse' | 'store' | 'dark_store';

export const LOCATION_TYPE_LABELS: Record<LocationType, string> = {
  warehouse: 'Warehouse',
  store: 'Store',
  dark_store: 'Dark store',
};

export interface LocationRegistration {
  courierAccountId: string;
  courierLabel: string;
  provider: string;
  providerName: string;
  status: 'registered' | 'pending' | 'failed' | 'not_registered';
  courierCode: string | null;
  registeredAt: string | null;
}

/** `GET /v1/locations?include=registrations` row. */
export interface PickupLocation {
  id: string;
  code: string;
  name: string;
  type: LocationType;
  address: { line1: string; line2?: string; city: string; state: string; pincode: string };
  pincode: string;
  gstin: string | null;
  isActive: boolean;
  isDefault: boolean;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  version: number;
  registrations: LocationRegistration[];
}

export interface LocationInput {
  code: string;
  name: string;
  type: LocationType;
  address: { line1: string; line2: string; city: string; state: string; pincode: string };
  gstin: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  isDefault: boolean;
  isActive: boolean;
}

export async function listPickupLocations(): Promise<PickupLocation[]> {
  const { data } = await apiClient.get<{ items: PickupLocation[] }>('/v1/locations', {
    params: { include: 'registrations', limit: 200, sort: 'name' },
  });
  return data.items;
}

/** Blank optional text becomes "not set" (create omits it, edit clears it). */
function body(input: Partial<LocationInput>, clear: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };
  for (const key of ['gstin', 'contactName', 'contactPhone', 'contactEmail'] as const) {
    if (key in input && !input[key]?.trim()) out[key] = clear ? null : undefined;
  }
  if (input.address) {
    out.address = { ...input.address, line2: input.address.line2.trim() || undefined };
  }
  return out;
}

export async function createPickupLocation(input: LocationInput): Promise<PickupLocation> {
  return (await apiClient.post<PickupLocation>('/v1/locations', body(input, false))).data;
}

export async function updatePickupLocation(
  id: string,
  input: Partial<LocationInput> & { version?: number },
): Promise<PickupLocation> {
  return (await apiClient.patch<PickupLocation>(`/v1/locations/${id}`, body(input, true))).data;
}
