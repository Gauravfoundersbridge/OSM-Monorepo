// NDR management (Phase 6, Build Spec 1 §7.1; contract in docs/order-management/07-phase-6-ndr.md).

export const NDR_TABS = [
  'open',
  'awaiting_customer',
  'customer_responded',
  'action_sent',
  'reattempt_scheduled',
  'converted_to_rto',
  'delivered_after_ndr',
  'closed',
] as const;
export type NdrStatus = (typeof NDR_TABS)[number];
export type NdrTab = NdrStatus | 'all';

export const NDR_TAB_LABELS: Record<NdrStatus, string> = {
  open: 'Open',
  awaiting_customer: 'Awaiting customer',
  customer_responded: 'Customer responded',
  action_sent: 'Action sent',
  reattempt_scheduled: 'Re-attempt scheduled',
  converted_to_rto: 'Converted to RTO',
  delivered_after_ndr: 'Delivered after NDR',
  closed: 'Closed',
};

export const FINAL_NDR_STATUSES: readonly NdrStatus[] = [
  'converted_to_rto',
  'delivered_after_ndr',
  'closed',
];

export type ContactStatus =
  'none' | 'message_sent' | 'delivered' | 'read' | 'replied' | 'no_reply' | 'call_logged';

export const CONTACT_STATUS_LABELS: Record<ContactStatus, string> = {
  none: 'Not contacted',
  message_sent: 'Message sent',
  delivered: 'Delivered',
  read: 'Read',
  replied: 'Replied',
  no_reply: 'No reply',
  call_logged: 'Call logged',
};

export type CustomerResponse = 'deliver_on_date' | 'new_address' | 'cancel';
export const CUSTOMER_RESPONSE_LABELS: Record<CustomerResponse, string> = {
  deliver_on_date: 'Deliver again on date',
  new_address: 'New address',
  cancel: 'Cancel',
};

export type NdrAction = 'reattempt' | 'update_address' | 'rto';
export const NDR_ACTION_LABELS: Record<NdrAction, string> = {
  reattempt: 'Re-attempt',
  update_address: 'Address update',
  rto: 'RTO',
};

export type ActionChannel = 'api' | 'email' | 'log';
export type CourierAck = 'pending' | 'accepted' | 'rejected';

/** Normalised NDR reasons (ClickPost buckets + spec's fake attempt). */
export const NDR_REASON_LABELS: Record<string, string> = {
  customer_unavailable: 'Customer unavailable',
  customer_not_contactable: 'Phone unreachable',
  refused: 'Refused',
  future_delivery: 'Future delivery requested',
  address_issue: 'Address incomplete',
  cod_not_ready: 'COD not ready',
  otp_not_provided: 'OTP not provided',
  open_delivery_requested: 'Open delivery requested',
  entry_restricted: 'Entry restricted',
  out_of_delivery_area: 'Out of delivery area',
  self_collect: 'Self collect',
  cancelled_by_customer: 'Cancelled by customer',
  office_closed: 'Office closed',
  weather_or_disruption: 'Weather / disruption',
  shipment_damaged: 'Shipment damaged',
  courier_issue: 'Courier issue',
  fake_attempt_suspected: 'Fake attempt suspected',
  other: 'Other',
};

export const reasonLabel = (code: string | null | undefined, label?: string | null): string =>
  label || (code ? (NDR_REASON_LABELS[code] ?? code.replace(/_/g, ' ')) : '—');

export const CALL_OUTCOMES = [
  'answered_will_accept',
  'answered_reschedule',
  'answered_new_address',
  'answered_cancel',
  'no_answer',
  'switched_off',
  'wrong_number',
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  answered_will_accept: 'Answered — will accept tomorrow',
  answered_reschedule: 'Answered — wants another date',
  answered_new_address: 'Answered — gave a new address',
  answered_cancel: 'Answered — wants to cancel',
  no_answer: 'No answer',
  switched_off: 'Switched off',
  wrong_number: 'Wrong number',
};

export type NdrActionName =
  | 'contact'
  | 'reattempt'
  | 'update_address'
  | 'rto'
  | 'mark_fake'
  | 'courier_ack'
  | 'assign'
  | 'note'
  | 'close';

export interface NdrCaseRow {
  id: string;
  shipmentId: string;
  orderId: string;
  orderNo: string;
  awb: string | null;
  courierAccountId: string | null;
  courierName: string | null;
  attemptNo: number;
  reasonCode: string | null;
  reasonLabel?: string | null;
  courierReasonRaw: string | null;
  raisedAt: string;
  lastAttemptAt: string | null;
  ageHours: number;
  status: NdrStatus;
  contactStatus: ContactStatus;
  customerResponse: CustomerResponse | null;
  action: NdrAction | null;
  actionSentAt: string | null;
  actionChannel: ActionChannel | null;
  courierAck: CourierAck | null;
  deadlineAt: string | null;
  codAmountPaise: number;
  orderValuePaise: number;
  paymentMode?: string | null;
  priority: boolean;
  fakeAttempt: boolean;
  assignedTo: string | null;
  locationId: string | null;
  locationName: string | null;
  destinationPincode: string | null;
  destinationCity: string | null;
  channel: string | null;
}

export interface NdrAttempt {
  attemptNo: number;
  at: string;
  reasonCode: string | null;
  reasonLabel?: string | null;
  courierRemark: string | null;
  location: string | null;
}

export interface NdrContact {
  id: string;
  channel: 'whatsapp' | 'sms' | 'email' | 'call';
  direction: 'out' | 'in';
  template: string | null;
  status: string;
  outcome: string | null;
  body: Record<string, unknown> | null;
  createdAt: string;
  createdBy: string | null;
}

export interface NdrEvent {
  id: string;
  kind: string;
  summary: string;
  data: Record<string, unknown> | null;
  at: string;
  by: string | null;
}

export interface NdrCaseRecord extends NdrCaseRow {
  customer?: {
    name: string | null;
    phoneMasked: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
  } | null;
  shippingAddress?: Record<string, string | null> | null;
  responsePayload: Record<string, unknown> | null;
  actionPayload: Record<string, unknown> | null;
  courierReference: string | null;
  outcome: string | null;
  closedAt: string | null;
  fakeAttemptNote: string | null;
  version: number;
  attempts: NdrAttempt[];
  contacts: NdrContact[];
  events: NdrEvent[];
  availableActions: NdrActionName[];
}

export interface NdrListQuery {
  tab?: NdrTab;
  courierAccountId?: string;
  reason?: string;
  attempt?: string;
  ageBucket?: string;
  responseStatus?: string;
  locationId?: string;
  pincode?: string;
  assignedTo?: string;
  priority?: boolean;
  q?: string;
  sort?: string;
  cursor?: string;
  limit?: number;
}

export interface NdrPage {
  items: NdrCaseRow[];
  nextCursor: string | null;
  total?: number;
  facets?: { tab?: Partial<Record<NdrStatus | 'all', number>> };
  sample?: boolean;
}

export const AGE_BUCKETS = ['0_24h', '24_48h', '48_72h', '72h_plus'] as const;
export const AGE_BUCKET_LABELS: Record<(typeof AGE_BUCKETS)[number], string> = {
  '0_24h': '0–24 h',
  '24_48h': '24–48 h',
  '48_72h': '48–72 h',
  '72h_plus': '72 h+',
};

export interface NdrSummary {
  open: number;
  byTab: Partial<Record<NdrStatus, number>>;
  byAge: Partial<Record<(typeof AGE_BUCKETS)[number], number>>;
  byReason: { reasonCode: string; label?: string; count: number }[];
  byCourier: {
    courierAccountId: string;
    name: string;
    cases: number;
    deliveredAfterNdr: number;
    rto: number;
    conversionRate: number | null;
  }[];
  byAttempt: Partial<Record<'1' | '2' | '3+', number>>;
  responseRate: number | null;
  avgHoursToAction: number | null;
  conversionRate: number | null;
  rtoSavedPaise: number;
  fakeAttemptRate: number | null;
}

export type NdrBulkAction = 'prompt' | 'reattempt' | 'rto' | 'assign';

export interface NdrBulkResult {
  results: { id: string; ok: boolean; status?: string; error?: string }[];
  succeeded: number;
  failed: number;
}

export interface AddressInput {
  line1: string;
  line2?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode: string;
  phone?: string;
}

export type ReplyButton = 'deliver_tomorrow' | 'change_address' | 'cancel_order';

export interface NdrSettings {
  autoPrompt: boolean;
  promptChannels: ('whatsapp' | 'sms' | 'email')[];
  autoActionOnReply: boolean;
  noReplyAssignAfterHours: number;
  autoRtoAfterAttempts: number;
  autoRtoAfterDays: number;
  rtoImmediatelyOnRefused: boolean;
  priorityValuePaise: number;
  defaultReattemptSlot: string | null;
  courierNdrEmails: Record<string, string>;
}

export const DEFAULT_NDR_SETTINGS: NdrSettings = {
  autoPrompt: true,
  promptChannels: ['whatsapp'],
  autoActionOnReply: true,
  noReplyAssignAfterHours: 4,
  autoRtoAfterAttempts: 3,
  autoRtoAfterDays: 7,
  rtoImmediatelyOnRefused: false,
  priorityValuePaise: 500000,
  defaultReattemptSlot: null,
  courierNdrEmails: {},
};
