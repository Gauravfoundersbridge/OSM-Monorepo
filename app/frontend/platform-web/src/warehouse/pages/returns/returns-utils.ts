import type { ReturnDisposition, ReturnGrade, ReturnReceiptDetail } from '../../api/types';

/** Sub-navigation shared by the returns screens (task.md §10 Returns). */
export const RETURNS_TABS = [
  { to: 'expected', label: 'Expected returns' },
  { to: 'receive', label: 'Receive return / RTO' },
  { to: 'grading', label: 'Grading queue' },
  { to: 'graded', label: 'Graded' },
  { to: 'dispositions', label: 'Dispositions' },
] as const;

type SuggestionKey = keyof ReturnReceiptDetail['suggestions'];

/**
 * Grade → disposition (task.md §7.8, mirrors WMS_RETURN_GRADE_RULES): photos are required for
 * B to E; D (missing) books no stock, so it has no bin.
 */
export const GRADE_RULES: Record<
  ReturnGrade,
  {
    label: string;
    disposition: ReturnDisposition;
    photoRequired: boolean;
    bin: SuggestionKey | null;
  }
> = {
  A: { label: 'A — Restock as new', disposition: 'restock', photoRequired: false, bin: 'returns' },
  B: {
    label: 'B — Refurbish / repack',
    disposition: 'refurbish',
    photoRequired: true,
    bin: 'refurbish',
  },
  C: { label: 'C — Damaged', disposition: 'damaged', photoRequired: true, bin: 'damaged' },
  D: { label: 'D — Missing (claim)', disposition: 'claim', photoRequired: true, bin: null },
  E: {
    label: 'E — Wrong item (quarantine)',
    disposition: 'quarantine',
    photoRequired: true,
    bin: 'quarantine',
  },
};

export const DISPOSITION_LABELS: Record<ReturnDisposition, string> = {
  restock: 'Restock',
  refurbish: 'Refurbish',
  damaged: 'Damaged',
  claim: 'Claim',
  quarantine: 'Quarantine',
};

export const SOURCE_LABELS: Record<string, string> = {
  return: 'Customer return',
  rto: 'RTO',
  unexpected: 'Unexpected',
};

/**
 * The bin a graded item should go to: the item's own suggestion for a restock, otherwise the
 * receipt's zone suggestion for the grade. Unexpected receipts always go to quarantine.
 */
export function suggestedBin(
  receipt: Pick<ReturnReceiptDetail, 'suggestions' | 'sourceKind'>,
  item: { suggestedBinId: string | null; suggestedBinCode: string | null },
  grade: ReturnGrade | '',
): { binId: string; binCode: string } | null {
  if (!grade) return null;
  const rule = GRADE_RULES[grade];
  if (!rule.bin) return null;
  if (receipt.sourceKind === 'unexpected') return receipt.suggestions.quarantine;
  if (grade === 'A' && item.suggestedBinId)
    return { binId: item.suggestedBinId, binCode: item.suggestedBinCode ?? '' };
  return receipt.suggestions[rule.bin];
}

/** Why a draft grade cannot be saved yet, or null when it can. */
export function gradeProblem(grade: ReturnGrade | '', photoCount: number): string | null {
  if (!grade) return null;
  if (GRADE_RULES[grade].photoRequired && photoCount === 0)
    return `Attach a photo: grade ${grade} needs one.`;
  return null;
}
