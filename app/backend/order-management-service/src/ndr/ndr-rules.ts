import type { NdrSettings } from '../settings/order-settings.defaults';
import { FINAL_NDR_STATUSES, NdrAction, NdrCustomerResponse, NdrStatus } from './ndr.entities';

/** Pure NDR rules (design note 07): row actions per status, deadlines, automation decisions. */

export const NDR_ROW_ACTIONS = [
  'contact',
  'reattempt',
  'update_address',
  'rto',
  'mark_fake',
  'courier_ack',
  'assign',
  'note',
  'close',
] as const;
export type NdrRowAction = (typeof NDR_ROW_ACTIONS)[number];

const OPEN_LIKE: readonly NdrStatus[] = ['open', 'awaiting_customer', 'customer_responded'];

export const isFinalNdr = (status: NdrStatus) => FINAL_NDR_STATUSES.includes(status);

export function availableNdrActions(status: NdrStatus): NdrRowAction[] {
  if (OPEN_LIKE.includes(status))
    return [
      'contact',
      'reattempt',
      'update_address',
      'rto',
      'mark_fake',
      'assign',
      'note',
      'close',
    ];
  if (status === 'action_sent') return ['courier_ack', 'rto', 'assign', 'note', 'close'];
  if (status === 'reattempt_scheduled') return ['rto', 'assign', 'note', 'close'];
  return ['note'];
}

export function refusalFor(status: NdrStatus, action: NdrRowAction): string | null {
  if (availableNdrActions(status).includes(action)) return null;
  if (isFinalNdr(status)) return `This NDR is already ${status.replace(/_/g, ' ')}.`;
  return `"${action.replace(/_/g, ' ')}" is not possible while the NDR is ${status.replace(/_/g, ' ')}.`;
}

/** What the courier is asked to do for a customer response. */
export function actionForResponse(response: NdrCustomerResponse): NdrAction {
  if (response === 'cancel') return 'rto';
  if (response === 'new_address') return 'update_address';
  return 'reattempt';
}

const IST_OFFSET_MIN = 330;

/** `YYYY-MM-DD` of the day after `at`, in IST. */
export function nextDayIst(at: Date): string {
  const ist = new Date(at.getTime() + IST_OFFSET_MIN * 60_000);
  ist.setUTCDate(ist.getUTCDate() + 1);
  return ist.toISOString().slice(0, 10);
}

/** Courier's next-attempt cut-off: 18:00 IST the next day after the failed attempt. */
export function deadlineAfter(attemptAt: Date): Date {
  return new Date(`${nextDayIst(attemptAt)}T18:00:00+05:30`);
}

export type AgeBucket = '0_24h' | '24_48h' | '48_72h' | '72h_plus';
export const AGE_BUCKETS: readonly AgeBucket[] = ['0_24h', '24_48h', '48_72h', '72h_plus'];
export function ageBucket(hours: number): AgeBucket {
  if (hours < 24) return '0_24h';
  if (hours < 48) return '24_48h';
  if (hours < 72) return '48_72h';
  return '72h_plus';
}

export interface AutomationFacts {
  status: NdrStatus;
  contactStatus: string;
  attemptNo: number;
  raisedAt: Date;
  lastPromptAt: Date | null;
  reasonCode: string;
  assignedTo: string | null;
}

export type AutomationStep =
  { kind: 'auto_rto'; reason: string } | { kind: 'assign_desk'; reason: string } | null;

/**
 * §7.1 automation: after M failed attempts or K days → RTO; no reply in N hours → desk. A case
 * whose re-attempt is pending with the courier is left alone (the next scan decides).
 */
export function automationStep(c: AutomationFacts, s: NdrSettings, now: Date): AutomationStep {
  if (isFinalNdr(c.status) || c.status === 'reattempt_scheduled' || c.status === 'action_sent')
    return null;
  if (c.reasonCode === 'refused' && s.rtoImmediatelyOnRefused)
    return { kind: 'auto_rto', reason: 'Customer refused the delivery (brand rule: RTO at once).' };
  if (c.attemptNo >= s.autoRtoAfterAttempts)
    return {
      kind: 'auto_rto',
      reason: `${c.attemptNo} failed attempts (limit ${s.autoRtoAfterAttempts}).`,
    };
  const ageDays = (now.getTime() - c.raisedAt.getTime()) / 86_400_000;
  if (ageDays >= s.autoRtoAfterDays)
    return {
      kind: 'auto_rto',
      reason: `Open for ${Math.floor(ageDays)} days (limit ${s.autoRtoAfterDays}).`,
    };
  if (
    c.status === 'awaiting_customer' &&
    c.lastPromptAt &&
    now.getTime() - c.lastPromptAt.getTime() >= s.noReplyAssignAfterHours * 3_600_000
  )
    return {
      kind: 'assign_desk',
      reason: `No reply in ${s.noReplyAssignAfterHours} h; assigned to the NDR desk.`,
    };
  return null;
}
