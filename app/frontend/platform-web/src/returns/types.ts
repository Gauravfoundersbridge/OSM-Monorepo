// Returns, refunds and RTO (Phase 7; contract in docs/order-management/08-phase-7-returns-rto-refunds-customers.md).

// ---- Returns ----

export const RETURN_STATUSES = [
  'requested',
  'approved',
  'pickup_scheduled',
  'picked_up',
  'in_transit',
  'received',
  'qc_passed',
  'qc_failed',
  'refund_pending',
  'refunded',
  'rejected',
  'closed',
] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];
export type ReturnTab = ReturnStatus | 'open' | 'all';

export const RETURN_STATUS_LABELS: Record<ReturnStatus, string> = {
  requested: 'Requested',
  approved: 'Approved',
  pickup_scheduled: 'Pickup scheduled',
  picked_up: 'Picked up',
  in_transit: 'In transit',
  received: 'Received',
  qc_passed: 'QC passed',
  qc_failed: 'QC failed',
  refund_pending: 'Refund pending',
  refunded: 'Refunded',
  rejected: 'Rejected',
  closed: 'Closed',
};

export const returnStatusTone = (status: string): string =>
  status === 'refunded' || status === 'qc_passed' || status === 'closed'
    ? 'good'
    : status === 'rejected' || status === 'qc_failed'
      ? 'critical'
      : status === 'requested' || status === 'refund_pending'
        ? 'warn'
        : 'info';

export const RETURN_REASONS = [
  'size',
  'damaged',
  'wrong_item',
  'not_as_described',
  'changed_mind',
  'quality',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];
export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  size: 'Size or fit',
  damaged: 'Damaged',
  wrong_item: 'Wrong item',
  not_as_described: 'Not as described',
  changed_mind: 'Changed mind',
  quality: 'Quality',
  other: 'Other',
};

export type ReturnSource = 'desk' | 'customer' | 'marketplace';
export const RETURN_SOURCE_LABELS: Record<ReturnSource, string> = {
  desk: 'Desk',
  customer: 'Customer',
  marketplace: 'Marketplace',
};

export type QcGrade = 'restock' | 'refurbish' | 'scrap';
export const QC_GRADE_LABELS: Record<QcGrade, string> = {
  restock: 'Restock',
  refurbish: 'Refurbish',
  scrap: 'Scrap',
};

export type ReturnActionName =
  | 'approve'
  | 'reject'
  | 'schedule_pickup'
  | 'cancel_pickup'
  | 'mark_received'
  | 'grade'
  | 'issue_refund'
  | 'raise_claim'
  | 'close';

export interface ActionInfo<A extends string = string> {
  action: A;
  label: string;
  enabled: boolean;
  reason?: string;
}

export interface TimelineEntry {
  kind: string;
  summary: string;
  at: string;
  by: string | null;
}

export interface ReturnRow {
  id: string;
  returnNo: string;
  orderId: string;
  orderNo: string;
  channel: string | null;
  source: ReturnSource;
  customerName: string | null;
  customerPhoneMasked?: string | null;
  itemCount: number;
  unitCount: number;
  skus?: string[];
  reasonCode: ReturnReason | string;
  reasonLabel?: string | null;
  status: ReturnStatus;
  requestedAt: string;
  approvedAt?: string | null;
  reverseAwb: string | null;
  reverseCourier: string | null;
  reverseShipmentId?: string | null;
  trackingStatus: string | null;
  receivedAt: string | null;
  qcResult: 'passed' | 'failed' | 'partial' | string | null;
  refundId: string | null;
  refundStatus: RefundStatus | null;
  refundAmountPaise: number | null;
  refundProposalPaise: number | null;
  refundMethod: RefundSource | null;
  claimStatus: string | null;
  ageHours: number;
}

export interface PolicyLine {
  orderLineId: string;
  sku: string;
  qty: number;
  returnableQty: number;
  eligible: boolean;
  refusals: string[];
  refusalLabels?: string[];
  windowEndsAt: string | null;
  paidPaise: number;
  restockingPaise: number;
  refundPaise: number;
}

export interface RefundProposal {
  paidPaise: number;
  orderDiscountSharePaise: number;
  reverseShippingDeductionPaise: number;
  restockingPaise: number;
  cappedByPaise: number;
  refundPaise: number;
}

export interface PolicyResult {
  eligible: boolean;
  reasonAllowed: boolean;
  windowDays: number;
  lines: PolicyLine[];
  proposal: RefundProposal;
}

export interface PolicyCheck extends PolicyResult {
  marketplace: boolean;
  orderLines: {
    orderLineId: string;
    sku: string;
    returnableQty: number;
    deliveredAt: string | null;
  }[];
}

export interface ReturnItem {
  id: string;
  orderLineId?: string;
  lineNo?: number;
  sku: string;
  title: string | null;
  qty: number;
  reasonCode: string | null;
  unitPricePaise: number;
  unitRefundPaise: number;
  qcGrade: QcGrade | null;
  disposition: string | null;
  qcNotes?: string | null;
}

export interface ReverseShipment {
  id: string;
  shipmentNo: string;
  awb: string | null;
  status: string;
  courierCode: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  lastEventStatus?: string | null;
  lastEventAt?: string | null;
  expectedFreightPaise?: number | null;
}

export interface ReturnRecord extends ReturnRow {
  customerComment: string | null;
  photos: string[];
  policy: PolicyResult | null;
  policyOverridden: boolean;
  approvedBy?: string | null;
  rejectedReason?: string | null;
  pickupAddress: Record<string, string | null> | null;
  receivedLocationId?: string | null;
  qcNotes?: string | null;
  claimNote?: string | null;
  closedAt?: string | null;
  version?: number;
  order: {
    id: string;
    orderNo: string;
    status: string;
    paymentMode: string;
    totalPaise: number;
    paidPaise: number;
  } | null;
  items: ReturnItem[];
  reverseShipment: ReverseShipment | null;
  refund: RefundRecord | null;
  timeline: TimelineEntry[];
  actions: ActionInfo<ReturnActionName>[];
}

export interface ReturnListQuery {
  tab?: ReturnTab;
  channel?: string;
  reason?: string;
  source?: string;
  refundMethod?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export interface ReturnPage {
  items: ReturnRow[];
  nextCursor: string | null;
  total?: number;
  facets: { tab?: Partial<Record<ReturnTab, number>> };
}

export interface ReturnSummary {
  pendingApproval: number;
  pendingReceipt: number;
  pendingQc: number;
  refundPending: number;
  reasons30d: { reasonCode: string; label?: string; count: number }[];
}

export interface PickupOption {
  courierAccountId: string;
  label: string;
  provider: string;
  serviceable: boolean;
  reason?: string;
  reversePaise: number | null;
  tatDays: number | null;
}

export interface CreateReturnInput {
  orderId: string;
  source: ReturnSource;
  reasonCode: ReturnReason;
  comment?: string;
  items: { orderLineId: string; qty: number }[];
  overridePolicy?: boolean;
  overrideNote?: string;
}

// ---- Refunds ----

export const REFUND_STATUSES = [
  'pending_approval',
  'approved',
  'processing',
  'completed',
  'failed',
  'rejected',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export type RefundTab = RefundStatus | 'all';
export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  pending_approval: 'Pending approval',
  approved: 'Approved',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
  rejected: 'Rejected',
};
export const refundStatusTone = (status: string): string =>
  status === 'completed'
    ? 'good'
    : status === 'failed' || status === 'rejected'
      ? 'critical'
      : status === 'pending_approval'
        ? 'warn'
        : 'info';

export const REFUND_SOURCES = ['gateway', 'bank_transfer', 'store_credit', 'marketplace'] as const;
export type RefundSource = (typeof REFUND_SOURCES)[number];
export const REFUND_SOURCE_LABELS: Record<RefundSource, string> = {
  gateway: 'Payment gateway',
  bank_transfer: 'Bank transfer',
  store_credit: 'Store credit',
  marketplace: 'Marketplace',
};

export const REFUND_REASONS = ['return', 'cancellation', 'goodwill', 'partial', 'other'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];
export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  return: 'Return',
  cancellation: 'Cancellation',
  goodwill: 'Goodwill',
  partial: 'Partial refund',
  other: 'Other',
};

export type RefundActionName = 'approve' | 'reject' | 'execute' | 'retry' | 'mark_completed';

export interface RefundRow {
  id: string;
  refundNo: string;
  orderId: string;
  orderNo: string;
  returnId: string | null;
  returnNo: string | null;
  channel: string | null;
  customerName: string | null;
  source: RefundSource;
  amountPaise: number;
  reason: RefundReason;
  status: RefundStatus;
  approvalsRequired: number;
  approvalsGiven: number;
  requestedBy: string | null;
  gatewayRefundId: string | null;
  utr: string | null;
  failureReason: string | null;
  createdAt: string;
  executedAt: string | null;
  completedAt: string | null;
  ageHours: number;
}

export interface BankDetailsInput {
  accountName: string;
  accountNumber: string;
  ifsc: string;
  upiId?: string;
}

export interface RefundRecord extends RefundRow {
  note: string | null;
  gateway?: string | null;
  bankDetails: { accountName: string; accountNumberMasked: string; ifsc: string } | null;
  attempts?: number;
  version?: number;
  approvals: {
    decision: 'approved' | 'rejected' | string;
    by: string;
    note: string | null;
    at: string;
  }[];
  timeline: TimelineEntry[];
  actions: ActionInfo<RefundActionName>[];
}

export interface RefundListQuery {
  tab?: RefundTab;
  source?: string;
  reason?: string;
  minPaise?: number;
  maxPaise?: number;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export interface RefundPage {
  items: RefundRow[];
  nextCursor: string | null;
  total?: number;
  totalAmountPaise?: number;
  facets: { tab?: Partial<Record<RefundTab, number>> };
}

export type RefundSummary = Partial<Record<RefundStatus, { count: number; amountPaise: number }>>;

export interface CreateRefundInput {
  orderId: string;
  returnId?: string;
  source?: RefundSource;
  amountPaise: number;
  reason: RefundReason;
  note?: string;
  bankDetails?: BankDetailsInput;
}

export interface BulkResult {
  results: { id: string; ok: boolean; status?: string; error?: string }[];
  succeeded: number;
  failed: number;
}

// ---- RTO ----

export const RTO_TABS = [
  'in_transit',
  'delivered_not_received',
  'received',
  'overdue',
  'claims',
  'all',
] as const;
export type RtoTab = (typeof RTO_TABS)[number];
export const RTO_TAB_LABELS: Record<RtoTab, string> = {
  in_transit: 'In transit',
  delivered_not_received: 'Delivered, not received',
  received: 'Received',
  overdue: 'Overdue',
  claims: 'Claims',
  all: 'All',
};

export type RtoDisposition = 'restock' | 'scrap' | 'missing';
export const RTO_DISPOSITION_LABELS: Record<RtoDisposition, string> = {
  restock: 'Restock',
  scrap: 'Scrap (damaged)',
  missing: 'Missing',
};

export interface RtoRow {
  id: string;
  shipmentId: string;
  shipmentNo: string;
  orderId: string;
  orderNo: string;
  channel: string | null;
  customerName: string | null;
  orderValuePaise?: number;
  paymentMode?: string;
  awb: string | null;
  courierAccountId?: string | null;
  courierName: string | null;
  reason: string | null;
  reasonLabel: string | null;
  initiatedAt: string;
  expectedArrivalDate: string | null;
  deliveredAt: string | null;
  receivedAt: string | null;
  disposition: RtoDisposition | null;
  dispositionNotes?: string | null;
  claimStatus: string | null;
  claimRaisedAt?: string | null;
  expectedRtoPaise: number | null;
  shipmentStatus?: string;
  lastEventStatus: string | null;
  lastEventAt?: string | null;
  destinationCity?: string | null;
  overdue: boolean;
  ageDays: number;
}

export interface RtoPage {
  items: RtoRow[];
  nextCursor: string | null;
  total?: number;
  facets: { tab?: Partial<Record<RtoTab, number>> };
}

export interface RtoSummary {
  inTransit: number;
  awaitingReceipt: number;
  claims: number;
  rtoFreightPaise: number;
  /** Percent (26.7 = 26.7%). */
  rtoRate30d: number | null;
  byReason: { reason: string; label?: string; count: number }[];
  byCourier: { courier: string; n: number }[];
}

export interface RtoListQuery {
  tab?: RtoTab;
  courierAccountId?: string;
  reason?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

// ---- Settings ----

export interface ReturnsSettings {
  returnWindowDays: number;
  windowByChannel: Record<string, number>;
  autoApprove: boolean;
  autoApproveMaxPaise: number;
  allowedReasons: ReturnReason[];
  nonReturnableSkus: string[];
  reverseShippingDeductionPaise: number;
  restockingFeePercent: number;
  requireQc: boolean;
  refundOnPickup: boolean;
  refundMethodDefault: 'original_payment' | 'store_credit';
  returnLocationId: string | null;
}

export const DEFAULT_RETURNS_SETTINGS: ReturnsSettings = {
  returnWindowDays: 7,
  windowByChannel: {},
  autoApprove: false,
  autoApproveMaxPaise: 300000,
  allowedReasons: [...RETURN_REASONS],
  nonReturnableSkus: [],
  reverseShippingDeductionPaise: 0,
  restockingFeePercent: 0,
  requireQc: true,
  refundOnPickup: false,
  refundMethodDefault: 'original_payment',
  returnLocationId: null,
};

export interface RefundsSettings {
  autoApproveUpToPaise: number;
  secondApprovalAbovePaise: number;
}

export const DEFAULT_REFUNDS_SETTINGS: RefundsSettings = {
  autoApproveUpToPaise: 100000,
  secondApprovalAbovePaise: 2000000,
};

export interface RtoSettings {
  claimAfterDays: number;
  rtoTatDaysByProvider: Record<string, number>;
  defaultRtoTatDays: number;
}

export const DEFAULT_RTO_SETTINGS: RtoSettings = {
  claimAfterDays: 7,
  rtoTatDaysByProvider: {},
  defaultRtoTatDays: 7,
};

export interface SettingsSections {
  returns: ReturnsSettings;
  refunds: RefundsSettings;
  rto: RtoSettings;
}
