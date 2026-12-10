import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SortState } from '../components';
import { humanise } from '../components';

/** Builds Select options from an enum-like list. */
export function options(values: readonly string[]): { value: string; label: string }[] {
  return values.map((value) => ({ value, label: humanise(value) }));
}

export function formatQty(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return Number(value).toLocaleString('en-IN');
}

/** Paise (string or number) → "₹1,234.50". Money stays a string on the wire (task.md §8). */
export function formatPaise(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const rupees = Number(value) / 100;
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export interface ListParams {
  page: number;
  pageSize: number;
  sort: SortState | undefined;
  get: (key: string) => string;
  set: (patch: Record<string, string | number | undefined>) => void;
  /** snake_case query for the API: page, page_size, sort plus the given filter keys. */
  query: (filterKeys: string[]) => Record<string, string | number>;
}

/** List state lives in the URL so filtered views can be shared and survive reloads (§10). */
export function useListParams(defaults: { pageSize?: number; sort?: string } = {}): ListParams {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1) || 1;
  const pageSize = Number(params.get('page_size') ?? defaults.pageSize ?? 50) || 50;
  const sortRaw = params.get('sort') ?? defaults.sort ?? '';
  const [field, direction] = sortRaw.split(':');
  const sort: SortState | undefined = field
    ? { field, direction: direction === 'desc' ? 'desc' : 'asc' }
    : undefined;

  const get = useCallback((key: string) => params.get(key) ?? '', [params]);
  const set = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined || value === '') next.delete(key);
            else next.set(key, String(value));
          }
          // Any filter change returns to page 1.
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const query = (filterKeys: string[]): Record<string, string | number> => {
    const out: Record<string, string | number> = { page, page_size: pageSize };
    if (sort) out.sort = `${sort.field}:${sort.direction}`;
    for (const key of filterKeys) {
      const value = params.get(key);
      if (value) out[key] = value;
    }
    return out;
  };

  return { page, pageSize, sort, get, set, query };
}

/**
 * Fetches bin labels and hands them to the browser: HTML opens in a new tab for printing,
 * ZPL downloads as a file for the label printer.
 */
export async function deliverLabels(
  fetchLabels: (ids: string[], format: 'html' | 'zpl') => Promise<string>,
  binIds: string[],
  format: 'html' | 'zpl',
): Promise<void> {
  const body = await fetchLabels(binIds, format);
  const blob = new Blob([body], { type: format === 'html' ? 'text/html' : 'text/plain' });
  const url = URL.createObjectURL(blob);
  if (format === 'html') {
    window.open(url, '_blank', 'noopener');
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = `bin-labels-${binIds.length}.zpl`;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const ITEM_CLASSES = [
  'general',
  'fragile',
  'liquid',
  'cosmetic',
  'food',
  'supplement',
  'electronics',
  'apparel',
] as const;

/** Tracking flags shown as chips on SKU screens. */
export function skuFlags(s: {
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  isSerialCaptured: boolean;
  isBundle: boolean;
}): string[] {
  return [
    s.isBatchTracked && 'Batch',
    s.isExpiryTracked && 'Expiry',
    s.isSerialCaptured && 'Serial',
    s.isBundle && 'Bundle',
  ].filter(Boolean) as string[];
}

/** Reads an uploaded file as text (FileReader works everywhere, including jsdom). */
export function readFileText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsText(file);
  });
}
