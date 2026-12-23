/**
 * A repeat of a channel order is an update applied as a diff (Build Spec 1 §10 "Ingestion and
 * dedupe"): quantity reduced, line cancelled, address changed, order cancelled. Each change gets a
 * timeline entry; after Packed the update only records the fact and raises an exception.
 */
export interface ExistingLine {
  id: string;
  sku: string;
  channelSku: string | null;
  title: string;
  qty: number;
  unitPricePaise: number;
  discountPaise: number;
  taxRate: number;
  status: string;
}

export interface IncomingLine {
  channelSku: string;
  qty: number;
  cancelled?: boolean;
}

export interface AddressLike {
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  pincode?: string;
}

export type OrderChange =
  | { kind: 'qty_reduced'; lineId: string; sku: string; from: number; to: number }
  | { kind: 'qty_increased'; lineId: string; sku: string; from: number; to: number }
  | { kind: 'line_cancelled'; lineId: string; sku: string }
  | { kind: 'line_added'; channelSku: string; qty: number }
  | { kind: 'address_changed'; from: AddressLike; to: AddressLike }
  | { kind: 'order_cancelled' };

export interface DiffResult {
  changes: OrderChange[];
  /** Lines after the update, ready for `replaceLines` (cancelled lines dropped). */
  lines: (ExistingLine & { newQty: number })[];
}

const norm = (a: AddressLike) =>
  [a.line1, a.line2, a.city, a.state, a.pincode]
    .map((v) => (v ?? '').trim().toLowerCase())
    .join('|');

/** Pure. Lines are matched by channel SKU (each SKU appears once per channel order). */
export function diffChannelOrder(
  existing: { lines: ExistingLine[]; address: AddressLike },
  incoming: { lines: IncomingLine[]; address: AddressLike; cancelled: boolean },
): DiffResult {
  const changes: OrderChange[] = [];
  if (incoming.cancelled) changes.push({ kind: 'order_cancelled' });

  const qtyBySku = new Map<string, number>();
  for (const l of incoming.lines)
    qtyBySku.set(l.channelSku, (qtyBySku.get(l.channelSku) ?? 0) + (l.cancelled ? 0 : l.qty));

  const active = existing.lines.filter((l) => l.status !== 'cancelled');
  const seen = new Set<string>();
  const lines: DiffResult['lines'] = [];
  for (const line of active) {
    const key = line.channelSku ?? line.sku;
    seen.add(key);
    const next = qtyBySku.get(key) ?? 0;
    if (next === 0) changes.push({ kind: 'line_cancelled', lineId: line.id, sku: line.sku });
    else {
      if (next < line.qty)
        changes.push({
          kind: 'qty_reduced',
          lineId: line.id,
          sku: line.sku,
          from: line.qty,
          to: next,
        });
      if (next > line.qty)
        changes.push({
          kind: 'qty_increased',
          lineId: line.id,
          sku: line.sku,
          from: line.qty,
          to: next,
        });
      lines.push({ ...line, newQty: next });
    }
  }
  for (const [sku, qty] of qtyBySku)
    if (!seen.has(sku) && qty > 0) changes.push({ kind: 'line_added', channelSku: sku, qty });

  if (norm(existing.address) !== norm(incoming.address))
    changes.push({ kind: 'address_changed', from: existing.address, to: incoming.address });
  return { changes, lines };
}

export function describeChange(c: OrderChange): string {
  switch (c.kind) {
    case 'qty_reduced':
      return `Channel reduced ${c.sku} from ${c.from} to ${c.to}`;
    case 'qty_increased':
      return `Channel increased ${c.sku} from ${c.from} to ${c.to}`;
    case 'line_cancelled':
      return `Channel cancelled line ${c.sku}`;
    case 'line_added':
      return `Channel added ${c.qty} × ${c.channelSku}`;
    case 'address_changed':
      return `Channel changed the address to ${[c.to.line1, c.to.city, c.to.pincode].filter(Boolean).join(', ')}`;
    case 'order_cancelled':
      return 'Channel cancelled the order';
  }
}

/** Statuses after which a channel update only raises an exception (§10). */
export const LOCKED_AFTER_PACKED = new Set([
  'packed',
  'shipped',
  'delivered',
  'rto',
  'returned',
  'completed',
  'cancelled',
]);
