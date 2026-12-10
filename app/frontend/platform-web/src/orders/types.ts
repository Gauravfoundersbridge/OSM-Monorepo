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
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  shippingAddress: Address;
  notes?: string;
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
}

export interface OrderPage {
  items: Order[];
  total: number;
  page: number;
  pageSize: number;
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
