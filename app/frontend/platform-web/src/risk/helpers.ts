import { RiskBand } from './types';

/** CSS class of the `.risk` chip used in the orders list (`low` | `mid` | `high` | `none`). */
export function riskTone(
  band: string | null | undefined,
  score: number | null | undefined,
): 'low' | 'mid' | 'high' | 'none' {
  if (band === 'low' || band === 'high') return band;
  if (band === 'medium') return 'mid';
  if (score === null || score === undefined) return 'none';
  // No band from the backend (older rows): use the default thresholds (medium ≥ 40, high ≥ 70).
  return score >= 70 ? 'high' : score >= 40 ? 'mid' : 'low';
}

/** `spill` tone for a band badge on the record. */
export function bandPill(band: RiskBand | string | null | undefined): string {
  return band === 'high' ? 'red' : band === 'medium' ? 'amber' : band === 'low' ? 'green' : 'grey';
}

/** Margin as a percentage of the net price, one decimal; null when the price is zero. */
export function marginPercent(marginPaise: number, netPricePaise: number): number | null {
  if (!netPricePaise) return null;
  return Math.round((marginPaise / netPricePaise) * 1000) / 10;
}

/** Whether the desk can still confirm or cancel the order from the risk panel. */
export const awaitingConfirmation = (status: string | null | undefined): boolean =>
  status === 'awaiting_customer' || status === 'desk_call';

/** Feature values as short readable text for the features table. */
export function featureText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** camelCase / snake_case feature key → "Sentence case". */
export function humanKey(key: string): string {
  const spaced = key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
