import { createContext, useContext } from 'react';

/** Selected warehouse for location-scoped screens (task.md §10 header switcher). */
export const LOCATION_STORAGE_KEY = 'wms-location';

export function storedLocation(): string {
  try {
    return localStorage.getItem(LOCATION_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function storeLocation(id: string): void {
  try {
    localStorage.setItem(LOCATION_STORAGE_KEY, id);
  } catch {
    /* storage unavailable: selection lasts for this page load only */
  }
}

export interface LocationState {
  locationId: string;
  setLocationId: (id: string) => void;
}

export const LocationContext = createContext<LocationState>({
  locationId: '',
  setLocationId: () => undefined,
});

export function useWmsLocation(): LocationState {
  return useContext(LocationContext);
}
