import {
  WmsAdjustmentKind,
  WmsApprovalLevel,
  WmsLedgerReason,
  WmsRole,
  WmsStockState,
} from '@oms/shared-types';
import { LedgerLine } from '../ledger/ledger.service';

/**
 * Pure adjustment rules (task.md §7.5, P4-BE-02): which ledger reason a kind posts, which
 * direction each kind allows, how lines map to ledger movements, FIFO valuation and the
 * manager / owner approval chain. No I/O, so every rule is unit-tested.
 */

export const ADJUSTMENT_LEDGER_REASON: Record<WmsAdjustmentKind, WmsLedgerReason> = {
  count: 'adjust_count',
  correction: 'adjust_count',
  found: 'adjust_found',
  damage: 'adjust_damage',
  scrap: 'scrap',
};

/** States an adjustment may take stock from or book stock into. */
export const ADJUSTABLE_STATES: WmsStockState[] = [
  'available',
  'received',
  'qc_hold',
  'returned',
  'damaged',
];

export interface AdjustmentLineInput {
  skuId: string;
  binId: string | null;
  toBinId?: string | null;
  batchId: string | null;
  state: WmsStockState;
  qtyDelta: number;
}

/** Returns a message when the line breaks the kind's rules, otherwise null. */
export function lineProblem(kind: WmsAdjustmentKind, line: AdjustmentLineInput): string | null {
  if (!Number.isFinite(line.qtyDelta) || line.qtyDelta === 0) return 'qty change must not be 0';
  if (!ADJUSTABLE_STATES.includes(line.state))
    return `stock in state ${line.state} cannot be adjusted`;
  if (kind === 'found' && line.qtyDelta < 0) return 'found stock must be a positive quantity';
  if ((kind === 'damage' || kind === 'scrap') && line.qtyDelta > 0)
    return `${kind} lines remove stock: use a negative quantity`;
  if (kind === 'damage' && line.state === 'damaged') return 'stock is already damaged';
  if (line.toBinId && kind !== 'damage') return 'a destination bin is only used for damage';
  return null;
}

/** Maps an adjustment line onto one ledger movement. */
export function toLedgerLine(
  kind: WmsAdjustmentKind,
  line: AdjustmentLineInput & { unitCostPaise: string; note?: string | null; id?: string },
): LedgerLine {
  const qty = Math.abs(line.qtyDelta);
  const base = {
    skuId: line.skuId,
    batchId: line.batchId,
    qty,
    note: line.note ?? null,
    documentLineId: line.id ?? null,
  };
  if (line.qtyDelta > 0)
    return { ...base, toState: line.state, toBinId: line.binId, unitCostPaise: line.unitCostPaise };
  if (kind === 'damage')
    return {
      ...base,
      fromState: line.state,
      fromBinId: line.binId,
      toState: 'damaged',
      toBinId: line.toBinId ?? line.binId,
    };
  if (kind === 'scrap')
    return { ...base, fromState: line.state, fromBinId: line.binId, toState: 'scrapped' };
  return { ...base, fromState: line.state, fromBinId: line.binId };
}

/** Value of taking `qty` out of FIFO layers (oldest first); positive stock uses `fallback`. */
export function fifoValue(
  layers: { qty: number; unitCostPaise: number }[],
  qty: number,
  fallbackUnitCostPaise: number,
): { valuePaise: number; unitCostPaise: number } {
  let remaining = qty;
  let value = 0;
  for (const layer of layers) {
    if (remaining <= 0) break;
    const take = Math.min(layer.qty, remaining);
    value += take * layer.unitCostPaise;
    remaining -= take;
  }
  if (remaining > 0) value += remaining * fallbackUnitCostPaise;
  const valuePaise = Math.round(value);
  return { valuePaise, unitCostPaise: qty > 0 ? Math.round(value / qty) : 0 };
}

export interface ApprovalThresholds {
  /** Above this a Manager must approve (warehouse_profiles.adjustment_approval_paise). */
  managerPaise: number;
  /** Negative adjustments above this need the Owner. */
  ownerPaise: number;
}

/**
 * task.md §7.5: negative above the threshold needs a Manager, above the higher threshold the
 * Owner; positive (found) above the threshold needs a Manager. Damage counts as negative.
 */
export function approvalLevel(
  values: { negativePaise: number; positivePaise: number },
  t: ApprovalThresholds,
): WmsApprovalLevel {
  if (values.negativePaise > t.ownerPaise) return 'owner';
  if (values.negativePaise > t.managerPaise || values.positivePaise > t.managerPaise)
    return 'manager';
  return 'none';
}

export type ApprovalRefusal = 'NOT_PERMITTED' | 'OWNER_REQUIRED' | 'LIMIT_EXCEEDED' | 'SELF';

/**
 * Can this actor approve? Owners approve anything; Managers approve manager-level
 * adjustments up to their personal limit (null = no personal limit). Nobody approves
 * their own submission.
 */
export function approvalRefusal(input: {
  level: WmsApprovalLevel;
  totalPaise: number;
  roles: readonly WmsRole[];
  canApprove: boolean;
  limitPaise: number | null;
  actorUserId: string | null;
  submittedBy: string | null;
}): ApprovalRefusal | null {
  if (!input.canApprove) return 'NOT_PERMITTED';
  if (input.actorUserId && input.actorUserId === input.submittedBy) return 'SELF';
  if (input.roles.includes('owner')) return null;
  if (input.level === 'owner') return 'OWNER_REQUIRED';
  if (input.limitPaise !== null && input.totalPaise > input.limitPaise) return 'LIMIT_EXCEEDED';
  return null;
}
