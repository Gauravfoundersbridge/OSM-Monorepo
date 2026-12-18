/** Sub-navigation shared by the outbound screens (spec §7.1–7.3, task.md §10 Outbound). */
export const OUTBOUND_TABS = [
  { to: 'ready', label: 'Ready to pick' },
  { to: 'waves', label: 'Waves' },
  { to: 'picklists', label: 'Pick lists' },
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
