/** Sub-navigation shared by the outbound screens (spec §7.1–7.5, task.md §10 Outbound). */
export const OUTBOUND_TABS = [
  { to: 'ready', label: 'Ready to pick' },
  { to: 'waves', label: 'Waves' },
  { to: 'picklists', label: 'Pick lists' },
  { to: 'pack', label: 'Pack queue' },
  { to: 'packed', label: 'Packed' },
  { to: 'manifests', label: 'Manifests' },
  { to: 'dispatch-log', label: 'Dispatch log' },
] as const;

export const PICK_MODE_LABELS: Record<string, string> = {
  auto: 'Auto (batch + cluster)',
  single: 'Single order',
  batch: 'Batch (one SKU)',
  cluster: 'Cluster (cart)',
};

/** "a, b , c" → ["a", "b", "c"]; empty → undefined (no filter). */
export function splitList(value: string): string[] | undefined {
  const items = value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  return items.length ? items : undefined;
}

/** Picked + short against the list's units, as a whole percent. */
export function progressPct(units: number, picked: number, short: number): number {
  if (!units) return 0;
  return Math.min(100, Math.round(((picked + short) / units) * 100));
}

/** Grams as "1,234 g"; null → "—". */
export function formatGrams(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${Math.round(value).toLocaleString('en-IN')} g`;
}

/** Splits the backend's `"CODE: detail"` error message into its code and the detail. */
export function errorParts(message: string): { code: string | null; detail: string } {
  const match = /^([A-Z][A-Z0-9_]+):\s*([\s\S]*)$/.exec(message);
  return match ? { code: match[1], detail: match[2] } : { code: null, detail: message };
}

/** Plain-English headline for the pack and dispatch refusals (task.md §7.7). */
export const PACK_ERRORS: Record<string, string> = {
  WRONG_SKU: 'Wrong item: this is not on the order. Put it aside.',
  WRONG_BATCH: 'Wrong batch: scan a unit from the batch that was picked.',
  OVER_PACK: 'Too many: everything of this item is already packed.',
  BUNDLE_INCOMPLETE: 'Bundle incomplete: every component of the bundle must be in this box.',
  WEIGHT_OUT_OF_TOLERANCE: 'Weight outside tolerance: re-weigh, or a supervisor overrides it.',
  PHOTO_REQUIRED: 'Photo required: take a photo of the sealed box first.',
  LABEL_REQUIRED: 'Label required: print the label before closing the box.',
  AWB_MISMATCH: 'AWB mismatch: the scanned label is not this package’s label.',
  WRONG_COURIER: 'Wrong courier: this package belongs on another courier’s manifest.',
  MANIFEST_EXCEPTIONS: 'Packages not scanned: accept the exceptions with a reason to close.',
  ALREADY_MANIFESTED: 'Already manifested: this package cannot be unpacked (it becomes an RTO).',
};

/** Error message from an RTK Query result, or null on success. */
export function resultError(result: { error?: unknown } | { data: unknown }): string | null {
  if ('error' in result && result.error)
    return (result.error as { message?: string }).message ?? 'Request failed';
  return null;
}

/** Opens a base64 PDF (label + invoice) in a new tab through a blob URL. */
export function openPdfBase64(pdfBase64: string): void {
  const bytes = Uint8Array.from(atob(pdfBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** "2 of 3" */
export function packageOf(p: { packageNo: number; packageCount: number }): string {
  return `${p.packageNo} of ${p.packageCount}`;
}
