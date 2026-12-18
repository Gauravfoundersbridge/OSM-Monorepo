/** Phase 2 types: courier accounts, rate cards, serviceability (design note 04 §4, spec §8.4–8.6). */

export type CourierMode = 'surface' | 'air' | 'express';
export type CourierService = 'cod' | 'prepaid' | 'reverse' | 'heavy';
export type CredentialsStatus = 'missing' | 'untested' | 'ok' | 'failed';
export type AccountStatus = 'active' | 'paused' | 'disabled';

export const MODE_LABELS: Record<string, string> = {
  surface: 'Surface',
  air: 'Air',
  express: 'Express',
};
export const SERVICE_LABELS: Record<string, string> = {
  cod: 'COD',
  prepaid: 'Prepaid',
  reverse: 'Reverse',
  heavy: 'Heavy',
};
export const CREDENTIALS_LABELS: Record<CredentialsStatus, string> = {
  missing: 'Credentials missing',
  untested: 'Not tested',
  ok: 'Credentials OK',
  failed: 'Test failed',
};

export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
}

export interface CourierProvider {
  code: string;
  name: string;
  kind: 'direct' | 'aggregator';
  modes: string[];
  services: string[];
  defaultDivisor: number;
  credentialFields: CredentialField[];
  /** Plain-language help: what the credentials are and where the brand gets them. */
  credentialHelp?: string;
}

export interface RegisteredLocation {
  locationId: string;
  courierCode?: string | null;
  status: string;
  registeredAt?: string | null;
}

export interface CourierAccount {
  id: string;
  provider: string;
  kind: 'direct' | 'aggregator';
  parentAccountId?: string | null;
  label: string;
  entityId?: string | null;
  modes: string[];
  services: string[];
  labelFormat: 'a4' | 'thermal_4x6' | string;
  trackingMethod: 'webhook' | 'polling' | string;
  volumetricDivisor: number;
  registeredLocations: RegisteredLocation[];
  credentialsStatus: CredentialsStatus;
  lastTestedAt?: string | null;
  lastTestError?: string | null;
  /** Connection health from live courier calls (P8): unknown until the first call. */
  health?: CourierHealth;
  lastSuccessAt?: string | null;
  lastError?: string | null;
  lastErrorAt?: string | null;
  status: AccountStatus;
  lastLabelAt?: string | null;
  failuresToday?: number;
  maxCodPaise?: number | null;
  maxWeightG?: number | null;
  /** Addendum A6: value and dimension limits used by allocation `withinLimits`. */
  maxDeclaredValuePaise?: number | null;
  maxLengthMm?: number | null;
  maxWidthMm?: number | null;
  maxHeightMm?: number | null;
  version: number;
  activeRateCard?: { id: string; name: string; version: number } | null;
  serviceablePincodes?: number;
}

export interface NewCourierAccount {
  provider: string;
  kind: 'direct' | 'aggregator';
  label: string;
  entityId?: string;
  modes: string[];
  services: string[];
  labelFormat: string;
  trackingMethod: string;
  volumetricDivisor: number;
  maxCodPaise?: number | null;
  maxWeightG?: number | null;
  maxDeclaredValuePaise?: number | null;
  maxLengthMm?: number | null;
  maxWidthMm?: number | null;
  maxHeightMm?: number | null;
}

export type ZoneRuleKind =
  'same_city' | 'same_state' | 'metro_metro' | 'special_region' | 'roi' | 'pincode_list';

export const ZONE_RULE_LABELS: Record<ZoneRuleKind, string> = {
  same_city: 'Same city',
  same_state: 'Same state',
  metro_metro: 'Metro to metro',
  special_region: 'North-East, J&K and islands',
  roi: 'Rest of India',
  pincode_list: 'Pincode list',
};

export interface ZoneRule {
  zone: string;
  kind: ZoneRuleKind;
  priority?: number;
  params?: Record<string, unknown>;
}

export interface RateSlab {
  mode: string;
  zone: string;
  slabFromG: number;
  slabToG: number;
  chargePaise: number;
  additionalPerG?: number | null;
  additionalChargePaise?: number | null;
  tatDays?: number | null;
}

export type RateCardStatus = 'draft' | 'active' | 'archived';

/** Fee terms (spec §9 rate_cards). Percentages are plain numbers: 12.5 means 12.5 %. */
export interface RateCardTerms {
  zoneScheme: 'standard' | 'custom';
  volumetricDivisor: number;
  minChargeableG: number;
  fuelSurchargePct: number;
  codFeeFixedPaise: number;
  codFeePct: number;
  codFeeRule: 'higher' | 'fixed' | 'pct';
  rtoRule: 'same' | 'half' | 'fixed';
  rtoFixedPaise: number;
  reversePickupPaise: number;
  gstPct: number;
}

export interface RateCard extends RateCardTerms {
  id: string;
  courierAccountId: string;
  name: string;
  version: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: RateCardStatus;
  slabs?: RateSlab[];
  zoneRules?: ZoneRule[];
  /** Some payloads name the zone rules `rules` (PUT /zones body); both are read. */
  rules?: ZoneRule[];
}

export interface ImportError {
  row?: number;
  field?: string;
  message: string;
}

export interface ImportResult {
  imported: number;
  updated?: number;
  errors: (ImportError | string)[];
}

export interface RateRequest {
  fromPincode?: string;
  shipFromLocationId?: string;
  toPincode: string;
  weightG: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  paymentMode: 'cod' | 'prepaid';
  codAmountPaise?: number;
  mode?: string;
  reverse?: boolean;
}

export interface RateQuote {
  courierAccountId: string;
  label: string;
  provider: string;
  mode: string;
  zone: string | null;
  serviceable: boolean;
  reason?: string;
  preferred: boolean;
  chargeableWeightG: number | null;
  volumetricWeightG: number | null;
  freightPaise: number | null;
  fuelPaise: number | null;
  codFeePaise: number | null;
  gstPaise: number | null;
  totalPaise: number | null;
  rtoPaise: number | null;
  reversePaise: number | null;
  tatDays: number | null;
  rateCardId?: string | null;
  rateCardVersion?: number | null;
}

export interface RatesResponse {
  zoneByAccount?: Record<string, string>;
  quotes: RateQuote[];
  sample?: boolean;
}

export interface ServiceabilityCourier {
  courierAccountId: string;
  label: string;
  provider: string;
  mode: string;
  serviceable: boolean;
  cod: boolean;
  prepaid: boolean;
  reverse: boolean;
  tatDays: number | null;
  reason?: string;
  preferred: boolean;
}

export interface ServiceabilityLookup {
  pincode: string;
  location: { city: string; state: string; zone?: string } | null;
  couriers: ServiceabilityCourier[];
  sample?: boolean;
}

export interface ServiceabilityOverride {
  id: string;
  pincode: string;
  courierAccountId: string;
  action: 'block' | 'prefer';
  reason: string;
  createdBy?: string | null;
  createdAt?: string;
  expiresAt?: string | null;
}

export interface Coverage {
  pincodesKnown: number;
  servedByZero: number;
  servedByOne: number;
  servedByMany: number;
  byAccount: { courierAccountId: string; label: string; pincodes: number; cod: number }[];
  sample?: boolean;
}

export type CourierHealth = 'unknown' | 'ok' | 'degraded' | 'down';

export const HEALTH_LABELS: Record<CourierHealth, string> = {
  unknown: 'Not connected yet',
  ok: 'Connected',
  degraded: 'Errors',
  down: 'Down',
};
