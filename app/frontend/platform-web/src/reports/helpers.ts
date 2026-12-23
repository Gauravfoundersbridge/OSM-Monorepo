import { formatPaise } from '../orders/totals';
import { ColumnType, Preset, ReportQuery, ReportRow } from './types';

export const PRESET_LABELS: Record<Preset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last7: 'Last 7 days',
  last30: 'Last 30 days',
  this_month: 'This month',
  last_month: 'Last month',
  custom: 'Custom',
};

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Inclusive from / to dates (local calendar) for a period preset. */
export function presetRange(preset: Preset, today = new Date()): { from: string; to: string } {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const minus = (n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);
  switch (preset) {
    case 'today':
      return { from: iso(d), to: iso(d) };
    case 'yesterday':
      return { from: iso(minus(1)), to: iso(minus(1)) };
    case 'last7':
      return { from: iso(minus(6)), to: iso(d) };
    case 'this_month':
      return { from: iso(new Date(d.getFullYear(), d.getMonth(), 1)), to: iso(d) };
    case 'last_month':
      return {
        from: iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)),
        to: iso(new Date(d.getFullYear(), d.getMonth(), 0)),
      };
    case 'last30':
    case 'custom':
    default:
      return { from: iso(minus(29)), to: iso(d) };
  }
}

/** Query params for `GET /reports/:code` and its CSV export. */
export function reportParams(query: ReportQuery, today = new Date()): Record<string, string> {
  const range =
    query.preset === 'custom' && query.from && query.to
      ? { from: query.from, to: query.to }
      : presetRange(query.preset, today);
  const out: Record<string, string> = { ...range, preset: query.preset };
  if (query.groupBy) out.groupBy = query.groupBy;
  if (query.compare) out.compare = 'previous';
  for (const [k, v] of Object.entries(query.filters ?? {})) if (v) out[k] = v;
  return out;
}

export function formatCell(value: string | number | null | undefined, type: ColumnType): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'number' ? value : Number(value);
  switch (type) {
    case 'paise':
      return Number.isFinite(n) ? formatPaise(n) : String(value);
    case 'percent':
      return Number.isFinite(n) ? `${(Math.round(n * 10) / 10).toFixed(1)}%` : String(value);
    case 'number':
    case 'count':
      return Number.isFinite(n) ? n.toLocaleString('en-IN') : String(value);
    case 'date':
      return new Date(String(value)).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    default:
      return String(value);
  }
}

/** Change vs the comparison period, in percent; null when not computable. */
export function changePercent(
  current: string | number | null | undefined,
  previous: string | number | null | undefined,
): number | null {
  if (current == null || previous == null || current === '' || previous === '') return null;
  const a = Number(current);
  const b = Number(previous);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return ((a - b) / Math.abs(b)) * 100;
}

/** "courier_code" → "Courier code". */
export const humanise = (key: string): string =>
  key.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

export const isNumeric = (type: ColumnType) => type !== 'text' && type !== 'date';

export function totalFor(rows: ReportRow[], key: string): number {
  return rows.reduce((sum, r) => sum + (Number(r[key]) || 0), 0);
}
