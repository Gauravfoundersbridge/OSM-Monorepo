import { WmsPutawayConditions, WmsPutawayTarget } from '@oms/shared-types';

/**
 * Put-away rule engine (task.md §7.6, P5-BE-05). Pure: the service loads rules and candidate
 * bins, this ranks destinations. Rules run in priority order; each matching rule contributes
 * bins for its target, then a default chain (same-SKU bin, then pick face or bulk) follows,
 * so there is always a suggestion when any bin can take the stock.
 */

export interface PutawayItem {
  skuId: string;
  category: string;
  itemClass: string;
  isBatchTracked: boolean;
  batchId: string | null;
  daysToExpiry: number | null;
  qty: number;
  vendorPartyId: string | null;
}

export interface PutawayRule {
  id: string;
  priority: number;
  name: string;
  conditions: WmsPutawayConditions;
  targetKind: WmsPutawayTarget;
  targetZoneId: string | null;
  targetBinId: string | null;
}

export interface CandidateBin {
  id: string;
  code: string;
  zoneId: string;
  zoneKind: string;
  pickSequence: number;
  status: string;
  allowedItemClasses: string[];
  mixedSkuAllowed: boolean;
  mixedBatchAllowed: boolean;
  fixedSkuId: string | null;
  /** How many more units of this SKU fit, by the bin type's measure. */
  freeUnits: number;
  /** SKUs currently in the bin (any state that occupies it). */
  skuIds: string[];
  /** Batches of this SKU in the bin. */
  batchIds: (string | null)[];
}

export interface Suggestion {
  binId: string;
  binCode: string;
  ruleId: string | null;
  ruleName: string;
  freeUnits: number;
  fits: boolean;
}

const MAX_SUGGESTIONS = 5;

export function ruleMatches(rule: PutawayRule, item: PutawayItem): boolean {
  const c = rule.conditions ?? {};
  if (c.itemClass && c.itemClass !== item.itemClass) return false;
  if (c.category && c.category !== item.category) return false;
  if (c.skuId && c.skuId !== item.skuId) return false;
  if (c.batchTracked !== undefined && c.batchTracked !== item.isBatchTracked) return false;
  if (c.expiryWithinDays !== undefined) {
    if (item.daysToExpiry === null || item.daysToExpiry > c.expiryWithinDays) return false;
  }
  if (c.minQty !== undefined && item.qty < c.minQty) return false;
  if (c.vendorPartyId && c.vendorPartyId !== item.vendorPartyId) return false;
  return true;
}

/** Hard bin rules: blocked, item class, fixed SKU, mixing, room for at least one unit. */
export function binAccepts(bin: CandidateBin, item: PutawayItem): boolean {
  if (bin.status === 'blocked') return false;
  if (bin.allowedItemClasses.length > 0 && !bin.allowedItemClasses.includes(item.itemClass))
    return false;
  if (bin.fixedSkuId && bin.fixedSkuId !== item.skuId) return false;
  const otherSku = bin.skuIds.some((s) => s !== item.skuId);
  if (otherSku && !bin.mixedSkuAllowed) return false;
  const otherBatch = bin.batchIds.some((b) => b !== item.batchId);
  if (otherBatch && !bin.mixedBatchAllowed) return false;
  return bin.freeUnits >= 1;
}

const STORAGE_ZONES = ['pick', 'bulk'];
const bySequence = (a: CandidateBin, b: CandidateBin): number =>
  a.pickSequence - b.pickSequence || a.code.localeCompare(b.code);
const holdsSku = (bin: CandidateBin, item: PutawayItem): boolean => bin.skuIds.includes(item.skuId);
const isEmpty = (bin: CandidateBin): boolean => bin.skuIds.length === 0;

/** Bins holding the SKU first (same batch before other batches), then empty bins. */
function sameThenEmpty(bins: CandidateBin[], item: PutawayItem): CandidateBin[] {
  const same = bins
    .filter((b) => holdsSku(b, item))
    .sort(
      (a, b) =>
        Number(b.batchIds.includes(item.batchId)) - Number(a.batchIds.includes(item.batchId)) ||
        bySequence(a, b),
    );
  return [...same, ...bins.filter(isEmpty).sort(bySequence)];
}

export function targetBins(
  target: Pick<PutawayRule, 'targetKind' | 'targetZoneId' | 'targetBinId'>,
  item: PutawayItem,
  eligible: CandidateBin[],
): CandidateBin[] {
  const storage = eligible.filter((b) => STORAGE_ZONES.includes(b.zoneKind));
  switch (target.targetKind) {
    case 'fixed_bin':
      return target.targetBinId
        ? eligible.filter((b) => b.id === target.targetBinId)
        : eligible.filter((b) => b.fixedSkuId === item.skuId).sort(bySequence);
    case 'same_sku_bin':
      return storage.filter((b) => holdsSku(b, item)).sort(bySequence);
    case 'zone':
      return sameThenEmpty(
        eligible.filter((b) => b.zoneId === target.targetZoneId),
        item,
      );
    case 'nearest_empty':
      return storage.filter((b) => b.zoneKind === 'pick' && isEmpty(b)).sort(bySequence);
    case 'bulk_or_pick': {
      const pick = storage.filter((b) => b.zoneKind === 'pick');
      const bestPickRoom = Math.max(0, ...pick.map((b) => b.freeUnits));
      const zone = item.qty > bestPickRoom ? 'bulk' : 'pick';
      return sameThenEmpty(
        storage.filter((b) => b.zoneKind === zone),
        item,
      );
    }
  }
}

const DEFAULT_CHAIN: Pick<PutawayRule, 'targetKind' | 'targetZoneId' | 'targetBinId'>[] = [
  { targetKind: 'same_sku_bin', targetZoneId: null, targetBinId: null },
  { targetKind: 'bulk_or_pick', targetZoneId: null, targetBinId: null },
];

/**
 * Ranked destinations for `item`. Bins that fit the whole quantity come before bins that
 * only fit part of it (the operator can split), keeping rule order inside each group.
 */
export function suggestPutaway(
  item: PutawayItem,
  rules: PutawayRule[],
  bins: CandidateBin[],
): Suggestion[] {
  const eligible = bins.filter((b) => binAccepts(b, item));
  const ordered: Suggestion[] = [];
  const seen = new Set<string>();
  const push = (list: CandidateBin[], ruleId: string | null, ruleName: string): void => {
    for (const bin of list) {
      if (seen.has(bin.id)) continue;
      seen.add(bin.id);
      ordered.push({
        binId: bin.id,
        binCode: bin.code,
        ruleId,
        ruleName,
        freeUnits: Math.floor(bin.freeUnits),
        fits: bin.freeUnits + 1e-9 >= item.qty,
      });
    }
  };
  for (const rule of [...rules].sort((a, b) => a.priority - b.priority))
    if (ruleMatches(rule, item)) push(targetBins(rule, item, eligible), rule.id, rule.name);
  push(targetBins(DEFAULT_CHAIN[0], item, eligible), null, 'Same SKU bin (default)');
  push(targetBins(DEFAULT_CHAIN[1], item, eligible), null, 'Pick face or bulk (default)');
  const fitting = ordered.filter((s) => s.fits);
  const partial = ordered.filter((s) => !s.fits);
  return [...fitting, ...partial].slice(0, MAX_SUGGESTIONS);
}
