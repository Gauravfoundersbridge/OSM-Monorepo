import { useReasonCodesQuery } from '../../api/warehouseApi';
import type { AdjustmentKind, ReasonKind, StockState } from '../../api/types';
import { humanise, useToast } from '../../components';

/** Sub-navigation shared by every inventory screen (spec §5.6–5.9). */
export const INVENTORY_TABS = [
  { to: 'stock', label: 'Stock by SKU' },
  { to: 'bins', label: 'Stock by bin' },
  { to: 'batches', label: 'Batches & expiry' },
  { to: 'ledger', label: 'Ledger' },
  { to: 'reservations', label: 'Reservations' },
  { to: 'holds', label: 'Holds' },
  { to: 'adjustments', label: 'Adjustments' },
  { to: 'moves', label: 'Moves' },
  { to: 'replenishment', label: 'Replenishment' },
  { to: 'opening-stock', label: 'Opening stock' },
  { to: 'lookup', label: 'Lookup' },
] as const;

export const STOCK_STATES: StockState[] = [
  'received',
  'qc_hold',
  'available',
  'reserved',
  'picked',
  'packed',
  'returned',
  'damaged',
];

export const ADJUSTMENT_KINDS: AdjustmentKind[] = [
  'count',
  'damage',
  'found',
  'scrap',
  'correction',
];

/** Signed quantity for the kind: found adds, damage and scrap remove, others keep the sign. */
export function signedQty(kind: AdjustmentKind, qty: number): number {
  if (kind === 'found') return Math.abs(qty);
  if (kind === 'damage' || kind === 'scrap') return -Math.abs(qty);
  return qty;
}

/** Mutation result → toast; returns true on success. */
export function useResultToast(): (
  result: { error?: unknown } | { data: unknown },
  success: string,
) => boolean {
  const toast = useToast();
  return (result, success) => {
    if ('error' in result && result.error) {
      toast((result.error as { message?: string }).message ?? 'Request failed', 'error');
      return false;
    }
    toast(success, 'success');
    return true;
  };
}

/** Reason codes of the given kinds as ConfirmDialog / Select options. */
export function useReasonOptions(kinds: ReasonKind[]): { code: string; label: string }[] {
  const { data } = useReasonCodesQuery();
  return (data ?? [])
    .filter((r) => r.isActive && kinds.includes(r.kind))
    .map((r) => ({ code: r.code, label: `${r.label} (${humanise(r.kind)})` }));
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' });
}
