import type { MappedScan } from './delhivery';
import { CodeRule, TextRule, makeCodeMap } from './code-map';

/**
 * Bluedart status map (Build Spec 1 §13; design note 09). The Bluedart adapter emits
 * `BD:<ScanType>-<ScanCode>`, e.g. `BD:UD-002` (out for delivery), `BD:DL-000` (delivered),
 * `BD:RT-000` (returned to shipper). ScanType PU = pickup, UD = forward in progress / undelivered,
 * DL = delivered, RT = return to origin. The scan type is part of the key because Bluedart reuses
 * scan codes across types (000 is "delivered" both forward and on the return leg).
 *
 * The codes follow Bluedart's tracking scan-code master as used by aggregator integrations; confirm
 * the list against the master shared with the brand's staging account (open item, P8). Unknown
 * codes fall back to Bluedart text rules, the shared text rules, then the scan type.
 */
export const BLUEDART_PREFIX = 'BD';

export const BLUEDART_CODES: Record<string, CodeRule & { text: string }> = {
  // Booking and pickup
  'UD-030': { status: 'label_generated', text: 'Online shipment booked' },
  'PU-015': { status: 'label_generated', cp: 2, text: 'Pickup employee is out to pick up' },
  'PU-016': { status: null, cp: 3, text: 'Pickup not done, rescheduled' },
  'PU-000': { status: 'picked_up', text: 'Shipment picked up' },
  'UD-008': { status: 'picked_up', text: 'Shipment inscanned at origin' },
  // Line haul
  'UD-001': { status: 'in_transit', text: 'Shipment outscanned to network' },
  'UD-003': { status: 'in_transit', text: 'Shipment arrived at hub' },
  'UD-005': { status: 'in_transit', text: 'Shipment further connected' },
  'UD-014': { status: 'in_transit', text: 'Shipment arrived at destination location' },
  'UD-020': { status: 'in_transit', cp: 20, text: 'Shipment held at hub' },
  'UD-188': { status: 'in_transit', cp: 18, text: 'Shipment delayed, beyond our control' },
  'UD-207': { status: 'in_transit', cp: 18, text: 'Shipment misrouted, being re-routed' },
  // Last mile
  'UD-002': { status: 'out_for_delivery', text: 'Shipment out for delivery' },
  'DL-000': { status: 'delivered', text: 'Shipment delivered' },
  // Failed delivery attempts (NDR)
  'UD-011': { status: 'ndr', ndr: 'customer_unavailable', text: 'Consignee not available' },
  'UD-012': { status: 'ndr', ndr: 'office_closed', text: 'Consignee premises closed' },
  'UD-013': { status: 'ndr', ndr: 'refused', text: 'Consignee refused to accept' },
  'UD-016': { status: 'ndr', ndr: 'address_issue', text: 'Address incomplete or incorrect' },
  'UD-017': { status: 'ndr', ndr: 'address_issue', text: 'Consignee shifted' },
  'UD-019': { status: 'ndr', ndr: 'future_delivery', text: 'Consignee asked for later delivery' },
  'UD-021': { status: 'ndr', ndr: 'cod_not_ready', text: 'COD amount not ready' },
  'UD-023': {
    status: 'ndr',
    ndr: 'customer_not_contactable',
    text: 'Consignee not contactable on phone',
  },
  'UD-025': { status: 'ndr', ndr: 'entry_restricted', text: 'Entry restricted at premises' },
  'UD-027': { status: 'ndr', ndr: 'out_of_delivery_area', text: 'Out of delivery area' },
  'UD-029': { status: 'ndr', ndr: 'self_collect', text: 'Consignee will collect from office' },
  'UD-031': {
    status: 'ndr',
    ndr: 'cancelled_by_customer',
    text: 'Consignee cancelled the order',
  },
  'UD-033': {
    status: 'ndr',
    ndr: 'weather_or_disruption',
    text: 'Not delivered due to strike or natural calamity',
  },
  'UD-035': { status: 'ndr', ndr: 'otp_not_provided', text: 'Consignee did not share OTP' },
  'UD-037': {
    status: 'ndr',
    ndr: 'open_delivery_requested',
    text: 'Consignee wants to open the shipment',
  },
  // Return to origin
  'UD-074': { status: 'rto_initiated', text: 'Return to shipper initiated' },
  'RT-001': { status: 'rto_in_transit', text: 'RTO shipment outscanned to network' },
  'RT-003': { status: 'rto_in_transit', text: 'RTO shipment arrived at hub' },
  'RT-002': { status: 'rto_in_transit', text: 'RTO shipment out for delivery to shipper' },
  'RT-000': { status: 'rto_delivered', text: 'Shipment returned to shipper' },
  // Exceptions
  'UD-151': { status: 'lost', text: 'Shipment lost' },
  'UD-152': { status: 'damaged', text: 'Shipment damaged' },
  'UD-153': { status: 'cancelled', text: 'Waybill cancelled' },
};

/** Bluedart wording the shared rules miss (applied before them). */
export const BLUEDART_TEXT_RULES: TextRule[] = [
  { match: /returned to shipper|rts delivered/i, status: 'rto_delivered' },
  { match: /return to shipper|\brts\b/i, status: 'rto_initiated' },
  { match: /consignee (has )?shifted|consignee moved/i, status: 'ndr', ndr: 'address_issue' },
  { match: /premises closed|door locked/i, status: 'ndr', ndr: 'office_closed' },
  { match: /sorry card|attempted/i, status: 'ndr' },
  { match: /outscanned|inscanned|further connected/i, status: 'in_transit' },
  { match: /held|on hold/i, status: 'in_transit' },
  { match: /shipment booked/i, status: 'label_generated' },
];

const byTable = makeCodeMap(BLUEDART_CODES, BLUEDART_TEXT_RULES);

/** Status when neither the code nor the text is known: the scan type decides. */
const BY_SCAN_TYPE: Record<string, MappedScan> = {
  PU: { status: 'picked_up', clickpostCode: 4, ndrReason: null, attempt: false },
  DL: { status: 'delivered', clickpostCode: 8, ndrReason: null, attempt: true },
  RT: { status: 'rto_in_transit', clickpostCode: 21, ndrReason: null, attempt: false },
};

export function mapBluedart(code: string, text: string | null): MappedScan {
  const mapped = byTable(code, text);
  if (mapped.status !== null || mapped.clickpostCode !== null) return mapped;
  const body = code.includes(':') ? code.slice(code.indexOf(':') + 1) : code;
  return BY_SCAN_TYPE[body.split('-')[0]?.trim().toUpperCase()] ?? mapped;
}
