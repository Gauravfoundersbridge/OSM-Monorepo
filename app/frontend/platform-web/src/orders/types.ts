/** Order statuses (Build Spec 1 §4; mirrors @oms/oms-domain). */
export type OrderStatus =
  | 'received'
  | 'pending_confirmation'
  | 'confirmed'
  | 'on_hold'
  | 'allocated'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'rto'
  | 'returned'
  | 'completed'
  | 'cancelled';

export type PaymentMode = 'cod' | 'prepaid' | 'credit' | 'partial';
export type PaymentStatus = 'pending' | 'paid' | 'partially_paid' | 'refunded';
export type LineStatus =
  'open' | 'allocated' | 'packed' | 'shipped' | 'delivered' | 'cancelled' | 'returned';

/** Statuses the order status machine lets an order be cancelled from (packed needs a WMS unpack). */
export const CANCELLABLE_STATUSES: OrderStatus[] = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
];

export const STATUS_LABELS: Record<OrderStatus, string> = {
  received: 'Received',
  pending_confirmation: 'Pending confirmation',
  confirmed: 'Confirmed',
  on_hold: 'On hold',
  allocated: 'Allocated',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  rto: 'RTO',
  returned: 'Returned',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const PAYMENT_LABELS: Record<PaymentMode, string> = {
  cod: 'COD',
  prepaid: 'Prepaid',
  credit: 'Credit',
  partial: 'Partial',
};

export const CANCEL_REASONS = [
  ['customer_request', 'Customer asked to cancel'],
  ['duplicate', 'Duplicate order'],
  ['address_unserviceable', 'Address not serviceable'],
  ['payment_failed', 'Payment failed'],
  ['out_of_stock', 'Out of stock'],
  ['fraud_suspected', 'Fraud suspected'],
  ['other', 'Other'],
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number][0];

export interface Address {
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  country?: string;
}

export interface OrderLineInput {
  sku: string;
  name: string;
  hsnCode?: string;
  quantity: number;
  unitPrice: number;
  discountAmount?: number;
  taxRate?: number;
  weightGrams?: number;
}

export interface CreateOrderInput {
  orderNumber?: string;
  paymentMode: PaymentMode;
  shippingAmount?: number;
  discountAmount?: number;
  /** Rupees in the form; sent as paise. */
  codChargeAmount?: number;
  giftwrapAmount?: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  shippingAddress: Address;
  billingAddress?: Address;
  notes?: string;
  customerNote?: string;
  priority?: boolean;
  isGift?: boolean;
  isB2b?: boolean;
  poNumber?: string;
  poDate?: string;
  paymentTermsDays?: number;
  shipFromLocationId?: string;
  promiseDate?: string;
  tags?: string[];
  lines: OrderLineInput[];
}

export interface OrderLine {
  id: string;
  lineNo: number;
  sku: string;
  titleSnapshot: string;
  hsnCode: string | null;
  status: LineStatus;
  qtyOrdered: number;
  qtyCancelled: number;
  qtyShipped: number;
  qtyDelivered: number;
  qtyReturned: number;
  unitPricePaise: number;
  discountPaise: number;
  taxRate: string;
  taxPaise: number;
  lineTotalPaise: number;
}

/** Order as the API returns it; money in paise (₹1 = 100). */
export interface Order {
  id: string;
  orderNo: string;
  channel: string;
  channelOrderId: string | null;
  source: string;
  status: OrderStatus;
  orderDate: string;
  paymentMode: PaymentMode;
  paymentStatus: PaymentStatus;
  currency: string;
  subtotalPaise: number;
  discountPaise: number;
  shippingChargedPaise: number;
  codChargePaise: number;
  giftwrapPaise: number;
  taxPaise: number;
  totalPaise: number;
  paidPaise: number;
  codToCollectPaise: number;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  shippingAddress: Address;
  priority: boolean;
  isB2b: boolean;
  isGift: boolean;
  tags: string[];
  exceptions: string[];
  cancelledAt: string | null;
  cancelReasonCode: string | null;
  cancelNote: string | null;
  notes: string | null;
  version: number;
  lines?: OrderLine[];
  /** Fields below arrive with the Phase 1 order model; optional so older payloads still render. */
  channelOrderNo?: string | null;
  billingAddress?: Address | null;
  shipFromLocationId?: string | null;
  poNumber?: string | null;
  poDate?: string | null;
  paymentTermsDays?: number | null;
  promiseDate?: string | null;
  shipBy?: string | null;
  /** Phase 5 SLA stamps: confirm deadline and the breach flag the SLA job keeps. */
  processBy?: string | null;
  slaBreached?: boolean;
  /** Set on split parents; they are no longer actionable. */
  isSplitParent?: boolean;
  parentOrderId?: string | null;
  riskScore?: number | null;
  riskBand?: string | null;
  riskReasons?: string[] | null;
  /** Phase 9 COD verification: `awaiting_customer` (WhatsApp) or `desk_call` while pending. */
  confirmationStatus?: string | null;
  invoiceId?: string | null;
  invoiceNo?: string | null;
  holdReasonCode?: string | null;
  customerNote?: string | null;
  expectedMarginPaise?: number | null;
  weightEstimateG?: number | null;
  createdAt?: string;
  updatedAt?: string;
  /** Number of lines when the list does not embed them. */
  lineCount?: number;
  /** Total units across lines (list endpoint). */
  unitCount?: number;
  /** Set on rows made up by the sample-data fallback (never sent by the API). */
  sample?: boolean;
}

/** Shared list shape (contract: every list endpoint). */
export interface ListResponse<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
  facets: { status?: Record<string, number>; exception?: Record<string, number> };
  /** Legacy page mode only. */
  page?: number;
  pageSize?: number;
  /** True when the rows are the made-up sample fallback. */
  sample?: boolean;
}

export type OrderPage = ListResponse<Order>;

/** One entry of the order action bar, from the status machine (`availableActions`). */
export interface OrderAction {
  action: string;
  label: string;
  enabled: boolean;
  reason?: string;
}

export interface ActiveHold {
  reasonCode: string;
  note: string | null;
  placedAt: string;
}

export interface OrderDetail extends Order {
  actions?: OrderAction[];
  activeHold?: ActiveHold | null;
}

export interface Reason {
  code: string;
  label: string;
}

export interface Reasons {
  cancel: Reason[];
  hold: Reason[];
}

export type BulkAction =
  | 'confirm'
  | 'hold'
  | 'release'
  | 'cancel'
  | 'allocate'
  | 'allocate_to_location'
  | 'assign_courier';

export interface BulkItemResult {
  id: string;
  ok: boolean;
  status?: OrderStatus;
  error?: string;
}

export interface BulkResult {
  results: BulkItemResult[];
  succeeded: number;
  failed: number;
}

export type TimelineKind = 'status' | 'line_status' | 'note' | 'event' | 'edit';

export interface TimelineItem {
  at: string;
  kind: TimelineKind;
  title: string;
  detail?: string;
  by?: string | null;
  source?: string | null;
}

export interface OrderNote {
  id: string;
  body: string;
  pinned: boolean;
  createdBy: string | null;
  createdAt: string;
}

export interface Location {
  id: string;
  code?: string;
  name: string;
  city?: string;
  state?: string;
  pincode?: string;
  isDefault?: boolean;
}

export interface Sku {
  id: string;
  sku: string;
  title: string;
  hsnCode?: string | null;
  mrpPaise?: number | null;
  pricePaise?: number | null;
  taxRate?: number | string | null;
  weightG?: number | null;
}

export interface PincodeInfo {
  pincode: string;
  city: string;
  district?: string;
  state: string;
  zone?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  city?: string | null;
  state?: string | null;
  orderCount?: number;
  lifetimeValuePaise?: number;
  firstOrderAt?: string | null;
  lastOrderAt?: string | null;
  tags?: string[];
  sample?: boolean;
}

export interface ImportPreviewError {
  row: number;
  field: string;
  message: string;
}

export interface ImportPreview {
  jobId?: string;
  previewId?: string;
  columns: string[];
  suggestedMapping: Record<string, string>;
  sampleRows: Record<string, string>[] | string[][];
  rowCount: number;
  errors: ImportPreviewError[];
}

export type ImportJobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface ImportJob {
  jobId?: string;
  status: ImportJobStatus;
  total: number;
  created: number;
  duplicates: number;
  failed: number;
  errorsFileUrl?: string;
}

export interface ImportMapping {
  id?: string;
  name: string;
  mapping: Record<string, string>;
}

export interface OrderStats {
  totalOrders: number;
  byStatus: Partial<Record<OrderStatus, number>>;
  byPaymentMode: Partial<Record<PaymentMode, number>>;
  bookedPaise: number;
  codPendingPaise: number;
  averageOrderPaise: number;
  ordersToday: number;
  daily: { date: string; orders: number; valuePaise: number }[];
}

export type ImportOutcome = 'created' | 'duplicate' | 'failed';

export interface ImportedOrderResult {
  orderNo: string;
  lines: number[];
  outcome: ImportOutcome;
  orderId?: string;
  errors?: string[];
}

export interface ImportSummary {
  totalRows: number;
  totalOrders: number;
  created: number;
  duplicates: number;
  failed: number;
  results: ImportedOrderResult[];
}

/** Exception flags on an order (§5.1 Exceptions tab). */
export const EXCEPTION_LABELS: Record<string, string> = {
  unmapped_sku: 'Unmapped SKU',
  invalid_address: 'Invalid address',
  failed_label: 'Failed label',
  sync_error: 'Sync error',
};

export const SOURCE_LABELS: Record<string, string> = {
  channel: 'Channel',
  manual: 'Manual',
  b2b: 'B2B',
  import: 'Import',
  api: 'API',
};

/** Status tabs are system views (§5.1); Returned and Completed added so no status is hidden. */
export const ORDER_TABS: { key: string; label: string }[] = [
  { key: '', label: 'All' },
  { key: 'received', label: 'Received' },
  { key: 'pending_confirmation', label: 'Pending confirmation' },
  { key: 'on_hold', label: 'On hold' },
  { key: 'confirmed', label: 'Ready to allocate' },
  { key: 'allocated', label: 'At warehouse' },
  { key: 'packed', label: 'Packed' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'rto', label: 'RTO' },
  { key: 'returned', label: 'Returned' },
  { key: 'completed', label: 'Completed' },
  { key: 'exceptions', label: 'Exceptions' },
];
