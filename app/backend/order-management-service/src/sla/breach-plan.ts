import type { SlaKind } from '@oms/oms-domain';

/** Something that is past its SLA right now (one row per order, shipment and kind). */
export interface DueItem {
  organisationId: string;
  orderId: string;
  shipmentId: string | null;
  kind: SlaKind;
  dueAt: Date;
}

export interface OpenBreach {
  id: string;
  orderId: string;
  shipmentId: string | null;
  kind: SlaKind;
}

export const breachKey = (b: { orderId: string; shipmentId: string | null; kind: string }) =>
  `${b.orderId}|${b.shipmentId ?? ''}|${b.kind}`;

/**
 * What the SLA job must change: open a breach for every overdue item without an open breach,
 * close every open breach whose item is no longer overdue (shipped, confirmed, picked up …).
 * Running it again on its own result changes nothing (idempotent).
 */
export function planBreaches(
  open: OpenBreach[],
  due: DueItem[],
): { toOpen: DueItem[]; toClose: OpenBreach[] } {
  const openKeys = new Set(open.map(breachKey));
  const dueKeys = new Set<string>();
  const toOpen: DueItem[] = [];
  for (const item of due) {
    const key = breachKey(item);
    if (dueKeys.has(key)) continue;
    dueKeys.add(key);
    if (!openKeys.has(key)) toOpen.push(item);
  }
  return { toOpen, toClose: open.filter((b) => !dueKeys.has(breachKey(b))) };
}
