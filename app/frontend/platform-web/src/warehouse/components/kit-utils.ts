/** Non-component helpers shared by the kit (kept apart for React Fast Refresh). */
export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'teal' | 'grey' | 'orange';

/** One palette per stock state / status (Nisha-update §11). Colour always comes with text. */
export const STATUS_TONES: Record<string, Tone> = {
  available: 'green',
  reserved: 'blue',
  qc_hold: 'amber',
  received: 'amber',
  damaged: 'red',
  returned: 'purple',
  dispatched: 'teal',
  in_transit: 'teal',
  picked: 'blue',
  packed: 'blue',
  scrapped: 'grey',
  active: 'green',
  blocked: 'red',
  full: 'orange',
  closed: 'grey',
  pending: 'amber',
  approved: 'green',
  rejected: 'red',
  ok: 'green',
  down: 'red',
};

const LABELS: Record<string, string> = { qc_hold: 'QC hold', qc: 'QC', ops_head: 'Ops head' };

export function humanise(value: string): string {
  return LABELS[value] ?? value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Bin/zone utilisation: green < 80%, amber 80–99%, red ≥ 100%, striped when over capacity. */
export function capacityLevel(pct: number): 'ok' | 'warn' | 'full' | 'over' {
  if (pct > 100) return 'over';
  if (pct >= 100) return 'full';
  if (pct >= 80) return 'warn';
  return 'ok';
}

export const PAGE_SIZES = [25, 50, 100, 200];
