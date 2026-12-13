import { normaliseState } from '../shipping/pincode';

/**
 * Warehouse allocation (Build Spec 1 §10): candidates are sellable locations with stock for all
 * lines (or any line when splitting is allowed), filtered by channel-to-location rules, ranked by
 * channel-rule priority, then location priority, then distance to the destination, then stock
 * depth.
 */

export const DISTANCE_CLASSES = ['same_prefix', 'same_state', 'other'] as const;
export type DistanceClass = (typeof DISTANCE_CLASSES)[number];

/** Same 3-digit pincode prefix > same state > anywhere else. */
export function distanceClass(
  origin: { pincode: string; state: string },
  destination: { pincode: string; state: string },
): DistanceClass {
  if (origin.pincode.slice(0, 3) === destination.pincode.slice(0, 3)) return 'same_prefix';
  if (origin.state && normaliseState(origin.state) === normaliseState(destination.state))
    return 'same_state';
  return 'other';
}

export interface LocationCandidateInput {
  locationId: string;
  /** Every open line can be served in full here. */
  fullStock: boolean;
  /** At least one unit of some open line is available here. */
  anyStock: boolean;
  /** No channel rule for the order's channel, or this location is listed for it. */
  channelAllowed: boolean;
  /** Priority from the channel rule (lower first); null when no rule names this location. */
  channelPriority: number | null;
  /** Location priority from its calendar (lower first; default 100). */
  locationPriority: number;
  distanceClass: DistanceClass;
  /** Units available here across the order's SKUs (tie-breaker: deeper stock first). */
  stockDepth: number;
}

export interface RankedLocation<T extends LocationCandidateInput> {
  candidate: T;
  rank: number;
  /** Can take the order now: allowed and full stock (or any stock when split is allowed). */
  eligible: boolean;
}

const DISTANCE_ORDER: Record<DistanceClass, number> = { same_prefix: 0, same_state: 1, other: 2 };

/** Ranks every candidate; eligible ones first. Rank 1 that is eligible is the recommendation. */
export function rankLocations<T extends LocationCandidateInput>(
  candidates: T[],
  options: { splitAllowed?: boolean } = {},
): RankedLocation<T>[] {
  const eligible = (c: T) =>
    c.channelAllowed && (c.fullStock || (options.splitAllowed === true && c.anyStock));
  return [...candidates]
    .sort(
      (a, b) =>
        Number(eligible(b)) - Number(eligible(a)) ||
        Number(b.channelAllowed) - Number(a.channelAllowed) ||
        Number(b.fullStock) - Number(a.fullStock) ||
        Number(b.anyStock) - Number(a.anyStock) ||
        (a.channelPriority ?? Number.MAX_SAFE_INTEGER) -
          (b.channelPriority ?? Number.MAX_SAFE_INTEGER) ||
        a.locationPriority - b.locationPriority ||
        DISTANCE_ORDER[a.distanceClass] - DISTANCE_ORDER[b.distanceClass] ||
        b.stockDepth - a.stockDepth ||
        a.locationId.localeCompare(b.locationId),
    )
    .map((candidate, index) => ({ candidate, rank: index + 1, eligible: eligible(candidate) }));
}
