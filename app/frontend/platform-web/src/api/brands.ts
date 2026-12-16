/**
 * Brands (client answer 11 Dec 2026): the platform serves several brands, each one organisation
 * (tenant) with its own couriers, rate cards and pickup addresses. Until real login (B-14) puts the
 * organisation in the token, the header switcher picks which brand the screens work on.
 */

export interface Brand {
  id: string;
  name: string;
}

/** Development brands when no BRANDS / VITE_BRANDS config is given. */
export const DEV_BRANDS: Brand[] = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'Demo Brand' },
  { id: '00000000-0000-4000-8000-000000000002', name: 'Urban Threads' },
];

const STORAGE_KEY = 'oms-brand';

function parseBrands(raw: unknown): Brand[] | null {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(value)) return null;
    const brands = value.filter(
      (b): b is Brand =>
        !!b && typeof b === 'object' && typeof b.id === 'string' && typeof b.name === 'string',
    );
    return brands.length ? brands : null;
  } catch {
    return null;
  }
}

/** Brands from env.js (`BRANDS`), then `VITE_BRANDS`, then the development pair (dev builds only). */
export function configuredBrands(): Brand[] {
  return (
    parseBrands(window.__ENV__?.BRANDS) ??
    parseBrands(import.meta.env.VITE_BRANDS) ??
    (import.meta.env.DEV ? DEV_BRANDS : [])
  );
}

/** The brand chosen in the switcher, if it is still one of the configured brands. */
export function selectedBrandId(): string | null {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  return stored && configuredBrands().some((b) => b.id === stored) ? stored : null;
}

export function selectBrand(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Storage blocked (private window): the choice lasts only until reload.
  }
}
