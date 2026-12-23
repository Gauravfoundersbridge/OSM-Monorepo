import { WmsCountLineStatus, WmsRole } from '@oms/shared-types';

/**
 * Pure cycle-count rules (task.md §7.8, P9-BE-02): variance classification, recount above
 * tolerance, approval level by value per role, who may approve, accuracy. No I/O.
 */

export type CountApprovalLevel = 'supervisor' | 'manager' | 'owner';

export interface CountLimits {
  /** A Supervisor approves variances worth up to this. */
  supervisorPaise: number;
  /** A Warehouse manager approves up to this (or their personal limit); above it, the Owner. */
  managerPaise: number;
}

export const DEFAULT_COUNT_LIMITS: CountLimits = {
  supervisorPaise: 500_000,
  managerPaise: 5_000_000,
};

/** |variance| as a percentage of expected; counting stock in an "empty" bin is 100%. */
export function variancePct(expected: number, counted: number): number {
  if (expected <= 0) return counted > 0 ? 100 : 0;
  return Math.round((Math.abs(counted - expected) / expected) * 10_000) / 100;
}

/**
 * Line outcome after a count. Zero variance → match. Above tolerance on a first count →
 * recount (by another user). Anything else with a variance → pending approval. A recount's
 * variances always go to approval, whatever their size.
 */
export function classifyLine(input: {
  expected: number;
  counted: number;
  tolerancePct: number;
  isRecount: boolean;
}): WmsCountLineStatus {
  const variance = round3(input.counted - input.expected);
  if (variance === 0) return 'match';
  if (!input.isRecount && variancePct(input.expected, input.counted) > input.tolerancePct)
    return 'recount';
  return 'pending_approval';
}

export function approvalLevelFor(valuePaise: number, limits: CountLimits): CountApprovalLevel {
  const v = Math.abs(valuePaise);
  if (v <= limits.supervisorPaise) return 'supervisor';
  if (v <= limits.managerPaise) return 'manager';
  return 'owner';
}

export type CountRefusal = 'NOT_PERMITTED' | 'SELF' | 'LIMIT_EXCEEDED';

/**
 * Can this actor approve a variance? Owners approve anything; Warehouse managers up to the
 * manager limit (or a personal limit, when set); Supervisors up to the supervisor limit.
 * Nobody approves their own count.
 */
export function countApprovalRefusal(input: {
  level: CountApprovalLevel;
  valuePaise: number;
  roles: readonly WmsRole[];
  canApprove: boolean;
  actorUserId: string | null;
  countedBy: string | null;
  limits: CountLimits;
  personalLimitPaise?: number | null;
}): CountRefusal | null {
  if (!input.canApprove) return 'NOT_PERMITTED';
  if (input.actorUserId && input.actorUserId === input.countedBy) return 'SELF';
  if (input.roles.includes('owner')) return null;
  const value = Math.abs(input.valuePaise);
  if (input.roles.includes('warehouse_manager')) {
    const limit = input.personalLimitPaise ?? input.limits.managerPaise;
    return value <= limit ? null : 'LIMIT_EXCEEDED';
  }
  if (input.roles.includes('supervisor'))
    return value <= input.limits.supervisorPaise ? null : 'LIMIT_EXCEEDED';
  // Any other role holding the permission is treated like a Supervisor.
  return input.level === 'supervisor' ? null : 'LIMIT_EXCEEDED';
}

/** Accuracy = bins with zero variance ÷ bins counted (task.md §7.8), as a percentage. */
export function accuracyPct(binsCounted: number, binsZeroVariance: number): number | null {
  if (binsCounted <= 0) return null;
  return Math.round((binsZeroVariance / binsCounted) * 1000) / 10;
}

export interface CountedPosition {
  skuId: string;
  batchId: string | null;
  qty: number;
}

/**
 * Joins what the counter found with what the ledger expected: positions not counted count
 * as 0 (an empty-bin confirm), counted positions the ledger didn't know about expect 0.
 * Duplicate scans of one position add up.
 */
export function mergeCount(
  expected: CountedPosition[],
  counted: CountedPosition[],
): { skuId: string; batchId: string | null; expected: number; counted: number }[] {
  const key = (p: { skuId: string; batchId: string | null }): string =>
    `${p.skuId}|${p.batchId ?? ''}`;
  const rows = new Map<
    string,
    { skuId: string; batchId: string | null; expected: number; counted: number }
  >();
  for (const e of expected) {
    const k = key(e);
    const row = rows.get(k) ?? { skuId: e.skuId, batchId: e.batchId, expected: 0, counted: 0 };
    row.expected = round3(row.expected + e.qty);
    rows.set(k, row);
  }
  for (const c of counted) {
    const k = key(c);
    const row = rows.get(k) ?? { skuId: c.skuId, batchId: c.batchId, expected: 0, counted: 0 };
    row.counted = round3(row.counted + c.qty);
    rows.set(k, row);
  }
  return [...rows.values()].filter((r) => r.expected !== 0 || r.counted !== 0);
}

/** Next run date of a schedule after `from` (null for one-off plans). */
export function nextRunOn(
  schedule: { frequency: string; dayOfWeek?: number; dayOfMonth?: number },
  from: Date,
): string | null {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  switch (schedule.frequency) {
    case 'daily':
      d.setUTCDate(d.getUTCDate() + 1);
      break;
    case 'weekly': {
      const target = schedule.dayOfWeek ?? 1;
      let add = (target - d.getUTCDay() + 7) % 7;
      if (add === 0) add = 7;
      d.setUTCDate(d.getUTCDate() + add);
      break;
    }
    case 'monthly': {
      const day = Math.min(Math.max(schedule.dayOfMonth ?? 1, 1), 28);
      d.setUTCMonth(d.getUTCMonth() + (d.getUTCDate() >= day ? 1 : 0), day);
      break;
    }
    default:
      return null;
  }
  return d.toISOString().slice(0, 10);
}

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;
