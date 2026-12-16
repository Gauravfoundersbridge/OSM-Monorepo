/**
 * Pincode facts used by the zone engine (Build Spec 1 §8.5).
 *
 * The pincode master holds only a few hundred rows, so any pincode it does not know is
 * described from India Post prefixes: the longest matching prefix (5 → 2 digits) gives the
 * state, the first 3 digits are the sorting district (stand-in for "same city" when the
 * city is unknown), and a metro prefix table gives the metro cities. Known values from the
 * pincode master always win over these fallbacks.
 */

export interface PincodeInfo {
  pincode: string;
  city?: string;
  state?: string;
  isMetro?: boolean;
}

/** Courier region, same values as `pincodes.zone` in the master. */
export type PincodeRegion = 'north' | 'south' | 'east' | 'west' | 'north_east' | 'unknown';

export type DescribedPincode = Required<PincodeInfo> & {
  /** north | south | east | west | north_east | unknown (same scheme as the pincode master). */
  region: string;
  /** North-East states, Sikkim, J&K, Ladakh, Andaman & Nicobar, Lakshadweep (zone E). */
  specialRegion: boolean;
};

export const UNKNOWN_STATE = 'Unknown';

/** State/UT → courier region (mirrors the master-data seed; MP and Chhattisgarh sit in west). */
export const STATE_REGION: Readonly<Record<string, PincodeRegion>> = {
  'Jammu and Kashmir': 'north',
  'Himachal Pradesh': 'north',
  Punjab: 'north',
  Chandigarh: 'north',
  Uttarakhand: 'north',
  Haryana: 'north',
  Delhi: 'north',
  Rajasthan: 'north',
  'Uttar Pradesh': 'north',
  Ladakh: 'north',
  Bihar: 'east',
  Jharkhand: 'east',
  Odisha: 'east',
  'West Bengal': 'east',
  'Andaman and Nicobar Islands': 'east',
  Sikkim: 'north_east',
  'Arunachal Pradesh': 'north_east',
  Nagaland: 'north_east',
  Manipur: 'north_east',
  Mizoram: 'north_east',
  Tripura: 'north_east',
  Meghalaya: 'north_east',
  Assam: 'north_east',
  Chhattisgarh: 'west',
  'Madhya Pradesh': 'west',
  Gujarat: 'west',
  'Dadra and Nagar Haveli and Daman and Diu': 'west',
  Maharashtra: 'west',
  Goa: 'west',
  Karnataka: 'south',
  Kerala: 'south',
  'Tamil Nadu': 'south',
  Puducherry: 'south',
  Telangana: 'south',
  'Andhra Pradesh': 'south',
  Lakshadweep: 'south',
};

/** Zone E states/UTs (§8.5 "north-east and J&K"; Andaman and Lakshadweep by courier practice). */
export const SPECIAL_REGION_STATES: readonly string[] = [
  'Assam',
  'Arunachal Pradesh',
  'Meghalaya',
  'Manipur',
  'Mizoram',
  'Nagaland',
  'Tripura',
  'Sikkim',
  'Jammu and Kashmir',
  'Ladakh',
  'Andaman and Nicobar Islands',
  'Lakshadweep',
];

function range(from: number, to: number, state: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let p = from; p <= to; p++) out[String(p)] = state;
  return out;
}

/**
 * India Post prefix → state. Longest prefix wins. Circles by first two digits, with
 * 3–5 digit overrides where a circle spans several states/UTs. Prefixes 90–99 (Army
 * Postal Service) and unused ones resolve to "Unknown".
 */
export const PINCODE_PREFIX_STATE: Readonly<Record<string, string>> = {
  // 2-digit circles
  '11': 'Delhi',
  ...range(12, 13, 'Haryana'),
  ...range(14, 16, 'Punjab'),
  '17': 'Himachal Pradesh',
  ...range(18, 19, 'Jammu and Kashmir'),
  ...range(20, 28, 'Uttar Pradesh'),
  ...range(30, 34, 'Rajasthan'),
  ...range(36, 39, 'Gujarat'),
  ...range(40, 44, 'Maharashtra'),
  ...range(45, 48, 'Madhya Pradesh'),
  '49': 'Chhattisgarh',
  '50': 'Telangana',
  ...range(51, 53, 'Andhra Pradesh'),
  ...range(56, 59, 'Karnataka'),
  ...range(60, 64, 'Tamil Nadu'),
  ...range(67, 69, 'Kerala'),
  ...range(70, 74, 'West Bengal'),
  ...range(75, 77, 'Odisha'),
  '78': 'Assam',
  ...range(80, 85, 'Bihar'),
  // 79: North-East circle
  ...range(790, 792, 'Arunachal Pradesh'),
  ...range(793, 794, 'Meghalaya'),
  '795': 'Manipur',
  '796': 'Mizoram',
  ...range(797, 798, 'Nagaland'),
  '799': 'Tripura',
  // States/UTs carved out of larger circles
  '194': 'Ladakh',
  '160': 'Chandigarh', // 160001–160047; Mohali (16005x+) is Punjab, see below
  ...range(16005, 16010, 'Punjab'),
  '246': 'Uttarakhand',
  '248': 'Uttarakhand',
  '249': 'Uttarakhand',
  '263': 'Uttarakhand',
  '2447': 'Uttarakhand', // Kashipur, Ramnagar, Jaspur
  '2476': 'Uttarakhand', // Roorkee, Laksar
  ...range(2623, 2626, 'Uttarakhand'), // Khatima, Sitarganj, Pithoragarh, Champawat
  '403': 'Goa',
  ...range(39621, 39624, 'Dadra and Nagar Haveli and Daman and Diu'), // Daman, Silvassa
  '36252': 'Dadra and Nagar Haveli and Daman and Diu', // Diu
  '60500': 'Puducherry',
  '60501': 'Puducherry',
  '6096': 'Puducherry', // Karaikal
  '68255': 'Lakshadweep', // 682551–682559
  '737': 'Sikkim',
  '744': 'Andaman and Nicobar Islands',
  // Jharkhand within the Bihar circle
  ...range(814, 816, 'Jharkhand'),
  '822': 'Jharkhand',
  ...range(825, 835, 'Jharkhand'),
};

/**
 * Metro prefixes → city. Courier "metro" set as in the pincode master: Delhi NCR (Delhi,
 * Gurugram 122, Faridabad 121, Noida/Ghaziabad 201), Mumbai (with Thane 4006, Navi Mumbai
 * 4007), Kolkata, Chennai, Bengaluru, Hyderabad, Pune, Ahmedabad. NCR satellites are
 * treated as metro, matching common courier rate cards.
 */
export const METRO_PREFIX_CITY: Readonly<Record<string, string>> = {
  '110': 'Delhi',
  '122': 'Gurugram',
  '121': 'Faridabad',
  '201': 'Ghaziabad',
  '2013': 'Noida',
  '400': 'Mumbai',
  '4006': 'Thane',
  '4007': 'Navi Mumbai',
  '700': 'Kolkata',
  '600': 'Chennai',
  '560': 'Bengaluru',
  '500': 'Hyderabad',
  '411': 'Pune',
  '380': 'Ahmedabad',
};

/** Alternate spellings normalised for same-city comparison. */
const CITY_ALIASES: Readonly<Record<string, string>> = {
  'new delhi': 'delhi',
  bangalore: 'bengaluru',
  gurgaon: 'gurugram',
  bombay: 'mumbai',
  madras: 'chennai',
  calcutta: 'kolkata',
  poona: 'pune',
};

const PINCODE_RE = /^[1-9][0-9]{5}$/;

function longestPrefix<T>(table: Readonly<Record<string, T>>, pincode: string): T | undefined {
  for (let len = Math.min(5, pincode.length); len >= 2; len--) {
    const hit = table[pincode.slice(0, len)];
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function normaliseName(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normaliseCity(city: string): string {
  const n = normaliseName(city);
  return CITY_ALIASES[n] ?? n;
}

/** Case/punctuation-insensitive state key ("Jammu & Kashmir" = "Jammu and Kashmir"). */
export function normaliseState(state: string): string {
  return normaliseName(state);
}

const SPECIAL_KEYS = new Set(SPECIAL_REGION_STATES.map(normaliseState));
const REGION_BY_KEY = new Map(
  Object.entries(STATE_REGION).map(([state, region]) => [normaliseState(state), region]),
);

export function isSpecialRegionState(state: string): boolean {
  return SPECIAL_KEYS.has(normaliseState(state));
}

/**
 * Describe a pincode: known values (pincode master) first, prefix fallbacks second.
 * `city` is '' when neither source knows it; `state` is 'Unknown' for invalid or
 * unallocated pincodes.
 */
export function describePincode(pincode: string, known?: PincodeInfo): DescribedPincode {
  const pin = String(pincode ?? '').trim();
  const valid = PINCODE_RE.test(pin);
  const metroCity = valid ? longestPrefix(METRO_PREFIX_CITY, pin) : undefined;
  const knownState = known?.state?.trim();
  const knownCity = known?.city?.trim();
  const state =
    knownState || (valid ? longestPrefix(PINCODE_PREFIX_STATE, pin) : undefined) || UNKNOWN_STATE;
  const city = knownCity || metroCity || '';
  const isMetro =
    typeof known?.isMetro === 'boolean'
      ? known.isMetro
      : knownCity
        ? Object.values(METRO_PREFIX_CITY).some(
            (m) => normaliseCity(m) === normaliseCity(knownCity),
          )
        : metroCity !== undefined;
  return {
    pincode: pin,
    city,
    state,
    isMetro,
    region: REGION_BY_KEY.get(normaliseState(state)) ?? 'unknown',
    specialRegion: isSpecialRegionState(state),
  };
}
