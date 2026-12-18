import type { MappedScan } from './delhivery';
import { CodeRule, TextRule, makeCodeMap } from './code-map';
import type { NdrReason } from './ndr-reasons';

/**
 * DTDC status map (Build Spec 1 §13; design note 09). The DTDC adapter emits `DTDC:<strCode>` from
 * the track-details API (`trackDetails[].strCode`, e.g. `DTDC:BKD`, `DTDC:OUTDLV`, `DTDC:NONDLV`).
 * DTDC reports a failed delivery as one code (`NONDLV`) with the reason in `sTrRemarks`, so NDR
 * buckets come from the remark text (DTDC wording first, then the shared reason rules).
 *
 * Codes follow DTDC's tracking API documentation and the codes seen on DTDC's public tracking page;
 * confirm the list on the brand's staging account (open item, P8).
 */
export const DTDC_PREFIX = 'DTDC';

export const DTDC_CODES: Record<string, CodeRule & { text: string }> = {
  // Booking and pickup
  BKD: { status: 'label_generated', text: 'Booked' },
  SFTBKD: { status: 'label_generated', text: 'Soft data uploaded' },
  PCSC: { status: 'label_generated', cp: 2, text: 'Pickup scheduled' },
  PCNP: { status: null, cp: 3, text: 'Pickup not done' },
  PCUP: { status: 'picked_up', text: 'Picked up' },
  PCKD: { status: 'picked_up', text: 'Shipment picked up' },
  // Line haul
  OBMN: { status: 'in_transit', text: 'Outbound manifest from origin' },
  OBMD: { status: 'in_transit', text: 'In transit to hub' },
  IBMN: { status: 'in_transit', text: 'Received at hub' },
  IBMD: { status: 'in_transit', text: 'Received at hub' },
  CDOUT: { status: 'in_transit', text: 'Dispatched from hub' },
  CDIN: { status: 'in_transit', text: 'Received at destination' },
  INSCAN: { status: 'in_transit', text: 'In scanned at delivery branch' },
  HELDUP: { status: 'in_transit', cp: 20, text: 'Held up' },
  MISROUTE: { status: 'in_transit', cp: 18, text: 'Misrouted' },
  // Last mile
  OUTDLV: { status: 'out_for_delivery', text: 'Out for delivery' },
  DLV: { status: 'delivered', text: 'Delivered' },
  // Failed delivery (reason in the remarks)
  NONDLV: { status: 'ndr', text: 'Not delivered' },
  // Return to origin
  RTO: { status: 'rto_initiated', text: 'Return to origin' },
  SETRTO: { status: 'rto_initiated', text: 'Set for RTO' },
  RTOOBMN: { status: 'rto_in_transit', text: 'RTO in transit' },
  RTOIBMN: { status: 'rto_in_transit', text: 'RTO received at hub' },
  RTOCDOUT: { status: 'rto_in_transit', text: 'RTO dispatched from hub' },
  RTOCDIN: { status: 'rto_in_transit', text: 'RTO received at origin branch' },
  RTOOUTDLV: { status: 'rto_in_transit', text: 'RTO out for delivery to shipper' },
  RTONONDLV: { status: 'rto_in_transit', cp: 27, text: 'RTO not delivered to shipper' },
  RTODLV: { status: 'rto_delivered', text: 'RTO delivered to shipper' },
  // Exceptions
  LOST: { status: 'lost', text: 'Shipment lost' },
  DAMAGED: { status: 'damaged', text: 'Shipment damaged' },
  CAN: { status: 'cancelled', text: 'Booking cancelled' },
  CNCL: { status: 'cancelled', text: 'Booking cancelled' },
};

/** DTDC wording the shared rules miss. */
export const DTDC_TEXT_RULES: TextRule[] = [
  { match: /^rto\b.*\b(delivered|dlv)\b/i, status: 'rto_delivered' },
  { match: /non[- ]?deliver|\bnondlv\b|attempted/i, status: 'ndr' },
  { match: /\bbooked\b|soft ?data/i, status: 'label_generated' },
  { match: /held ?up/i, status: 'in_transit' },
];

/** DTDC remark wording → NDR bucket (null = leave it to the shared reason rules). */
const DTDC_NDR_RULES: [RegExp, NdrReason][] = [
  [/\bcnee\b.*(not avail|n\/a)|consignee not avail|door lock|house lock/i, 'customer_unavailable'],
  [
    /shifted|moved|no such (person|consignee)|wrong address|address (not found|incomplete)/i,
    'address_issue',
  ],
  [/refus|rejected|not interested/i, 'refused'],
  [/premises closed|office closed|shop closed|holiday/i, 'office_closed'],
  [/cod (amount )?not ready|cash not ready|no cash/i, 'cod_not_ready'],
  [/phone (not|switched)|not reachable|no response|unreachable/i, 'customer_not_contactable'],
  [/future|another day|next day|resched/i, 'future_delivery'],
  [/\boda\b|out of (delivery|service) area/i, 'out_of_delivery_area'],
  [/self[- ]?collect|collect from branch/i, 'self_collect'],
];

export function dtdcNdrReason(text: string | null | undefined): NdrReason | null {
  const t = text ?? '';
  return DTDC_NDR_RULES.find(([re]) => re.test(t))?.[1] ?? null;
}

const byTable = makeCodeMap(DTDC_CODES, DTDC_TEXT_RULES);

export function mapDtdc(code: string, text: string | null): MappedScan {
  const mapped = byTable(code, text);
  if (mapped.status !== 'ndr') return mapped;
  return { ...mapped, ndrReason: dtdcNdrReason(text) ?? mapped.ndrReason };
}
