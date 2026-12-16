import { SHIPMENT_STATUS_LABELS, ShipmentStatus } from './types';

export const kg = (grams: number | null | undefined): string =>
  grams == null
    ? '—'
    : `${(grams / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;

export const pct = (value: number | null | undefined): string =>
  value == null || Number.isNaN(value)
    ? '—'
    : `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

export const statusLabel = (status: string): string =>
  SHIPMENT_STATUS_LABELS[status as ShipmentStatus] ?? status.replace(/_/g, ' ');

/** "3 d 4 h" since a timestamp — age in current status (§6.2). */
export function age(iso: string | null | undefined): string {
  if (!iso) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes} m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days} d ${rest} h` : `${days} d`;
}

export const shortDate = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      })
    : '—';

export const dateTime = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const todayIso = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
