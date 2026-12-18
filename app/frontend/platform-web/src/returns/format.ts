import { BankDetailsInput, PolicyLine } from './types';

/** Return / refund age, e.g. `5 h` or `3 d`. */
export function ageHoursText(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return '—';
  if (hours < 1) return '<1 h';
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.floor(hours / 24)} d`;
}

export const humanise = (code: string | null | undefined): string =>
  code ? code.charAt(0).toUpperCase() + code.slice(1).replace(/_/g, ' ') : '—';

const ACTOR_KEY = 'oms.desk.user';

/** Who is acting, until login (P10) puts it in the token. Sent as `x-user-id` on approvals. */
export function readActor(): string {
  try {
    return localStorage.getItem(ACTOR_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveActor(name: string): void {
  try {
    if (name) localStorage.setItem(ACTOR_KEY, name);
  } catch {
    // Storage blocked: the name is still sent for this request.
  }
}

const REFUSAL_LABELS: Record<string, string> = {
  unknown_line: 'This line is not on the order',
  not_delivered: 'Not delivered yet',
  qty_exceeds_returnable: 'More units than can still be returned',
  outside_window: 'Return window has ended',
  sku_not_returnable: 'This product cannot be returned',
};

export const refusalText = (line: PolicyLine): string[] =>
  line.refusalLabels?.length
    ? line.refusalLabels
    : line.refusals.map((r) => REFUSAL_LABELS[r] ?? r.replace(/_/g, ' '));

export const bankDetailsValid = (b: BankDetailsInput): boolean =>
  b.accountName.trim().length >= 2 &&
  /^\d{6,18}$/.test(b.accountNumber.trim()) &&
  /^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.ifsc.trim().toUpperCase());

export const cleanBankDetails = (b: BankDetailsInput): BankDetailsInput => ({
  accountName: b.accountName.trim(),
  accountNumber: b.accountNumber.trim(),
  ifsc: b.ifsc.trim().toUpperCase(),
  ...(b.upiId?.trim() ? { upiId: b.upiId.trim() } : {}),
});
