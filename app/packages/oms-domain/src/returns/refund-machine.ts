import { defineMachine } from '../machine';

/** Refund statuses (Build Spec 1 §7.4 tabs, plus `rejected`). */
export const REFUND_STATUSES = [
  'pending_approval',
  'approved',
  'rejected',
  'processing',
  'completed',
  'failed',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const REFUND_SOURCES = ['gateway', 'marketplace', 'bank_transfer', 'store_credit'] as const;
export type RefundSource = (typeof REFUND_SOURCES)[number];

export const REFUND_REASONS = ['return', 'cancellation', 'goodwill', 'partial', 'other'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export type RefundAction = 'approve' | 'reject' | 'execute' | 'complete' | 'fail' | 'retry';

export const refundMachine = defineMachine<RefundStatus, RefundAction, unknown>({
  name: 'refund',
  states: REFUND_STATUSES,
  terminal: ['rejected', 'completed'],
  transitions: [
    { action: 'approve', label: 'Approve', from: ['pending_approval'], to: 'approved' },
    {
      action: 'reject',
      label: 'Reject',
      from: ['pending_approval'],
      to: 'rejected',
      requiresReason: true,
    },
    { action: 'execute', label: 'Execute', from: ['approved'], to: 'processing' },
    { action: 'complete', label: 'Mark completed', from: ['processing'], to: 'completed' },
    { action: 'fail', label: 'Failed', from: ['processing'], to: 'failed', requiresReason: true },
    { action: 'retry', label: 'Retry', from: ['failed'], to: 'processing' },
  ],
});

export interface RefundApprovalSettings {
  /** Refunds up to this amount are approved when created. */
  autoApproveUpToPaise: number;
  /** Refunds above this amount need two approvals by different people. */
  secondApprovalAbovePaise: number;
}

/** Approvals a refund needs (§7.4 "approval chain by amount"): 0, 1 or 2. */
export function approvalsRequired(amountPaise: number, settings: RefundApprovalSettings): number {
  if (amountPaise <= settings.autoApproveUpToPaise) return 0;
  if (amountPaise > settings.secondApprovalAbovePaise) return 2;
  return 1;
}

/** Default refund source for an order (§7.4): marketplace, gateway for prepaid, bank transfer for COD. */
export function defaultRefundSource(input: {
  marketplace: boolean;
  paymentMode: string;
  preferStoreCredit?: boolean;
}): RefundSource {
  if (input.marketplace) return 'marketplace';
  if (input.preferStoreCredit) return 'store_credit';
  return input.paymentMode === 'cod' ? 'bank_transfer' : 'gateway';
}
