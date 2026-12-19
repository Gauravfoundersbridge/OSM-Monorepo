import type {
  BinRef,
  ExpectedReturn,
  GradeRule,
  ReturnGrade,
  ReturnLineRef,
  ReturnLookup,
  ReturnSuggestions,
} from './types';

/**
 * Return receiving and grading on the device (P9-FL-01, task.md §7.8 / §11 Return): scan the
 * parcel → expected items → scan item → grade → photo → suggested bin → scan bin → Done, sent
 * as one `return.complete`. Pure helpers; the screen keeps the work in the floor store.
 */

/** Same values as WMS_RETURN_GRADE_RULES; used until the server's copy arrives. */
export const DEFAULT_GRADE_RULES: Record<ReturnGrade, GradeRule> = {
  A: { disposition: 'restock', toState: 'available', zoneKind: 'returns', photoRequired: false },
  B: { disposition: 'refurbish', toState: 'qc_hold', zoneKind: 'qc', photoRequired: true },
  C: { disposition: 'damaged', toState: 'damaged', zoneKind: 'damaged', photoRequired: true },
  D: { disposition: 'claim', toState: null, zoneKind: null, photoRequired: true },
  E: {
    disposition: 'quarantine',
    toState: 'returned',
    zoneKind: 'quarantine',
    photoRequired: true,
  },
};

export const GRADE_LABEL: Record<ReturnGrade, string> = {
  A: 'Restock (as new)',
  B: 'Refurbish',
  C: 'Damaged',
  D: 'Missing (claim)',
  E: 'Wrong item (quarantine)',
};

/** Grades a scanned unit can get; D is for expected units that did not arrive. */
export const SCAN_GRADES: ReturnGrade[] = ['A', 'B', 'C', 'E'];

export const returnWorkKey = (key: string): string => `return:${key}`;

export interface ReturnItemEntry {
  /** Local id (ULID) so an entry can be removed before Done. */
  id: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  qty: number;
  batchId: string | null;
  batchNo: string | null;
  orderLineId: string | null;
  grade: ReturnGrade;
  photoFileIds: string[];
  toBinId: string | null;
  toBinCode: string | null;
  /** Not on the expected return (or the whole return is unexpected). */
  unexpected: boolean;
}

export interface ReturnWork {
  /** What was scanned on the parcel. */
  code: string;
  lookup: ReturnLookup | null;
  /** True when the server has no expected return for the code, or the device was offline. */
  unexpected: boolean;
  /** The device could not ask the server (offline unexpected return). */
  offline: boolean;
  items: ReturnItemEntry[];
  /** One photo of the opened parcel covers every missing (grade D) unit. */
  missingPhotoFileIds: string[];
}

export const gradeRules = (fromServer?: Record<ReturnGrade, GradeRule> | null) =>
  fromServer ?? DEFAULT_GRADE_RULES;

export const photoRequired = (
  grade: ReturnGrade,
  rules: Record<ReturnGrade, GradeRule> = DEFAULT_GRADE_RULES,
): boolean => rules[grade]?.photoRequired ?? grade !== 'A';

/** Does a scanned parcel code name this expected return? */
export function codeMatches(expected: ExpectedReturn, code: string): boolean {
  const c = code.trim().toUpperCase();
  return [expected.awb, expected.orderNo, expected.orderId, expected.omsReturnId, expected.id]
    .filter((x): x is string => !!x)
    .some((x) => x.toUpperCase() === c);
}

/** Units of each expected line not yet scanned. */
export function remainingByLine(
  expected: ExpectedReturn | null,
  items: ReturnItemEntry[],
): (ReturnLineRef & { remaining: number; scanned: number })[] {
  if (!expected) return [];
  const used = new Map<number, number>();
  // Items carry the order line they were matched to; lines without an id match by SKU.
  for (const it of items) {
    if (it.unexpected) continue;
    const idx = expected.lines.findIndex((l) =>
      it.orderLineId ? l.orderLineId === it.orderLineId : l.skuId === it.skuId,
    );
    if (idx >= 0) used.set(idx, (used.get(idx) ?? 0) + it.qty);
  }
  return expected.lines.map((l, i) => {
    const scanned = +(used.get(i) ?? 0).toFixed(3);
    return { ...l, scanned, remaining: Math.max(0, +(l.qty - scanned).toFixed(3)) };
  });
}

/** The expected line a scanned SKU belongs to: the first of that SKU with units left. */
export function matchLine(
  expected: ExpectedReturn | null,
  items: ReturnItemEntry[],
  skuId: string,
): ReturnLineRef | null {
  if (!expected) return null;
  const rows = remainingByLine(expected, items);
  return (
    rows.find((r) => r.skuId === skuId && r.remaining > 0) ??
    rows.find((r) => r.skuId === skuId) ??
    null
  );
}

/**
 * Where a graded unit should go (§7.8): A → the SKU's restock bin, else the returns bin; B →
 * refurbish; C → damaged; E → quarantine. Unexpected returns always go to quarantine.
 */
export function suggestedBin(
  grade: ReturnGrade,
  skuId: string,
  unexpected: boolean,
  lookup: ReturnLookup | null,
  fallback: ReturnSuggestions | null | undefined,
): BinRef {
  const s = lookup?.suggestions;
  const pick = (k: keyof ReturnSuggestions): BinRef => s?.[k] ?? fallback?.[k] ?? null;
  if (unexpected) return pick('quarantine');
  switch (grade) {
    case 'A':
      return s?.restockBySku?.[skuId] ?? pick('returns');
    case 'B':
      return pick('refurbish');
    case 'C':
      return pick('damaged');
    case 'E':
      return pick('quarantine');
    default:
      return null;
  }
}

export interface ReturnCompleteItem {
  skuId: string;
  qty: number;
  batchId?: string;
  batchNo?: string;
  orderLineId?: string;
  grade: ReturnGrade;
  photoFileIds?: string[];
  toBinId?: string;
  missing?: boolean;
}

/**
 * `return.complete` payload. Expected units not scanned go as grade D `missing` items with the
 * parcel photo (the server would add them itself, but without a photo it refuses the event).
 */
export function returnCompletePayload(work: ReturnWork): {
  expectedReturnId?: string;
  code: string;
  sourceKind?: 'unexpected';
  items: ReturnCompleteItem[];
} {
  const expected = work.unexpected ? null : (work.lookup?.expected ?? null);
  const items: ReturnCompleteItem[] = work.items.map((it) => ({
    skuId: it.skuId,
    qty: it.qty,
    ...(it.batchId ? { batchId: it.batchId } : {}),
    ...(it.batchNo && !it.batchId ? { batchNo: it.batchNo } : {}),
    ...(it.orderLineId ? { orderLineId: it.orderLineId } : {}),
    grade: it.grade,
    ...(it.photoFileIds.length ? { photoFileIds: it.photoFileIds } : {}),
    ...(it.toBinId ? { toBinId: it.toBinId } : {}),
  }));
  for (const line of missingLines(work))
    items.push({
      skuId: line.skuId,
      qty: line.remaining,
      ...(line.batchId ? { batchId: line.batchId } : {}),
      ...(line.orderLineId ? { orderLineId: line.orderLineId } : {}),
      grade: 'D',
      missing: true,
      ...(work.missingPhotoFileIds.length ? { photoFileIds: work.missingPhotoFileIds } : {}),
    });
  return {
    ...(expected ? { expectedReturnId: expected.id } : {}),
    code: work.code,
    ...(work.unexpected ? { sourceKind: 'unexpected' as const } : {}),
    items,
  };
}

export function missingLines(work: ReturnWork) {
  if (work.unexpected) return [];
  return remainingByLine(work.lookup?.expected ?? null, work.items).filter((l) => l.remaining > 0);
}

/** Why Done is not allowed yet (empty = ready). */
export function returnBlockers(
  work: ReturnWork,
  rules: Record<ReturnGrade, GradeRule> = DEFAULT_GRADE_RULES,
): string[] {
  const out: string[] = [];
  if (!work.items.length && !missingLines(work).length) out.push('scan at least one item');
  if (work.items.some((it) => photoRequired(it.grade, rules) && !it.photoFileIds.length))
    out.push('a photo for every grade B–E item');
  if (missingLines(work).length && photoRequired('D', rules) && !work.missingPhotoFileIds.length)
    out.push('a photo of the opened parcel for the missing units');
  return out;
}
