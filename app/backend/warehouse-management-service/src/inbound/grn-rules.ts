import { WmsGrnStatus } from '@oms/shared-types';

/**
 * Pure GRN rules (task.md §7.6, P5-BE-02): QC requirement, excess over tolerance, batch /
 * expiry completeness, barcode multipliers and the next status after QC. No I/O.
 */

export type QcPolicy = 'none' | 'by_item_class' | 'all';

/** QC is needed per warehouse policy: never, always, or when the item class has a checklist. */
export function qcRequired(policy: QcPolicy, itemClass: string, classesWithChecklist: string[]) {
  if (policy === 'none') return false;
  if (policy === 'all') return true;
  return classesWithChecklist.includes(itemClass);
}

export interface ExcessInput {
  expectedQty: number;
  receivedQty: number;
}

/**
 * Units received above the expected quantity plus tolerance. A line with nothing expected
 * (an unexpected SKU on a PO) is all excess. Blind receipts have no expectation to exceed.
 */
export function excessQty(line: ExcessInput, tolerancePct: number, isBlind: boolean): number {
  if (isBlind) return 0;
  const allowed = line.expectedQty * (1 + tolerancePct / 100);
  const over = line.receivedQty - allowed;
  return over > 1e-9 ? round3(line.receivedQty - line.expectedQty) : 0;
}

export function needsExcessApproval(
  lines: ExcessInput[],
  tolerancePct: number,
  isBlind: boolean,
): boolean {
  return lines.some((l) => excessQty(l, tolerancePct, isBlind) > 0);
}

export interface LineCompleteness {
  skuCode: string;
  receivedQty: number;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  batchNo: string | null;
  expiresOn: string | null;
}

/** Problems that stop a GRN booking stock: batch / expiry missing where the SKU needs them. */
export function lineProblems(line: LineCompleteness): { code: string; message: string }[] {
  if (line.receivedQty <= 0) return [];
  const problems: { code: string; message: string }[] = [];
  if (line.isBatchTracked && !line.batchNo)
    problems.push({ code: 'BATCH_REQUIRED', message: `${line.skuCode} needs a batch number` });
  if (line.isExpiryTracked && !line.expiresOn)
    problems.push({ code: 'EXPIRY_REQUIRED', message: `${line.skuCode} needs an expiry date` });
  return problems;
}

/** A case or inner barcode counts `qtyPer` units per scan (task.md §7.6). */
export function scannedUnits(scans: number, qtyPer: number): number {
  return scans * Math.max(1, qtyPer);
}

/** Status once counting ends: QC first when any line needs it. */
export function statusAfterCount(anyQc: boolean): WmsGrnStatus {
  return anyQc ? 'qc_pending' : 'qc_done';
}

/** QC status for a line from its result. */
export function qcStatusFor(accepted: number, rejected: number): 'passed' | 'failed' | 'partial' {
  if (rejected <= 0) return 'passed';
  if (accepted <= 0) return 'failed';
  return 'partial';
}

/** Days until an ISO date (UTC midnight), or null. */
export function daysUntil(isoDate: string | null, today: Date = new Date()): number | null {
  if (!isoDate) return null;
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) - start) / 86_400_000);
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
