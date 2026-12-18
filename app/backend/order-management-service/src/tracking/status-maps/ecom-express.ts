import { CodeRule, TextRule, makeCodeMap } from './code-map';
import type { MappedScan } from './delhivery';

/**
 * Ecom Express status map (Build Spec 1 §13; design note 09). The Ecom Express adapter emits scan
 * codes as `ECOM:<reason_code_number>` (e.g. `ECOM:006`, `ECOM:999`, `ECOM:221`). Movement scans
 * on the return leg of an RTO shipment (`rts_shipment = 1`, after the RTO lock) are emitted as
 * `ECOM:RT-<code>` so `ECOM:RT-999` means "returned to seller", not "delivered".
 *
 * Codes are taken from Ecom Express's tracking (`track_me/api/mawbd`) and webhook guides as known
 * to us: 0011 / 1260 booking, 001–006 forward movement, 999 delivered, 2xx–3xx undelivered (NDR)
 * reasons, 127 / 128 / 777 RTO, 131 / 132 damaged, 333 lost, 1310 cancelled. The exact numbers
 * must be confirmed on the brand's staging account against Ecom's current reason-code sheet
 * (open item in TRACKER.md). Unknown codes fall back to text rules.
 */
export const ECOM_PREFIX = 'ECOM';

export interface EcomCode extends CodeRule {
  text: string;
}

const ndr = (text: string, reason: CodeRule['ndr']): EcomCode => ({
  status: 'ndr',
  cp: 9,
  text,
  ndr: reason,
});

export const ECOM_CODES: Record<string, EcomCode> = {
  // Booking, manifest and pickup
  '1260': { status: 'manifested', cp: 25, text: 'Soft data uploaded (manifested)' },
  '0011': { status: 'manifested', cp: 2, text: 'Pickup assigned' },
  '1220': { status: null, cp: 3, text: 'Pickup not done' },
  '001': { status: 'picked_up', cp: 4, text: 'Field pickup done' },
  // Line haul
  '002': { status: 'in_transit', cp: 5, text: 'Shipment in-scanned at origin' },
  '003': { status: 'in_transit', cp: 5, text: 'Bag scanned, shipment out from hub' },
  '004': { status: 'in_transit', cp: 5, text: 'Shipment reached destination hub' },
  '005': { status: 'in_transit', cp: 5, text: 'Shipment in-scanned at delivery centre' },
  '1230': { status: 'in_transit', cp: 18, text: 'Shipment misrouted' },
  // Last mile
  '006': { status: 'out_for_delivery', cp: 6, text: 'Out for delivery' },
  '999': { status: 'delivered', cp: 8, text: 'Delivered' },
  // Undelivered (NDR) reasons
  '200': ndr('Consignee refused to accept', 'refused'),
  '201': ndr('Consignee not available', 'customer_unavailable'),
  '202': ndr('Consignee not contactable on phone', 'customer_not_contactable'),
  '203': ndr('Incomplete or incorrect address', 'address_issue'),
  '204': ndr('Consignee shifted', 'address_issue'),
  '205': ndr('Cash not ready', 'cod_not_ready'),
  '206': ndr('Consignee asked for future delivery', 'future_delivery'),
  '207': ndr('Consignee wants open delivery', 'open_delivery_requested'),
  '208': ndr('OTP not provided', 'otp_not_provided'),
  '209': ndr('Entry restricted', 'entry_restricted'),
  '210': ndr('Office or shop closed', 'office_closed'),
  '211': ndr('Out of delivery area', 'out_of_delivery_area'),
  '212': ndr('Consignee will self collect', 'self_collect'),
  '213': ndr('Order cancelled by consignee', 'cancelled_by_customer'),
  '214': ndr('Weather or local disruption', 'weather_or_disruption'),
  '215': ndr('Not attempted (time constraint)', 'courier_issue'),
  '221': ndr('Door locked', 'customer_unavailable'),
  '222': ndr('Consignee refused, COD amount dispute', 'refused'),
  '224': ndr('Shipment damaged at delivery, refused', 'shipment_damaged'),
  '229': ndr('Delivery rescheduled by consignee', 'future_delivery'),
  '331': ndr('Consignee disputes the delivery attempt', 'fake_attempt_suspected'),
  // Return to origin
  '127': { status: 'rto_initiated', cp: 11, text: 'RTO lock applied' },
  '128': { status: 'rto_initiated', cp: 12, text: 'RTO requested by seller' },
  'RT-002': { status: 'rto_in_transit', cp: 21, text: 'RTO in-scanned' },
  'RT-003': { status: 'rto_in_transit', cp: 21, text: 'RTO bag out from hub' },
  'RT-004': { status: 'rto_in_transit', cp: 21, text: 'RTO reached origin hub' },
  'RT-005': { status: 'rto_in_transit', cp: 21, text: 'RTO at origin delivery centre' },
  'RT-006': { status: 'rto_in_transit', cp: 13, text: 'RTO out for delivery to seller' },
  'RT-999': { status: 'rto_delivered', cp: 14, text: 'RTO delivered to seller' },
  '777': { status: 'rto_delivered', cp: 14, text: 'Returned to shipper' },
  // Terminal exceptions
  '333': { status: 'lost', cp: 16, text: 'Shipment lost' },
  '131': { status: 'damaged', cp: 17, text: 'Shipment damaged (DMG lock)' },
  '132': { status: 'damaged', cp: 17, text: 'Shipment damaged, disposed' },
  '1310': { status: 'cancelled', cp: 10, text: 'Shipment cancelled by seller' },
};

/** Ecom Express wording that the shared rules would misread. */
export const ECOM_TEXT_RULES: TextRule[] = [
  { match: /\brts\b|return to shipper|returned to client/i, status: 'rto_delivered' },
  { match: /soft data upload/i, status: 'manifested' },
  { match: /\bundelivered\b|\bnot delivered\b/i, status: 'ndr' },
];

const codeMap = makeCodeMap(ECOM_CODES, ECOM_TEXT_RULES);

/** Maps `ECOM:<reason code>`; Ecom sometimes drops leading zeros (`6` for `006`). */
export function mapEcomExpress(code: string, text: string | null): MappedScan {
  const body = (code.includes(':') ? code.slice(code.indexOf(':') + 1) : code).trim();
  if (/^\d{1,2}$/.test(body)) return codeMap(`${ECOM_PREFIX}:${body.padStart(3, '0')}`, text);
  return codeMap(code, text);
}
