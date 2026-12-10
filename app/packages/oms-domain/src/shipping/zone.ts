/**
 * Zone resolution for rate cards (Build Spec 1 §8.5): zones are defined by pincode-pair
 * rules (same city, same state, metro to metro, rest of India, north-east and J&K) or by
 * courier-specific pincode lists.
 */
import {
  DescribedPincode,
  PincodeInfo,
  describePincode,
  isSpecialRegionState,
  normaliseCity,
  normaliseState,
  UNKNOWN_STATE,
} from './pincode';

export type ZoneRuleKind =
  'same_city' | 'same_state' | 'metro_metro' | 'special_region' | 'roi' | 'pincode_list';

/**
 * `params` by kind:
 * - `pincode_list`: `{ pincodes: string[] }` (destination in list) or
 *   `{ fromPincodes: string[], toPincodes: string[] }` (both ends match). Entries shorter
 *   than 6 digits match as prefixes ("110" = all of Delhi).
 * - `special_region`: optional `{ states: string[] }` replacing the default special list.
 */
export interface ZoneRule {
  zone: string;
  kind: ZoneRuleKind;
  priority?: number;
  params?: Record<string, unknown>;
}

/** Standard scheme, evaluated in this order: E special first, then A, B, C, D. */
export const STANDARD_ZONE_RULES: ZoneRule[] = [
  { zone: 'E', kind: 'special_region', priority: 1 },
  { zone: 'A', kind: 'same_city', priority: 2 },
  { zone: 'B', kind: 'same_state', priority: 3 },
  { zone: 'C', kind: 'metro_metro', priority: 4 },
  { zone: 'D', kind: 'roi', priority: 5 },
];

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.map((v) => String(v).trim()).filter((v) => v.length > 0);
}

function inList(pincode: string, list: string[]): boolean {
  return list.some((entry) => (entry.length >= 6 ? entry === pincode : pincode.startsWith(entry)));
}

function sameCity(a: DescribedPincode, b: DescribedPincode): boolean {
  if (a.city && b.city) return normaliseCity(a.city) === normaliseCity(b.city);
  // City unknown on either end → same 3-digit sorting district.
  return (
    a.pincode.length === 6 &&
    b.pincode.length === 6 &&
    a.pincode.slice(0, 3) === b.pincode.slice(0, 3)
  );
}

function matches(rule: ZoneRule, from: DescribedPincode, to: DescribedPincode): boolean {
  switch (rule.kind) {
    case 'special_region': {
      const states = stringList(rule.params?.states);
      const special = (d: DescribedPincode) =>
        states
          ? states.some((s) => normaliseState(s) === normaliseState(d.state))
          : isSpecialRegionState(d.state);
      // Destination there, or origin there (§2 design note).
      return special(to) || special(from);
    }
    case 'same_city':
      return sameCity(from, to);
    case 'same_state':
      return (
        from.state !== UNKNOWN_STATE && normaliseState(from.state) === normaliseState(to.state)
      );
    case 'metro_metro':
      return from.isMetro && to.isMetro;
    case 'roi':
      return true;
    case 'pincode_list': {
      const pincodes = stringList(rule.params?.pincodes);
      const fromList = stringList(rule.params?.fromPincodes);
      const toList = stringList(rule.params?.toPincodes);
      if (fromList || toList) {
        return (
          (!fromList || inList(from.pincode, fromList)) && (!toList || inList(to.pincode, toList))
        );
      }
      return pincodes ? inList(to.pincode, pincodes) : false;
    }
    default:
      return false;
  }
}

/** Rules by ascending priority; rules without a priority keep their order after the others. */
function ordered(rules: ZoneRule[]): ZoneRule[] {
  return rules
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => {
      const pa = a.rule.priority ?? Number.POSITIVE_INFINITY;
      const pb = b.rule.priority ?? Number.POSITIVE_INFINITY;
      return pa === pb ? a.index - b.index : pa - pb;
    })
    .map((x) => x.rule);
}

/**
 * Zone for a lane. First matching rule wins; when nothing matches, falls back to the rule
 * set's `roi` zone, else 'D' (so an empty custom rule set prices everything as D).
 */
export function resolveZone(
  from: PincodeInfo,
  to: PincodeInfo,
  rules: ZoneRule[] = STANDARD_ZONE_RULES,
): { zone: string; kind: ZoneRuleKind } {
  const a = describePincode(from.pincode, from);
  const b = describePincode(to.pincode, to);
  const list = ordered(rules);
  for (const rule of list) {
    if (matches(rule, a, b)) return { zone: rule.zone, kind: rule.kind };
  }
  const roi = list.find((r) => r.kind === 'roi');
  return { zone: roi?.zone ?? 'D', kind: 'roi' };
}
