/** GST state and union-territory codes (the first two digits of a GSTIN). */
export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

/** Place of supply for exports and other supplies outside India (GSTR-1 uses 96). */
export const OUTSIDE_INDIA = '96';

export function isStateCode(code: string): boolean {
  return code in GST_STATES;
}

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][0-9A-Z][0-9A-Z]$/;

/** Check character of the first 14 characters (the GSTN mod-36 scheme). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export interface GstinCheck {
  gstin: string;
  valid: boolean;
  stateCode: string | null;
  stateName: string | null;
  pan: string | null;
  problems: string[];
}

/** Format, state code and check digit; optionally that the embedded PAN is `expectedPan`. */
export function checkGstin(input: string, expectedPan?: string | null): GstinCheck {
  const gstin = (input ?? '').trim().toUpperCase();
  const problems: string[] = [];
  if (!FORMAT.test(gstin)) {
    problems.push('GSTIN must be 15 characters: 2-digit state code, PAN, entity number, Z, check');
    return { gstin, valid: false, stateCode: null, stateName: null, pan: null, problems };
  }
  const stateCode = gstin.slice(0, 2);
  const pan = gstin.slice(2, 12);
  if (!isStateCode(stateCode)) problems.push(`${stateCode} is not a GST state code`);
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14])
    problems.push('Check character does not match; the GSTIN has a typo');
  if (expectedPan && expectedPan.toUpperCase() !== pan)
    problems.push(`GSTIN belongs to PAN ${pan}, not ${expectedPan.toUpperCase()}`);
  return {
    gstin,
    valid: problems.length === 0,
    stateCode,
    stateName: GST_STATES[stateCode] ?? null,
    pan,
    problems,
  };
}
