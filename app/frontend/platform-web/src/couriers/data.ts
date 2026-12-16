import { listLocations } from '../orders/api';
import { SAMPLE_LOCATIONS } from '../orders/sampleOrders';
import { Location, OrderDetail } from '../orders/types';
import { listCourierAccounts, listProviders } from './api';
import { SAMPLE_PROVIDERS, sampleAccounts, sampleDataEnabled } from './sampleCouriers';
import { CourierAccount, CourierProvider, RateQuote, RateRequest } from './types';

export interface Loaded<T> {
  items: T[];
  sample: boolean;
}

/** Runs `load`; falls back to `sample` when it fails or is empty and sample data is on. */
export async function withSample<T>(
  load: () => Promise<T[]>,
  sample: () => T[],
): Promise<Loaded<T>> {
  try {
    const items = await load();
    if (items.length === 0 && sampleDataEnabled()) return { items: sample(), sample: true };
    return { items, sample: false };
  } catch (error) {
    if (sampleDataEnabled()) return { items: sample(), sample: true };
    throw error;
  }
}

export const loadAccounts = (): Promise<Loaded<CourierAccount>> =>
  withSample(() => listCourierAccounts(), sampleAccounts);

export const loadProviders = (): Promise<Loaded<CourierProvider>> =>
  withSample(listProviders, () => SAMPLE_PROVIDERS);

export const loadLocations = (): Promise<Loaded<Location>> =>
  withSample(listLocations, () => SAMPLE_LOCATIONS);

export const rupeesToPaise = (value: string): number | null =>
  value.trim() === '' || Number.isNaN(Number(value)) ? null : Math.round(Number(value) * 100);

export const paiseToRupees = (paise: number | null | undefined): string =>
  paise == null ? '' : String(paise / 100);

export const formatKg = (grams: number | null | undefined): string =>
  grams == null
    ? '—'
    : `${(grams / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;

/** Cheapest and fastest among serviceable quotes (fastest ties go to the cheaper one). */
export function highlights(quotes: RateQuote[]): { cheapest?: RateQuote; fastest?: RateQuote } {
  const ok = quotes.filter((q) => q.serviceable && q.totalPaise != null);
  const byTotal = [...ok].sort((a, b) => (a.totalPaise ?? 0) - (b.totalPaise ?? 0));
  const byTat = [...ok]
    .filter((q) => q.tatDays != null)
    .sort(
      (a, b) => (a.tatDays ?? 0) - (b.tatDays ?? 0) || (a.totalPaise ?? 0) - (b.totalPaise ?? 0),
    );
  return { cheapest: byTotal[0], fastest: byTat[0] };
}

/** Weight used when the order has no estimate yet (design note 04 §6). */
export const DEFAULT_WEIGHT_G = 500;

export function courierOptionsRequest(order: OrderDetail): RateRequest {
  const cod = order.paymentMode === 'cod' || order.codToCollectPaise > 0;
  return {
    shipFromLocationId: order.shipFromLocationId ?? undefined,
    toPincode: order.shippingAddress.pincode,
    weightG: order.weightEstimateG || DEFAULT_WEIGHT_G,
    paymentMode: cod ? 'cod' : 'prepaid',
    codAmountPaise: cod ? order.codToCollectPaise : undefined,
  };
}
