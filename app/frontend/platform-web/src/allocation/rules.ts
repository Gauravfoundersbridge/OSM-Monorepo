/**
 * Rule editor form state ↔ API JSON (`conditions`, `outcome`) and one-line descriptions.
 * The form works in rupees and kilograms; the API takes paise and grams.
 */
import {
  AllocationRule,
  CourierMode,
  RuleConditions,
  RuleInput,
  RuleOutcome,
  STRATEGY_LABELS,
  Strategy,
  ValueRange,
} from './types';

export interface RuleDraft {
  name: string;
  isActive: boolean;
  channels: string[];
  paymentModes: ('cod' | 'prepaid')[];
  minValue: string;
  maxValue: string;
  minWeightKg: string;
  maxWeightKg: string;
  states: string;
  zones: string;
  pincodes: string;
  pincodePrefixes: string;
  skuCodes: string;
  locationIds: string[];
  priority: '' | 'yes' | 'no';
  b2b: '' | 'yes' | 'no';
  outcomeKind: RuleOutcome['kind'];
  courierAccountId: string;
  mode: CourierMode;
  priorityList: string[];
  strategy: Strategy;
  allow: string[];
  block: string[];
  /** Weighted split rows; percent as typed. */
  weighted: { courierAccountId: string; mode: CourierMode; percent: string }[];
}

export const emptyDraft = (): RuleDraft => ({
  name: '',
  isActive: true,
  channels: [],
  paymentModes: [],
  minValue: '',
  maxValue: '',
  minWeightKg: '',
  maxWeightKg: '',
  states: '',
  zones: '',
  pincodes: '',
  pincodePrefixes: '',
  skuCodes: '',
  locationIds: [],
  priority: '',
  b2b: '',
  outcomeKind: 'priority_list',
  courierAccountId: '',
  mode: 'surface',
  priorityList: [],
  strategy: 'balanced',
  allow: [],
  block: [],
  weighted: [
    { courierAccountId: '', mode: 'surface', percent: '60' },
    { courierAccountId: '', mode: 'surface', percent: '40' },
  ],
});

const list = (value: string): string[] =>
  value
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);

const num = (value: string, scale: number): number | undefined =>
  value.trim() === '' || !Number.isFinite(Number(value))
    ? undefined
    : Math.round(Number(value) * scale);

function range(min: string, max: string, scale: number): ValueRange | undefined {
  const r: ValueRange = {};
  const lo = num(min, scale);
  const hi = num(max, scale);
  if (lo !== undefined) r.min = lo;
  if (hi !== undefined) r.max = hi;
  return Object.keys(r).length ? r : undefined;
}

const unscale = (value: number | undefined, scale: number): string =>
  value === undefined ? '' : String(value / scale);

const tri = (value: boolean | undefined): '' | 'yes' | 'no' =>
  value === undefined ? '' : value ? 'yes' : 'no';

export function draftFromRule(rule: AllocationRule): RuleDraft {
  const c = rule.conditions ?? {};
  const o = rule.outcome;
  const base = emptyDraft();
  return {
    ...base,
    name: rule.name,
    isActive: rule.isActive,
    channels: c.channels ?? [],
    paymentModes: c.paymentModes ?? [],
    minValue: unscale(c.orderValuePaise?.min, 100),
    maxValue: unscale(c.orderValuePaise?.max, 100),
    minWeightKg: unscale(c.weightG?.min, 1000),
    maxWeightKg: unscale(c.weightG?.max, 1000),
    states: (c.destination?.states ?? []).join(', '),
    zones: (c.destination?.zones ?? []).join(', '),
    pincodes: (c.destination?.pincodes ?? []).join(', '),
    pincodePrefixes: (c.destination?.pincodePrefixes ?? []).join(', '),
    skuCodes: (c.skuCodes ?? []).join(', '),
    locationIds: c.locationIds ?? [],
    priority: tri(c.priority),
    b2b: tri(c.b2b),
    outcomeKind: o.kind,
    courierAccountId: o.kind === 'courier' ? o.courierAccountId : '',
    mode:
      o.kind === 'courier'
        ? o.mode
        : o.kind === 'priority_list'
          ? (o.mode ?? 'surface')
          : 'surface',
    priorityList: o.kind === 'priority_list' ? o.courierAccountIds : [],
    strategy: o.kind === 'strategy' ? o.strategy : 'balanced',
    allow: o.kind === 'strategy' ? (o.allow ?? []) : [],
    block: o.kind === 'strategy' ? (o.block ?? []) : [],
    weighted:
      o.kind === 'weighted_split'
        ? o.splits.map((s) => ({ ...s, percent: String(s.percent) }))
        : base.weighted,
  };
}

/** Only the conditions that are set; an empty object matches every order. */
export function buildConditions(d: RuleDraft): RuleConditions {
  const c: RuleConditions = {};
  if (d.channels.length) c.channels = d.channels;
  if (d.paymentModes.length) c.paymentModes = d.paymentModes;
  const value = range(d.minValue, d.maxValue, 100);
  if (value) c.orderValuePaise = value;
  const weight = range(d.minWeightKg, d.maxWeightKg, 1000);
  if (weight) c.weightG = weight;
  const destination: NonNullable<RuleConditions['destination']> = {};
  if (list(d.states).length) destination.states = list(d.states);
  if (list(d.zones).length) destination.zones = list(d.zones).map((z) => z.toUpperCase());
  if (list(d.pincodes).length) destination.pincodes = list(d.pincodes);
  if (list(d.pincodePrefixes).length) destination.pincodePrefixes = list(d.pincodePrefixes);
  if (Object.keys(destination).length) c.destination = destination;
  if (list(d.skuCodes).length) c.skuCodes = list(d.skuCodes);
  if (d.locationIds.length) c.locationIds = d.locationIds;
  if (d.priority) c.priority = d.priority === 'yes';
  if (d.b2b) c.b2b = d.b2b === 'yes';
  return c;
}

export function buildOutcome(d: RuleDraft): RuleOutcome {
  if (d.outcomeKind === 'courier')
    return { kind: 'courier', courierAccountId: d.courierAccountId, mode: d.mode };
  if (d.outcomeKind === 'priority_list')
    return { kind: 'priority_list', courierAccountIds: d.priorityList };
  if (d.outcomeKind === 'weighted_split')
    return {
      kind: 'weighted_split',
      splits: d.weighted.map((w) => ({
        courierAccountId: w.courierAccountId,
        mode: w.mode,
        percent: Number(w.percent),
      })),
    };
  const outcome: RuleOutcome = { kind: 'strategy', strategy: d.strategy };
  if (d.allow.length) outcome.allow = d.allow;
  if (d.block.length) outcome.block = d.block;
  return outcome;
}

export const buildRuleInput = (d: RuleDraft): RuleInput => ({
  name: d.name.trim(),
  isActive: d.isActive,
  conditions: buildConditions(d),
  outcome: buildOutcome(d),
});

/** Problems that stop the rule being saved. */
export function draftErrors(d: RuleDraft): string[] {
  const errors: string[] = [];
  if (!d.name.trim()) errors.push('Give the rule a name.');
  const bad = (v: string) => v.trim() !== '' && !(Number(v) >= 0);
  if ([d.minValue, d.maxValue, d.minWeightKg, d.maxWeightKg].some(bad))
    errors.push('Value and weight limits must be positive numbers.');
  if (num(d.minValue, 1)! > num(d.maxValue, 1)!) errors.push('Order value: "from" is above "to".');
  if (num(d.minWeightKg, 1)! > num(d.maxWeightKg, 1)!) errors.push('Weight: "from" is above "to".');
  if (list(d.pincodes).some((p) => !/^\d{6}$/.test(p))) errors.push('Pincodes must be 6 digits.');
  if (list(d.pincodePrefixes).some((p) => !/^\d{1,5}$/.test(p)))
    errors.push('Pincode prefixes must be 1 to 5 digits.');
  if (d.outcomeKind === 'courier' && !d.courierAccountId) errors.push('Choose the courier.');
  if (d.outcomeKind === 'priority_list' && !d.priorityList.length)
    errors.push('Add at least one courier to the preference list.');
  if (d.outcomeKind === 'strategy' && d.allow.some((id) => d.block.includes(id)))
    errors.push('A courier cannot be on both the allow list and the block list.');
  if (d.outcomeKind === 'weighted_split') errors.push(...weightedSplitErrors(d.weighted));
  return errors;
}

/** Weighted split: two or more rows, each courier chosen once per mode, whole percents = 100. */
export function weightedSplitErrors(rows: RuleDraft['weighted']): string[] {
  const errors: string[] = [];
  if (rows.length < 2) errors.push('A weighted split needs at least two couriers.');
  if (rows.some((r) => !r.courierAccountId)) errors.push('Choose a courier on every split row.');
  const keys = rows.filter((r) => r.courierAccountId).map((r) => `${r.courierAccountId}|${r.mode}`);
  if (new Set(keys).size !== keys.length)
    errors.push('Each courier and mode can appear only once.');
  const percents = rows.map((r) => Number(r.percent));
  if (percents.some((p) => !Number.isInteger(p) || p <= 0 || p > 100))
    errors.push('Each percent must be a whole number from 1 to 100.');
  const total = percents.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  if (total !== 100) errors.push(`Split percents must total 100 (now ${total}).`);
  return errors;
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const kgText = (g: number) =>
  `${(g / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;

function rangeText(label: string, r: ValueRange | undefined, fmt: (n: number) => string) {
  if (!r) return null;
  if (r.min !== undefined && r.max !== undefined) return `${label} ${fmt(r.min)}–${fmt(r.max)}`;
  if (r.min !== undefined) return `${label} ≥ ${fmt(r.min)}`;
  if (r.max !== undefined) return `${label} ≤ ${fmt(r.max)}`;
  return null;
}

export function describeConditions(
  c: RuleConditions,
  locationName: (id: string) => string = (id) => id,
): string {
  const parts = [
    c.channels?.length ? `Channel ${c.channels.join(' / ')}` : null,
    c.paymentModes?.length
      ? `Payment ${c.paymentModes.map((p) => p.toUpperCase()).join(' / ')}`
      : null,
    rangeText('Value', c.orderValuePaise, rupees),
    rangeText('Weight', c.weightG, kgText),
    c.destination?.states?.length ? `State in ${c.destination.states.join(', ')}` : null,
    c.destination?.zones?.length ? `Zone ${c.destination.zones.join(' / ')}` : null,
    c.destination?.pincodes?.length ? `${c.destination.pincodes.length} pincode(s)` : null,
    c.destination?.pincodePrefixes?.length
      ? `Pincode starts ${c.destination.pincodePrefixes.join(' / ')}`
      : null,
    c.skuCodes?.length ? `SKU ${c.skuCodes.join(', ')}` : null,
    c.locationIds?.length ? `From ${c.locationIds.map(locationName).join(' / ')}` : null,
    c.priority === undefined ? null : c.priority ? 'Priority' : 'Not priority',
    c.b2b === undefined ? null : c.b2b ? 'B2B' : 'B2C',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Every order';
}

export function describeOutcome(o: RuleOutcome, courierName: (id: string) => string): string {
  if (o.kind === 'courier') return `${courierName(o.courierAccountId)} · ${o.mode}`;
  if (o.kind === 'priority_list')
    return o.courierAccountIds.map((id, i) => `${i + 1}. ${courierName(id)}`).join(' → ');
  if (o.kind === 'weighted_split')
    return o.splits
      .map((s) => `${courierName(s.courierAccountId)} ${s.mode} ${s.percent}%`)
      .join(' / ');
  const label = STRATEGY_LABELS[o.strategy]?.split(' (')[0] ?? o.strategy;
  const extra = [
    o.allow?.length ? `only ${o.allow.map(courierName).join(', ')}` : null,
    o.block?.length ? `never ${o.block.map(courierName).join(', ')}` : null,
  ].filter(Boolean);
  return extra.length ? `${label} (${extra.join('; ')})` : label;
}
