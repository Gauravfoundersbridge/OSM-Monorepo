export type OrderStatus =
  | 'new'
  | 'on_hold'
  | 'ready_to_ship'
  | 'courier_assigned'
  | 'pickup_scheduled'
  | 'shipped'
  | 'partially_delivered'
  | 'delivered'
  | 'rto'
  | 'cancelled';

export type PaymentMode = 'prepaid' | 'cod';

export const CANCELLABLE_STATUSES: OrderStatus[] = [
  'new',
  'on_hold',
  'ready_to_ship',
  'courier_assigned',
  'pickup_scheduled',
];

export const STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'New',
  on_hold: 'On hold',
  ready_to_ship: 'Ready to ship',
  courier_assigned: 'Courier assigned',
  pickup_scheduled: 'Pickup scheduled',
  shipped: 'Shipped',
  partially_delivered: 'Partially delivered',
  delivered: 'Delivered',
  rto: 'RTO',
  cancelled: 'Cancelled',
};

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
  lineNumber: number;
  sku: string;
  name: string;
  hsnCode: string | null;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  channel: string;
  channelOrderId: string | null;
  status: OrderStatus;
  paymentMode: PaymentMode;
  currency: string;
  subtotalAmount: string;
  shippingAmount: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  codAmount: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  shippingAddress: Address;
  orderedAt: string;
  cancelledAt: string | null;
  cancellationReason: string | null;
  notes: string | null;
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
  bookedValue: string;
  codPendingValue: string;
  averageOrderValue: string;
  ordersToday: number;
  daily: { date: string; orders: number; value: string }[];
}

export type ImportOutcome = 'created' | 'duplicate' | 'failed';

export interface ImportedOrderResult {
  orderNumber: string;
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
