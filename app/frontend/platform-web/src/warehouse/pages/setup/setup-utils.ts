import type { PutawayConditions } from '../../api/types';
import { humanise } from '../../components';
/** Constants and validators shared by the setup screens (kept out of .tsx for fast refresh). */
export const LOCATION_KINDS = ['warehouse', 'owned_not_controlled', 'in_transit'] as const;
export const ZONE_KINDS = [
  'receiving',
  'qc',
  'bulk',
  'pick',
  'packing',
  'staging',
  'returns',
  'quarantine',
  'damaged',
] as const;
export const TEMPERATURE_CLASSES = ['ambient', 'cool', 'cold', 'frozen'] as const;
export const BIN_TYPE_KINDS = ['pallet', 'shelf', 'carton_flow', 'tote_slot', 'floor'] as const;
export const CAPACITY_MEASURES = ['units', 'volume', 'weight'] as const;
export const REASON_KINDS = [
  'adjustment',
  'damage',
  'short_pick',
  'override',
  'return_grade',
  'hold',
  'block',
  'close_short',
  'return_to_oms',
] as const;

export const SUB_KINDS = ['marketplace_fc', 'dark_store', 'job_worker'];

export interface WarehouseForm {
  code: string;
  name: string;
  kind: string;
  subKind: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  gstin: string;
  stateCode: string;
  pincode: string;
  timezone: string;
  isSellable: boolean;
}

export const EMPTY_WAREHOUSE: WarehouseForm = {
  code: '',
  name: '',
  kind: 'warehouse',
  subKind: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  gstin: '',
  stateCode: '',
  pincode: '',
  timezone: 'Asia/Kolkata',
  isSellable: true,
};

/** Mirrors the backend DTO rules so most mistakes show before a round trip. */
export function validateWarehouse(form: WarehouseForm, creating: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  if (creating && !/^[A-Z0-9-]{1,32}$/.test(form.code))
    errors.code = 'Use 1–32 capital letters, digits or dashes.';
  if (!form.name.trim()) errors.name = 'Name is required.';
  else if (form.name.length > 120) errors.name = 'At most 120 characters.';
  if (form.gstin && !/^[0-9A-Z]{15}$/.test(form.gstin)) errors.gstin = 'GSTIN is 15 characters.';
  if (form.stateCode && !/^[0-9]{2}$/.test(form.stateCode))
    errors.stateCode = 'Two-digit GST state code.';
  if (form.pincode && !/^[1-9][0-9]{5}$/.test(form.pincode)) errors.pincode = 'Six-digit pincode.';
  return errors;
}

// ---------------------------------------------------------------- bulk bin pattern (§5.2)
export const MAX_BULK_BINS = 10_000;

export interface PatternForm {
  zoneId: string;
  binTypeId: string;
  prefix: string;
  aisleFrom: string;
  aisleTo: string;
  rackFrom: string;
  rackTo: string;
  shelfFrom: string;
  shelfTo: string;
  binFrom: string;
  binTo: string;
  isPickable: boolean;
  isReceivable: boolean;
  mixedSkuAllowed: boolean;
  mixedBatchAllowed: boolean;
}

export const NEW_PATTERN: PatternForm = {
  zoneId: '',
  binTypeId: '',
  prefix: '',
  aisleFrom: '1',
  aisleTo: '4',
  rackFrom: '1',
  rackTo: '10',
  shelfFrom: 'A',
  shelfTo: 'D',
  binFrom: '1',
  binTo: '3',
  isPickable: true,
  isReceivable: true,
  mixedSkuAllowed: false,
  mixedBatchAllowed: false,
};

/** Same limits as the backend's bin-pattern.ts; returns field errors (empty when valid). */
export function validatePattern(p: PatternForm): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!p.zoneId) errors.zoneId = 'Choose a zone.';
  if (!p.binTypeId) errors.binTypeId = 'Choose a bin type.';
  if (p.prefix && !/^[A-Z0-9]{1,8}$/.test(p.prefix))
    errors.prefix = '1–8 capital letters or digits.';
  const range = (from: string, to: string, key: string): void => {
    const a = Number(from);
    const b = Number(to);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > 99 || b < a)
      errors[key] = 'Whole numbers, 1 ≤ from ≤ to ≤ 99.';
  };
  range(p.aisleFrom, p.aisleTo, 'aisles');
  range(p.rackFrom, p.rackTo, 'racks');
  range(p.binFrom, p.binTo, 'bins');
  if (!/^[A-Z]$/.test(p.shelfFrom) || !/^[A-Z]$/.test(p.shelfTo) || p.shelfTo < p.shelfFrom)
    errors.shelves = 'Single letters, from ≤ to.';
  const count = patternSize(p);
  if (count > MAX_BULK_BINS)
    errors.count = `This makes ${count} bins; the limit is ${MAX_BULK_BINS}.`;
  return errors;
}

export function patternSize(p: PatternForm): number {
  const span = (from: number, to: number): number => Math.max(0, to - from + 1);
  return (
    span(Number(p.aisleFrom), Number(p.aisleTo)) *
    span(Number(p.rackFrom), Number(p.rackTo)) *
    span(p.shelfFrom.charCodeAt(0), p.shelfTo.charCodeAt(0)) *
    span(Number(p.binFrom), Number(p.binTo))
  );
}

/** First code the pattern makes, e.g. `A-01-01-A-1`. */
export function sampleCode(p: PatternForm, zoneCode: string): string {
  const prefix = p.prefix || zoneCode.replace(/-/g, '');
  const pad = (v: string): string => v.padStart(2, '0');
  return `${prefix}-${pad(p.aisleFrom)}-${pad(p.rackFrom)}-${p.shelfFrom}-${p.binFrom}`;
}

// ---------------------------------------------------------------- CSV import (§5.2)
export const BIN_CSV_TEMPLATE =
  'code,zone,bin_type,aisle,rack,shelf,position,pick_sequence,capacity_units,is_pickable,is_receivable,barcode\n' +
  'P-01-01-A-1,PICK,SHELF-S,01,01,A,1,1,,true,true,\n';

// ---------------------------------------------------------------- thresholds (§5.5)
export interface ThresholdForm {
  qcPolicy: string;
  weightTolerancePct: string;
  photoRequired: boolean;
  manualQtyThreshold: string;
  adjustmentApprovalRupees: string;
  adjustmentOwnerApprovalRupees: string;
  countVariancePct: string;
  reservationExpiryHours: string;
  strictFefo: boolean;
  receiptExcessTolerancePct: string;
  putawayAgeingHours: string;
}

/** "1500.50" rupees → "150050" paise; money never goes through floating point. */
export function rupeesToPaise(value: string): string {
  const [whole, fraction = ''] = value.trim().split('.');
  return String(BigInt(whole || '0') * 100n + BigInt((fraction + '00').slice(0, 2)));
}

export function paiseToRupees(value: string): string {
  const paise = BigInt(value || '0');
  const fraction = paise % 100n;
  return fraction === 0n
    ? String(paise / 100n)
    : `${paise / 100n}.${String(fraction).padStart(2, '0')}`;
}

export function validateThresholds(f: ThresholdForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const pct = (key: keyof ThresholdForm): void => {
    const v = f[key] as string;
    if (!/^\d+(\.\d+)?$/.test(v) || Number(v) > 100)
      errors[key] = 'A percentage between 0 and 100.';
  };
  pct('weightTolerancePct');
  pct('countVariancePct');
  if (!/^\d+$/.test(f.manualQtyThreshold)) errors.manualQtyThreshold = 'A whole number ≥ 0.';
  const money = /^\d+(\.\d{1,2})?$/;
  if (!money.test(f.adjustmentApprovalRupees))
    errors.adjustmentApprovalRupees = 'Rupees, up to 2 decimals.';
  if (!money.test(f.adjustmentOwnerApprovalRupees))
    errors.adjustmentOwnerApprovalRupees = 'Rupees, up to 2 decimals.';
  if (
    !errors.adjustmentApprovalRupees &&
    !errors.adjustmentOwnerApprovalRupees &&
    BigInt(rupeesToPaise(f.adjustmentOwnerApprovalRupees)) <
      BigInt(rupeesToPaise(f.adjustmentApprovalRupees))
  )
    errors.adjustmentOwnerApprovalRupees =
      'Owner approval limit must be at least the manager limit.';
  pct('receiptExcessTolerancePct');
  const ageing = Number(f.putawayAgeingHours);
  if (!Number.isInteger(ageing) || ageing < 1 || ageing > 720)
    errors.putawayAgeingHours = '1 to 720 hours.';
  const hours = Number(f.reservationExpiryHours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 720)
    errors.reservationExpiryHours = '1 to 720 hours.';
  return errors;
}

/** Plain-language summary of a rule's conditions. */
export function describeConditions(rule: { conditions: PutawayConditions | null }): string {
  const c = rule.conditions ?? {};
  const parts = [
    c.itemClass && `item class ${humanise(c.itemClass)}`,
    c.category && `category ${c.category}`,
    c.batchTracked !== undefined && (c.batchTracked ? 'batch-tracked' : 'not batch-tracked'),
    c.expiryWithinDays !== undefined && `expiring within ${c.expiryWithinDays} days`,
    c.minQty !== undefined && `${c.minQty}+ units`,
    c.skuId && 'one SKU',
    c.vendorPartyId && 'one vendor',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Every receipt';
}

/** WMS roles (spec §2 plus Owner, D-18), as shown on the Users & roles screen. */
export const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  ops_head: 'Ops head',
  warehouse_manager: 'Warehouse manager',
  supervisor: 'Supervisor',
  qc: 'QC',
  floor: 'Floor associate',
  finance: 'Finance',
};
export const ROLE_HINTS: Record<string, string> = {
  owner: 'Everything, including granting Owner',
  admin: 'Setup and user admin everywhere',
  ops_head: 'Runs operations across warehouses',
  warehouse_manager: 'Runs one warehouse; adds floor, QC and supervisor users',
  supervisor: 'Assigns floor work, approves overrides',
  qc: 'Quality checks on inbound and returns',
  floor: 'Handheld work at exactly one warehouse',
  finance: 'Stock value and reports, read only',
};
/** Value used in the warehouse picker for "all warehouses" (stored as no location). */
export const ALL_LOCATIONS = '__all__';

/** Devices screen: how each device status reads, and its badge colour. */
export const DEVICE_STATUS: Record<
  string,
  { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'grey' }
> = {
  online: { label: 'Online', tone: 'green' },
  offline: { label: 'Offline', tone: 'grey' },
  pending_registration: { label: 'Waiting to register', tone: 'blue' },
  token_expiring: { label: 'Token expiring', tone: 'amber' },
  token_expired: { label: 'Token expired', tone: 'red' },
  revoked: { label: 'Revoked', tone: 'red' },
};
export const REVOKE_REASONS = [
  { code: 'lost', label: 'Device lost' },
  { code: 'stolen', label: 'Device stolen' },
  { code: 'retired', label: 'Device retired' },
  { code: 'compromised', label: 'Suspected misuse' },
];
export const STATION_KINDS = ['packing', 'receiving'];
export const HARDWARE_CONNECTIONS = [
  'print_agent',
  'browser',
  'web_serial',
  'web_bluetooth',
  'manual',
];
export const SCALE_PROTOCOLS = ['generic_ascii', 'essae', 'phoenix', 'mettler_basic'];
