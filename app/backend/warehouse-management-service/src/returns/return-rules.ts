import {
  WMS_RETURN_GRADE_RULES,
  WmsReturnDisposition,
  WmsReturnGrade,
  WmsReturnSourceKind,
  WmsStockState,
  WmsZoneKind,
} from '@oms/shared-types';

/**
 * Pure return rules (task.md §7.8, P9-BE-01): grade → disposition, mandatory photos,
 * unexpected returns to quarantine, missing units from the expected lines. No I/O.
 */

export interface DispositionPlan {
  disposition: WmsReturnDisposition;
  /** State the units move to; null = no stock moves (missing units are claimed). */
  toState: WmsStockState | null;
  zoneKind: WmsZoneKind | null;
}

/** Where a graded unit goes. Unexpected returns are quarantined whatever their grade. */
export function dispositionFor(
  grade: WmsReturnGrade,
  opts: { unexpectedReceipt: boolean; missing: boolean },
): DispositionPlan {
  if (opts.missing || grade === 'D') return { disposition: 'claim', toState: null, zoneKind: null };
  if (opts.unexpectedReceipt) {
    const e = WMS_RETURN_GRADE_RULES.E;
    return { disposition: e.disposition, toState: e.toState, zoneKind: e.zoneKind };
  }
  const r = WMS_RETURN_GRADE_RULES[grade];
  return { disposition: r.disposition, toState: r.toState, zoneKind: r.zoneKind };
}

/** Photos are mandatory for B–E (§7.8 takes the stricter of §10 and §7.6). */
export function photoRequired(grade: WmsReturnGrade): boolean {
  return WMS_RETURN_GRADE_RULES[grade].photoRequired;
}

export function receiptSourceKind(
  expected: { kind: 'return' | 'rto' } | null,
  requested?: WmsReturnSourceKind,
): WmsReturnSourceKind {
  if (!expected) return 'unexpected';
  return requested === 'unexpected' ? 'unexpected' : expected.kind;
}

export interface ExpectedLine {
  orderLineId: string | null;
  skuId: string;
  qty: number;
}

export interface ScannedItem {
  orderLineId: string | null;
  skuId: string;
  qty: number;
  missing: boolean;
}

/**
 * Units on the expected return that were neither scanned nor already marked missing become
 * missing (grade D → claim). Scanned SKUs that were not expected are flagged `unexpected`.
 */
export function shortfall(
  expected: ExpectedLine[],
  items: ScannedItem[],
): { orderLineId: string | null; skuId: string; qty: number }[] {
  const seen = new Map<string, number>();
  for (const i of items) seen.set(i.skuId, (seen.get(i.skuId) ?? 0) + i.qty);
  const out: { orderLineId: string | null; skuId: string; qty: number }[] = [];
  for (const line of expected) {
    const have = seen.get(line.skuId) ?? 0;
    const take = Math.min(have, line.qty);
    seen.set(line.skuId, have - take);
    const missing = Math.round((line.qty - take) * 1000) / 1000;
    if (missing > 0) out.push({ orderLineId: line.orderLineId, skuId: line.skuId, qty: missing });
  }
  return out;
}

export function isUnexpectedSku(expected: ExpectedLine[], skuId: string): boolean {
  return expected.length > 0 && !expected.some((l) => l.skuId === skuId);
}

/** Batch number for returned units whose original batch is unknown ("dated today"). */
export function returnBatchNo(today: Date): string {
  const y = String(today.getUTCFullYear() % 100).padStart(2, '0');
  const m = String(today.getUTCMonth() + 1).padStart(2, '0');
  const d = String(today.getUTCDate()).padStart(2, '0');
  return `RET-${y}${m}${d}`;
}
