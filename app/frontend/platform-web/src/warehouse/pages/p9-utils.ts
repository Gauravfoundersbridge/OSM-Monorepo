import type { Tone } from '../components';
import { PACK_ERRORS } from './outbound/outbound-utils';

/**
 * Shared helpers for the P9 screens (returns, counts, transfers, kitting): status colours,
 * plain-English headlines for the server's refusals, and small formatters.
 */
export const P9_TONES: Record<string, Tone> = {
  // expected returns / receipts
  expected: 'blue',
  open: 'blue',
  received: 'amber',
  graded: 'green',
  cancelled: 'grey',
  // dispositions
  restock: 'green',
  refurbish: 'amber',
  damaged: 'red',
  claim: 'orange',
  quarantine: 'purple',
  // counts
  active: 'green',
  paused: 'amber',
  archived: 'grey',
  in_progress: 'amber',
  submitted: 'purple',
  completed: 'green',
  match: 'green',
  recount: 'orange',
  pending_approval: 'amber',
  posted: 'green',
  rejected: 'red',
  // transfers
  draft: 'grey',
  approved: 'blue',
  picking: 'amber',
  dispatched: 'teal',
  in_transit: 'teal',
  closed: 'green',
  disputed: 'red',
};

export const P9_LABELS: Record<string, string> = {
  rto: 'RTO',
  in_progress: 'In progress',
  pending_approval: 'Pending approval',
  in_transit: 'In transit',
  lost_in_transit: 'Lost in transit',
  found_at_destination: 'Found at destination',
  short_pick: 'Short pick',
};

/** Plain-English headline for the P9 refusals (task.md §7.8 and the P9 error codes). */
export const P9_ERRORS: Record<string, string> = {
  ...PACK_ERRORS,
  PHOTO_REQUIRED: 'Photo required: grades B to E need at least one photo.',
  GRADE_REQUIRED: 'Grade every item before posting the dispositions.',
  RECOUNT_SAME_USER: 'A recount must be done by someone other than the first counter.',
  TRANSFER_APPROVAL_REQUIRED:
    'Approval required: this transfer is above the value threshold and needs a transfer approver.',
  COMPONENTS_SHORT: 'Components short: there is not enough component stock to execute.',
  APPROVAL_LIMIT_EXCEEDED: 'Above your approval limit: a higher role must approve this variance.',
  SELF_APPROVAL: 'You cannot approve your own count.',
  INVALID_STATE: 'Not allowed in the current status.',
  VERSION_CONFLICT: 'Someone else changed this record. Reload and try again.',
};

/** Days between today and an ISO date (negative = in the past). */
export function daysUntil(date: string | null | undefined, now: Date = new Date()): number | null {
  if (!date) return null;
  const target = new Date(date.length === 10 ? `${date}T00:00:00` : date);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return d.toLocaleDateString('en-IN', { dateStyle: 'medium' });
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return '—';
  return `${Number(value).toFixed(digits)}%`;
}

/** "1 item" / "3 items" */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n.toLocaleString('en-IN')} ${n === 1 ? word : many}`;
}

/** Rupees typed by a user ("12.5") → paise as a string ("1250"); blank → undefined. */
export function rupeesToPaise(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return String(Math.round(n * 100));
}
