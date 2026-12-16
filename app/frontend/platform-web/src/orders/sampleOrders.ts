/**
 * Made-up orders for the order screens, used only when sample data is on (see `sampleDataEnabled`)
 * and the API fails or has nothing yet. Every row carries `sample: true` and every screen using it
 * shows the "Sample data" banner. Actions on sample orders change this in-memory copy only.
 */
import type { ListOrdersParams } from './api';
import {
  BulkAction,
  BulkResult,
  CANCEL_REASONS,
  Customer,
  ImportPreview,
  ListResponse,
  Location,
  Order,
  OrderAction,
  OrderDetail,
  OrderLine,
  OrderNote,
  OrderStats,
  OrderStatus,
  PaymentMode,
  PincodeInfo,
  Reasons,
  Sku,
  TimelineItem,
} from './types';

export { sampleDataEnabled } from '../oms/sample';

export const isSampleId = (id: string): boolean => id.startsWith('sample-');

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const SAMPLE_LOCATIONS: Location[] = [
  {
    id: 'sample-loc-1',
    code: 'BHW',
    name: 'Bhiwandi WH',
    city: 'Bhiwandi',
    state: 'Maharashtra',
    pincode: '421302',
    isDefault: true,
  },
  {
    id: 'sample-loc-2',
    code: 'GGN',
    name: 'Gurugram WH',
    city: 'Gurugram',
    state: 'Haryana',
    pincode: '122001',
  },
  {
    id: 'sample-loc-3',
    code: 'BLR',
    name: 'Bengaluru WH',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560001',
  },
];

export const SAMPLE_SKUS: Sku[] = [
  {
    id: 'sample-sku-1',
    sku: 'TSHIRT-BLK-M',
    title: 'Cotton crew tee, black, M',
    pricePaise: 59900,
    taxRate: 5,
    hsnCode: '6109',
  },
  {
    id: 'sample-sku-2',
    sku: 'KURTA-IND-L',
    title: 'Festive kurta, indigo, L',
    pricePaise: 149900,
    taxRate: 12,
    hsnCode: '6211',
  },
  {
    id: 'sample-sku-3',
    sku: 'JEANS-SLM-32',
    title: 'Slim jeans, 32',
    pricePaise: 189900,
    taxRate: 12,
    hsnCode: '6203',
  },
  {
    id: 'sample-sku-4',
    sku: 'SAREE-SLK-01',
    title: 'Silk saree, maroon',
    pricePaise: 499900,
    taxRate: 5,
    hsnCode: '5007',
  },
  {
    id: 'sample-sku-5',
    sku: 'SNKR-WHT-9',
    title: 'White sneakers, UK 9',
    pricePaise: 279900,
    taxRate: 18,
    hsnCode: '6404',
  },
  {
    id: 'sample-sku-6',
    sku: 'BAG-TOTE-TAN',
    title: 'Canvas tote, tan',
    pricePaise: 89900,
    taxRate: 12,
    hsnCode: '4202',
  },
];

const CITIES: [string, string, string][] = [
  ['Pune', 'Maharashtra', '411001'],
  ['Jaipur', 'Rajasthan', '302001'],
  ['Lucknow', 'Uttar Pradesh', '226001'],
  ['Kochi', 'Kerala', '682001'],
  ['Indore', 'Madhya Pradesh', '452001'],
  ['Guwahati', 'Assam', '781001'],
  ['Chennai', 'Tamil Nadu', '600001'],
  ['Patna', 'Bihar', '800001'],
];
const NAMES = [
  'Aarav Mehta',
  'Diya Sharma',
  'Kabir Rao',
  'Ananya Iyer',
  'Vihaan Gupta',
  'Ishita Nair',
  'Arjun Das',
  'Meera Pillai',
  'Rohan Kulkarni',
  'Sara Khan',
];
const CHANNELS: [string, string][] = [
  ['shopify', 'channel'],
  ['amazon', 'channel'],
  ['flipkart', 'channel'],
  ['manual', 'manual'],
  ['csv', 'import'],
  ['myntra', 'channel'],
];
/** Weighted so the status tabs look like a real day. */
const STATUSES: OrderStatus[] = [
  'received',
  'received',
  'received',
  'received',
  'pending_confirmation',
  'pending_confirmation',
  'confirmed',
  'confirmed',
  'confirmed',
  'on_hold',
  'allocated',
  'allocated',
  'packed',
  'packed',
  'shipped',
  'shipped',
  'shipped',
  'delivered',
  'delivered',
  'delivered',
  'rto',
  'returned',
  'completed',
  'cancelled',
  'cancelled',
];
const TAGS = ['VIP', 'Repeat', 'Festive', 'Influencer', 'Wholesale'];
const EXCEPTIONS = ['unmapped_sku', 'invalid_address', 'failed_label', 'sync_error'];

export const SAMPLE_HOLD_REASONS = [
  { code: 'address_verification', label: 'Address needs verification' },
  { code: 'payment_verification', label: 'Payment needs verification' },
  { code: 'customer_request', label: 'Customer asked to wait' },
  { code: 'stock_issue', label: 'Stock issue' },
  { code: 'fraud_review', label: 'Fraud review' },
  { code: 'other', label: 'Other' },
];

export const SAMPLE_REASONS: Reasons = {
  cancel: CANCEL_REASONS.map(([code, label]) => ({ code, label })),
  hold: SAMPLE_HOLD_REASONS,
};

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function makeOrder(i: number): OrderDetail {
  const r = rng(1000 + i * 7919);
  const [channel, source] = CHANNELS[i % CHANNELS.length];
  const status = STATUSES[Math.floor(r() * STATUSES.length)];
  const city = CITIES[i % CITIES.length];
  const paymentMode: PaymentMode = r() < 0.55 ? 'cod' : 'prepaid';
  const lineCount = 1 + Math.floor(r() * 3);
  const lines: OrderLine[] = Array.from({ length: lineCount }, (_, n) => {
    const sku = SAMPLE_SKUS[(i + n) % SAMPLE_SKUS.length];
    const qty = 1 + Math.floor(r() * 2);
    const unit = sku.pricePaise ?? 49900;
    const rate = Number(sku.taxRate ?? 18);
    const tax = Math.round((unit * qty * rate) / 100);
    return {
      id: `sample-${i}-l${n + 1}`,
      lineNo: n + 1,
      sku: sku.sku,
      titleSnapshot: sku.title,
      hsnCode: sku.hsnCode ?? null,
      status: status === 'cancelled' ? 'cancelled' : 'open',
      qtyOrdered: qty,
      qtyCancelled: status === 'cancelled' ? qty : 0,
      qtyShipped: ['shipped', 'delivered', 'completed'].includes(status) ? qty : 0,
      qtyDelivered: ['delivered', 'completed'].includes(status) ? qty : 0,
      qtyReturned: status === 'returned' ? qty : 0,
      unitPricePaise: unit,
      discountPaise: 0,
      taxRate: rate.toFixed(2),
      taxPaise: tax,
      lineTotalPaise: unit * qty + tax,
    };
  });
  const subtotal = lines.reduce((a, l) => a + l.unitPricePaise * l.qtyOrdered, 0);
  const tax = lines.reduce((a, l) => a + l.taxPaise, 0);
  const shipping = r() < 0.5 ? 0 : 4900;
  const total = subtotal + tax + shipping;
  const age = 1 + Math.floor(r() * 220);
  const name = NAMES[i % NAMES.length];
  const exceptions = i % 9 === 4 ? [EXCEPTIONS[i % EXCEPTIONS.length]] : [];
  const tags = r() < 0.3 ? [TAGS[i % TAGS.length]] : [];
  return {
    id: `sample-${i + 1}`,
    sample: true,
    orderNo: `SO-${10400 + i}`,
    channel,
    channelOrderId:
      source === 'channel' ? `${channel.slice(0, 2).toUpperCase()}-${402000 + i * 37}` : null,
    source,
    status,
    orderDate: hoursAgo(age),
    paymentMode,
    paymentStatus: paymentMode === 'prepaid' ? 'paid' : 'pending',
    currency: 'INR',
    subtotalPaise: subtotal,
    discountPaise: 0,
    shippingChargedPaise: shipping,
    codChargePaise: 0,
    giftwrapPaise: 0,
    taxPaise: tax,
    totalPaise: total,
    paidPaise: paymentMode === 'prepaid' ? total : 0,
    codToCollectPaise: paymentMode === 'cod' ? total : 0,
    customerName: name,
    customerPhone: `98${String(10000000 + i * 104729).slice(0, 8)}`,
    customerEmail: `${name.split(' ')[0].toLowerCase()}@example.com`,
    shippingAddress: {
      line1: `${12 + i} MG Road`,
      line2: 'Near City Mall',
      city: city[0],
      state: city[1],
      pincode: city[2],
    },
    billingAddress: null,
    priority: i % 7 === 0,
    isB2b: i % 11 === 3,
    isGift: i % 13 === 5,
    tags,
    exceptions,
    cancelledAt: status === 'cancelled' ? hoursAgo(age - 1) : null,
    cancelReasonCode: status === 'cancelled' ? 'customer_request' : null,
    cancelNote: null,
    notes: null,
    customerNote: i % 5 === 0 ? 'Please call before delivery' : null,
    version: 1,
    lines,
    lineCount,
    shipFromLocationId: SAMPLE_LOCATIONS[i % SAMPLE_LOCATIONS.length].id,
    shipBy: hoursAgo(age - 30),
    processBy: hoursAgo(age - 24),
    slaBreached:
      ['received', 'pending_confirmation', 'confirmed', 'on_hold', 'allocated', 'packed'].includes(
        status,
      ) && age > 30,
    promiseDate: hoursAgo(age - 96).slice(0, 10),
    holdReasonCode: status === 'on_hold' ? 'address_verification' : null,
    riskScore: Math.floor(r() * 100),
    riskBand: null,
    createdAt: hoursAgo(age),
    updatedAt: hoursAgo(Math.max(0, age - 2)),
    activeHold:
      status === 'on_hold'
        ? {
            reasonCode: 'address_verification',
            note: 'Landmark missing',
            placedAt: hoursAgo(age - 1),
          }
        : null,
  };
}

let store: OrderDetail[] | null = null;
const sampleStore = (): OrderDetail[] =>
  (store ??= Array.from({ length: 64 }, (_, i) => makeOrder(i)));

/** Resets the in-memory sample orders (tests). */
export function resetSampleOrders(): void {
  store = null;
  notes.clear();
}

/** Same statuses the backend's order machine allows (Build Spec 1 §4). */
const TRANSITIONS: Record<string, { from: OrderStatus[]; to: OrderStatus; label: string }> = {
  confirm: { from: ['received', 'pending_confirmation'], to: 'confirmed', label: 'Confirm' },
  hold: {
    from: ['received', 'pending_confirmation', 'confirmed', 'allocated'],
    to: 'on_hold',
    label: 'Hold',
  },
  release: { from: ['on_hold'], to: 'confirmed', label: 'Release' },
  allocate: { from: ['confirmed'], to: 'allocated', label: 'Allocate' },
  deallocate: { from: ['allocated'], to: 'confirmed', label: 'Deallocate' },
  complete: { from: ['delivered'], to: 'completed', label: 'Complete' },
  cancel: {
    from: ['received', 'pending_confirmation', 'confirmed', 'on_hold', 'allocated'],
    to: 'cancelled',
    label: 'Cancel',
  },
};

const STATUS_WORDS: Record<string, string> = {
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

function actionsFor(order: Order): OrderAction[] {
  return Object.entries(TRANSITIONS).map(([action, t]) =>
    t.from.includes(order.status)
      ? { action, label: t.label, enabled: true }
      : {
          action,
          label: t.label,
          enabled: false,
          reason: `Cannot ${t.label.toLowerCase()} an order that is ${STATUS_WORDS[order.status]}`,
        },
  );
}

function matches(order: Order, p: ListOrdersParams, ignoreStatus = false): boolean {
  if (!ignoreStatus && p.status && order.status !== p.status) return false;
  if (!ignoreStatus && p.statusIn && !p.statusIn.split(',').includes(order.status)) return false;
  if (p.paymentMode && order.paymentMode !== p.paymentMode) return false;
  if (p.channel && order.channel !== p.channel) return false;
  if (p.source && order.source !== p.source) return false;
  if (p.priority !== undefined && order.priority !== p.priority) return false;
  if (p.isB2b !== undefined && order.isB2b !== p.isB2b) return false;
  if (p.tag && !order.tags.includes(p.tag)) return false;
  if (p.from && order.orderDate < p.from) return false;
  if (p.to && order.orderDate.slice(0, 10) > p.to) return false;
  if (p.minTotalPaise !== undefined && order.totalPaise < p.minTotalPaise) return false;
  if (p.maxTotalPaise !== undefined && order.totalPaise > p.maxTotalPaise) return false;
  if (p.pincode && !order.shippingAddress.pincode.startsWith(p.pincode)) return false;
  if (p.slaBreached !== undefined && !!order.slaBreached !== p.slaBreached) return false;
  if (p.slaAtRisk) {
    const left = order.shipBy ? new Date(order.shipBy).getTime() - Date.now() : -1;
    if (!(left >= 0 && left <= 2 * 3600_000)) return false;
  }
  if (p.search) {
    const q = p.search.toLowerCase();
    const hay = [order.orderNo, order.channelOrderId, order.customerName, order.customerPhone]
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function sortOrders(orders: Order[], sort = '-order_date'): Order[] {
  const desc = sort.startsWith('-');
  const key = sort.replace(/^-/, '');
  const value = (o: Order): string | number =>
    key === 'total_paise'
      ? o.totalPaise
      : key === 'ship_by' || key === 'sla'
        ? (o.shipBy ?? '9999')
        : o.orderDate;
  return [...orders].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1);
  });
}

function page<T>(rows: T[], cursor: string | undefined, limit = 50) {
  const start = cursor ? Number(cursor) || 0 : 0;
  const items = rows.slice(start, start + limit);
  return { items, nextCursor: start + limit < rows.length ? String(start + limit) : null };
}

/** Client-side version of GET /v1/orders over the sample orders, facets included. */
export function sampleOrderList(
  p: ListOrdersParams = {},
  exceptionsOnly = false,
): ListResponse<Order> {
  const base = sampleStore().filter((o) => !exceptionsOnly || o.exceptions.length > 0);
  const status: Record<string, number> = {};
  const exception: Record<string, number> = {};
  for (const o of base) {
    if (!matches(o, p, true)) continue;
    status[o.status] = (status[o.status] ?? 0) + 1;
    for (const e of o.exceptions) exception[e] = (exception[e] ?? 0) + 1;
  }
  const rows = sortOrders(
    base.filter((o) => matches(o, p)),
    p.sort,
  );
  return {
    ...page(rows, p.cursor, p.limit),
    total: rows.length,
    facets: exceptionsOnly ? { status, exception } : { status },
    sample: true,
  };
}

export function sampleOrder(id: string): OrderDetail | null {
  const order = sampleStore().find((o) => o.id === id);
  return order ? { ...order, actions: actionsFor(order) } : null;
}

/** Applies a status action to a sample order, refusing what the machine would refuse. */
export function sampleOrderAction(
  id: string,
  action: string,
  reasonCode?: string,
  note?: string,
): OrderDetail {
  const order = sampleStore().find((o) => o.id === id);
  if (!order) throw new Error('Order not found');
  const t = TRANSITIONS[action];
  if (!t) throw new Error(`${action} is not available yet`);
  if (!t.from.includes(order.status))
    throw new Error(
      `Cannot ${t.label.toLowerCase()} an order that is ${STATUS_WORDS[order.status]}`,
    );
  timelineExtra.set(id, [
    {
      at: new Date().toISOString(),
      kind: 'status',
      title: `${STATUS_WORDS[order.status]} → ${STATUS_WORDS[t.to]}`,
      detail: [reasonCode, note].filter(Boolean).join(' · ') || undefined,
      by: 'You',
      source: 'user',
    },
    ...(timelineExtra.get(id) ?? []),
  ]);
  order.status = t.to;
  order.version += 1;
  order.updatedAt = new Date().toISOString();
  order.activeHold =
    t.to === 'on_hold'
      ? { reasonCode: reasonCode ?? 'other', note: note ?? null, placedAt: order.updatedAt }
      : null;
  if (t.to === 'cancelled') {
    order.cancelledAt = order.updatedAt;
    order.cancelReasonCode = reasonCode ?? 'other';
    order.cancelNote = note ?? null;
  }
  return { ...order, actions: actionsFor(order) };
}

export function sampleBulkAction(
  action: BulkAction,
  ids: string[],
  reasonCode?: string,
  note?: string,
  extra: Record<string, unknown> = {},
): BulkResult {
  const results = ids.map((id) => {
    try {
      if (action === 'assign_courier') {
        const order = sampleStore().find((o) => o.id === id);
        if (!order || !['allocated', 'packed'].includes(order.status))
          throw new Error('Only allocated or packed orders can get a courier');
        return { id, ok: true, status: order.status };
      }
      if (action === 'allocate_to_location' || action === 'allocate') {
        const locationId =
          (extra.locationId as string | undefined) ??
          sampleStore().find((o) => o.id === id)?.shipFromLocationId ??
          SAMPLE_LOCATIONS[0].id;
        const updated = sampleSetAllocation(id, locationId);
        return { id, ok: true, status: updated.status };
      }
      const updated = sampleOrderAction(id, action, reasonCode, note);
      return { id, ok: true, status: updated.status };
    } catch (error) {
      return { id, ok: false, error: (error as Error).message };
    }
  });
  const succeeded = results.filter((r) => r.ok).length;
  return { results, succeeded, failed: results.length - succeeded };
}

export function sampleUpdateOrder(id: string, changes: Partial<OrderDetail>): OrderDetail {
  const order = sampleStore().find((o) => o.id === id);
  if (!order) throw new Error('Order not found');
  Object.assign(order, changes, {
    version: order.version + 1,
    updatedAt: new Date().toISOString(),
  });
  timelineExtra.set(id, [
    {
      at: order.updatedAt!,
      kind: 'edit',
      title: 'Order edited',
      detail: `Changed ${Object.keys(changes).join(', ')}`,
      by: 'You',
      source: 'user',
    },
    ...(timelineExtra.get(id) ?? []),
  ]);
  return { ...order, actions: actionsFor(order) };
}

const timelineExtra = new Map<string, TimelineItem[]>();
const notes = new Map<string, OrderNote[]>();

export function sampleTimeline(order: Order): TimelineItem[] {
  const placed = order.orderDate;
  const base: TimelineItem[] = [
    {
      at: placed,
      kind: 'event',
      title: `Order created from ${order.channel}`,
      detail: `${order.lines?.length ?? order.lineCount ?? 1} item(s), ${order.paymentMode.toUpperCase()}`,
      source: order.source,
      by: 'System',
    },
  ];
  if (order.status !== 'received') {
    base.unshift({
      at: new Date(new Date(placed).getTime() + 3600_000).toISOString(),
      kind: 'status',
      title: `Received → ${STATUS_WORDS[order.status]}`,
      by: 'Riya (Ops)',
      source: 'user',
    });
  }
  return [...(timelineExtra.get(order.id) ?? []), ...base];
}

export function sampleNotes(id: string): OrderNote[] {
  if (!notes.has(id))
    notes.set(id, [
      {
        id: `${id}-n1`,
        body: 'Customer prefers delivery after 6 pm.',
        pinned: true,
        createdBy: 'Riya (Ops)',
        createdAt: hoursAgo(5),
      },
    ]);
  return notes.get(id)!;
}

export function sampleAddNote(id: string, body: string, pinned: boolean): OrderNote {
  const note: OrderNote = {
    id: `${id}-n${Date.now()}`,
    body,
    pinned,
    createdBy: 'You',
    createdAt: new Date().toISOString(),
  };
  notes.set(id, [note, ...sampleNotes(id)]);
  return note;
}

export function samplePincode(pincode: string): PincodeInfo | null {
  const known: Record<string, [string, string]> = {
    '110001': ['New Delhi', 'Delhi'],
    '400001': ['Mumbai', 'Maharashtra'],
    '560001': ['Bengaluru', 'Karnataka'],
    '700001': ['Kolkata', 'West Bengal'],
  };
  for (const [city, state, pin] of CITIES) known[pin] = [city, state];
  const hit = known[pincode];
  return hit ? { pincode, city: hit[0], state: hit[1] } : null;
}

export function sampleCustomers(search = ''): ListResponse<Customer> {
  const q = search.toLowerCase();
  const items: Customer[] = NAMES.map((name, i) => ({
    id: `sample-cust-${i + 1}`,
    sample: true,
    name,
    phone: `98******${String(10 + i * 7).slice(-2)}`,
    email: `${name[0].toLowerCase()}*****@example.com`,
    city: CITIES[i % CITIES.length][0],
    state: CITIES[i % CITIES.length][1],
    orderCount: 1 + ((i * 3) % 9),
    lifetimeValuePaise: 149900 * (1 + ((i * 3) % 9)),
    firstOrderAt: hoursAgo(24 * (60 + i * 11)),
    lastOrderAt: hoursAgo(24 * (i + 1)),
    tags: i % 3 === 0 ? ['Repeat'] : [],
  })).filter((c) => !q || c.name.toLowerCase().includes(q) || c.city?.toLowerCase().includes(q));
  return { items, total: items.length, nextCursor: null, facets: {}, sample: true };
}

/** Import fields the mapping step offers (§5.4: one row per line, order number repeating). */
export const IMPORT_TARGETS: { key: string; label: string; required?: boolean }[] = [
  { key: 'orderNo', label: 'Order number', required: true },
  { key: 'orderDate', label: 'Order date' },
  { key: 'paymentMode', label: 'Payment mode', required: true },
  { key: 'customerName', label: 'Customer name', required: true },
  { key: 'customerPhone', label: 'Customer phone', required: true },
  { key: 'customerEmail', label: 'Customer email' },
  { key: 'line1', label: 'Address line 1', required: true },
  { key: 'line2', label: 'Address line 2' },
  { key: 'city', label: 'City', required: true },
  { key: 'state', label: 'State', required: true },
  { key: 'pincode', label: 'Pincode', required: true },
  { key: 'sku', label: 'SKU', required: true },
  { key: 'title', label: 'Item name', required: true },
  { key: 'qty', label: 'Quantity', required: true },
  { key: 'unitPrice', label: 'Unit price (₹)', required: true },
  { key: 'discount', label: 'Discount (₹)' },
  { key: 'taxRate', label: 'Tax %' },
  { key: 'shipping', label: 'Shipping charge (₹)' },
  { key: 'tags', label: 'Tags' },
];

/** Reads the first rows of a CSV in the browser so the wizard can be tried without the API. */
export async function sampleImportPreview(file: File): Promise<ImportPreview> {
  const text = typeof file.text === 'function' ? await file.text() : '';
  const rows = text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.split(',').map((cell) => cell.trim()));
  const columns = rows[0] ?? [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const suggestedMapping: Record<string, string> = {};
  for (const target of IMPORT_TARGETS) {
    const hit = columns.find(
      (c) =>
        norm(c) === norm(target.key) ||
        norm(c) === norm(target.label) ||
        norm(c).includes(norm(target.key)),
    );
    if (hit) suggestedMapping[target.key] = hit;
  }
  const body = rows.slice(1);
  const errors = body.flatMap((row, i) => {
    const pinIndex = columns.indexOf(suggestedMapping.pincode ?? '');
    return pinIndex >= 0 && !/^[1-9]\d{5}$/.test(row[pinIndex] ?? '')
      ? [{ row: i + 2, field: 'pincode', message: 'Pincode must be 6 digits' }]
      : [];
  });
  return {
    previewId: 'sample-preview',
    columns,
    suggestedMapping,
    sampleRows: body.slice(0, 20),
    rowCount: body.length,
    errors,
  };
}

/** Dashboard figures computed from the sample orders (same shape as GET /v1/orders/stats). */
export function sampleStats(): OrderStats {
  const orders = sampleStore();
  const live = orders.filter((o) => o.status !== 'cancelled');
  const byStatus: Partial<Record<OrderStatus, number>> = {};
  const byPaymentMode: Partial<Record<PaymentMode, number>> = {};
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    byPaymentMode[o.paymentMode] = (byPaymentMode[o.paymentMode] ?? 0) + 1;
  }
  const booked = live.reduce((a, o) => a + o.totalPaise, 0);
  const daily = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    const date = d.toISOString().slice(0, 10);
    const r = rng(i + 77);
    const count = 3 + Math.floor(r() * 9);
    return { date, orders: count, valuePaise: count * (150000 + Math.floor(r() * 120000)) };
  });
  const today = new Date().toISOString().slice(0, 10);
  return {
    totalOrders: orders.length,
    byStatus,
    byPaymentMode,
    bookedPaise: booked,
    codPendingPaise: live
      .filter(
        (o) =>
          o.paymentMode === 'cod' &&
          !['delivered', 'completed', 'rto', 'returned'].includes(o.status),
      )
      .reduce((a, o) => a + o.codToCollectPaise, 0),
    averageOrderPaise: live.length ? Math.round(booked / live.length) : 0,
    ordersToday: orders.filter((o) => o.orderDate.slice(0, 10) === today).length,
    daily,
  };
}

/** Phase 5 allocate / deallocate on a sample order: status move plus the ship-from location. */
export function sampleSetAllocation(id: string, locationId: string | null): OrderDetail {
  const updated = sampleOrderAction(id, locationId ? 'allocate' : 'deallocate');
  const order = sampleStore().find((o) => o.id === id);
  if (order && locationId) order.shipFromLocationId = locationId;
  return { ...updated, shipFromLocationId: locationId ?? updated.shipFromLocationId };
}
