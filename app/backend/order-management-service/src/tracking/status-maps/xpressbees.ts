import { CodeRule, TextRule, makeCodeMap } from './code-map';
import type { MappedScan } from './delhivery';

/**
 * Xpressbees status map (Build Spec 1 §13; design note 09). The Xpressbees adapter emits scan
 * codes as `XB:<status_code>` (e.g. `XB:IT`, `XB:OFD`, `XB:RT-DL`), and for an exception (NDR)
 * scan with a reason code `XB:EX:<ndr reason code>` (e.g. `XB:EX:CNA`).
 *
 * Status codes are taken from the Xpressbees shipping API tracking / webhook documentation as
 * known to us (status_code values DRC, PP, OFP, PU, IT, RAD, OFD, DL, EX, RT, RT-IT, RT-OFD,
 * RT-DL, LT, DG, CN). The NDR reason codes are the short codes Xpressbees sends with an `EX`
 * scan; both lists must be confirmed on the brand's staging account (open item in TRACKER.md).
 * Unknown codes fall back to the status part (`EX:<new>` → `EX`), then to text rules.
 */
export const XPRESSBEES_PREFIX = 'XB';

export interface XpressbeesCode extends CodeRule {
  text: string;
}

export const XPRESSBEES_CODES: Record<string, XpressbeesCode> = {
  // Booking, manifest and pickup
  DRC: { status: 'manifested', cp: 25, text: 'Data received (shipment booked)' },
  PP: { status: 'manifested', cp: 2, text: 'Pending pickup' },
  OFP: { status: 'manifested', cp: 2, text: 'Out for pickup' },
  PNP: { status: null, cp: 3, text: 'Pickup not done' },
  PU: { status: 'picked_up', cp: 4, text: 'Picked up' },
  PKD: { status: 'picked_up', cp: 4, text: 'Shipment picked up' },
  // Line haul
  IT: { status: 'in_transit', cp: 5, text: 'In transit' },
  RAD: { status: 'in_transit', cp: 5, text: 'Reached at destination hub' },
  STD: { status: 'in_transit', cp: 18, text: 'Shipment delayed' },
  MSR: { status: 'in_transit', cp: 18, text: 'Misrouted' },
  // Last mile
  OFD: { status: 'out_for_delivery', cp: 6, text: 'Out for delivery' },
  DL: { status: 'delivered', cp: 8, text: 'Delivered' },
  DLVD: { status: 'delivered', cp: 8, text: 'Delivered' },
  // Exceptions (NDR): EX alone reads the bucket from the message text
  EX: { status: 'ndr', cp: 9, text: 'Undelivered (exception)' },
  UD: { status: 'ndr', cp: 9, text: 'Undelivered' },
  'EX:CNA': { status: 'ndr', cp: 9, text: 'Consignee not available', ndr: 'customer_unavailable' },
  'EX:DL': { status: 'ndr', cp: 9, text: 'Door locked', ndr: 'customer_unavailable' },
  'EX:CNR': {
    status: 'ndr',
    cp: 9,
    text: 'Consignee not reachable on phone',
    ndr: 'customer_not_contactable',
  },
  'EX:REF': { status: 'ndr', cp: 9, text: 'Consignee refused delivery', ndr: 'refused' },
  'EX:FDR': {
    status: 'ndr',
    cp: 9,
    text: 'Future delivery requested',
    ndr: 'future_delivery',
  },
  'EX:IA': {
    status: 'ndr',
    cp: 9,
    text: 'Incomplete or incorrect address',
    ndr: 'address_issue',
  },
  'EX:CS': { status: 'ndr', cp: 9, text: 'Consignee shifted', ndr: 'address_issue' },
  'EX:CNR-COD': { status: 'ndr', cp: 9, text: 'COD amount not ready', ndr: 'cod_not_ready' },
  'EX:OTP': { status: 'ndr', cp: 9, text: 'OTP not provided', ndr: 'otp_not_provided' },
  'EX:ODR': {
    status: 'ndr',
    cp: 9,
    text: 'Open delivery requested',
    ndr: 'open_delivery_requested',
  },
  'EX:ER': { status: 'ndr', cp: 9, text: 'Entry restricted', ndr: 'entry_restricted' },
  'EX:ODA': {
    status: 'ndr',
    cp: 9,
    text: 'Out of delivery area',
    ndr: 'out_of_delivery_area',
  },
  'EX:SC': { status: 'ndr', cp: 9, text: 'Consignee will self collect', ndr: 'self_collect' },
  'EX:OC': {
    status: 'ndr',
    cp: 9,
    text: 'Order cancelled by consignee',
    ndr: 'cancelled_by_customer',
  },
  'EX:OFC': { status: 'ndr', cp: 9, text: 'Office or shop closed', ndr: 'office_closed' },
  'EX:NC': {
    status: 'ndr',
    cp: 9,
    text: 'Natural calamity or local disruption',
    ndr: 'weather_or_disruption',
  },
  'EX:NA': {
    status: 'ndr',
    cp: 9,
    text: 'Not attempted (time constraint)',
    ndr: 'courier_issue',
  },
  'EX:FA': {
    status: 'ndr',
    cp: 9,
    text: 'Fake attempt reported by consignee',
    ndr: 'fake_attempt_suspected',
  },
  // Return to origin
  RT: { status: 'rto_initiated', cp: 11, text: 'RTO initiated' },
  'RT-IT': { status: 'rto_in_transit', cp: 21, text: 'RTO in transit' },
  'RT-OFD': { status: 'rto_in_transit', cp: 13, text: 'RTO out for delivery to seller' },
  'RT-DL': { status: 'rto_delivered', cp: 14, text: 'RTO delivered to seller' },
  // Terminal exceptions
  LT: { status: 'lost', cp: 16, text: 'Shipment lost' },
  DG: { status: 'damaged', cp: 17, text: 'Shipment damaged' },
  CN: { status: 'cancelled', cp: 10, text: 'Shipment cancelled' },
};

/** Xpressbees text that the shared rules would misread. */
export const XPRESSBEES_TEXT_RULES: TextRule[] = [
  { match: /pending pickup|out for pickup/i, status: 'manifested' },
  { match: /\bexception\b/i, status: 'ndr' },
];

const codeMap = makeCodeMap(XPRESSBEES_CODES, XPRESSBEES_TEXT_RULES);
const known = new Set(Object.keys(XPRESSBEES_CODES).map((k) => k.toUpperCase()));

/** Maps `XB:<status>` or `XB:<status>:<reason>`; an unknown reason falls back to its status. */
export function mapXpressbees(code: string, text: string | null): MappedScan {
  const body = (code.includes(':') ? code.slice(code.indexOf(':') + 1) : code).trim();
  const head = body.split(':')[0];
  if (!known.has(body.toUpperCase()) && head !== body && known.has(head.toUpperCase()))
    return codeMap(`${XPRESSBEES_PREFIX}:${head}`, text);
  return codeMap(code, text);
}
