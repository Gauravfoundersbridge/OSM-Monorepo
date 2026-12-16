/** Sub-navigation shared by every inbound screen (spec §6, task.md §10 Inbound). */
export const INBOUND_TABS = [
  { to: 'expected', label: 'Expected receipts' },
  { to: 'grns', label: 'Receipts (GRNs)' },
  { to: 'qc', label: 'QC queue' },
  { to: 'putaway', label: 'Put-away' },
] as const;

/** Today's date as YYYY-MM-DD in the browser's timezone. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Unique id for a device action, so a retried submit is not booked twice (task.md §7.9). */
export function clientEventId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

export const EXPECTATION_KINDS = ['po', 'asn', 'transfer', 'return'] as const;
export const KIND_LABELS: Record<string, string> = {
  po: 'Purchase order',
  asn: 'ASN',
  transfer: 'Transfer',
  return: 'Return',
  blind: 'Blind',
};
