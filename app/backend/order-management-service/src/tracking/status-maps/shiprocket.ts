import { CodeRule, TextRule, makeCodeMap } from './code-map';

/**
 * Shiprocket status map (design note 09, P8). The Shiprocket adapter emits `SR:<id>`, where the
 * id is Shiprocket's numeric shipment status id (`shipment_status_id` / scan `sr-status`). For an
 * aggregator shipment the map follows Shiprocket's codes, not the partner courier's.
 *
 * Ids are Shiprocket's published shipment status list as commonly documented; confirm it on the
 * brand's Shiprocket account (open item in TRACKER.md). Unknown ids (and scans whose `sr-status`
 * is `NA`) fall back to the scan text.
 */
export const SHIPROCKET_PREFIX = 'SR';

export interface ShiprocketCodeRule extends CodeRule {
  /** Shiprocket's label for the id. */
  text: string;
}

export const SHIPROCKET_CODES: Record<string, ShiprocketCodeRule> = {
  // Order, AWB and pickup booking
  '1': { status: 'label_generated', cp: 28, text: 'AWB assigned' },
  '2': { status: 'label_generated', cp: 1, text: 'Label generated' },
  '3': { status: 'label_generated', cp: 2, text: 'Pickup scheduled / generated' },
  '4': { status: 'label_generated', cp: 2, text: 'Pickup queued' },
  '5': { status: 'label_generated', cp: 2, text: 'Manifest generated' },
  '27': { status: 'label_generated', cp: 2, text: 'Pickup booked' },
  '52': { status: 'label_generated', cp: 2, text: 'Shipment booked' },
  '15': { status: null, cp: 3, text: 'Pickup rescheduled' },
  '13': { status: null, cp: 3, text: 'Pickup error' },
  '20': { status: null, cp: 3, text: 'Pickup exception' },
  '19': { status: null, cp: 25, text: 'Out for pickup' },
  '11': { status: null, cp: null, text: 'Pending' },
  // Picked up and line haul
  '42': { status: 'picked_up', cp: 4, text: 'Picked up' },
  '6': { status: 'in_transit', cp: 5, text: 'Shipped' },
  '18': { status: 'in_transit', cp: 5, text: 'In transit' },
  '38': { status: 'in_transit', cp: 1004, text: 'Reached at destination hub' },
  '48': { status: 'in_transit', cp: 5, text: 'Reached warehouse' },
  '50': { status: 'in_transit', cp: 5, text: 'In flight' },
  '51': { status: 'in_transit', cp: 5, text: 'Handover to courier' },
  '22': { status: 'in_transit', cp: 18, text: 'Delayed' },
  '39': { status: 'in_transit', cp: 18, text: 'Misrouted' },
  // Last mile
  '17': { status: 'out_for_delivery', cp: 6, text: 'Out for delivery' },
  '21': { status: 'ndr', cp: 9, text: 'Undelivered' },
  '77': { status: 'ndr', cp: 9, text: 'Issue related to the recipient' },
  '7': { status: 'delivered', cp: 8, text: 'Delivered' },
  '23': { status: 'delivered', cp: 8, text: 'Partial delivered' },
  // Cancellation
  '8': { status: 'cancelled', cp: 10, text: 'Cancelled' },
  '45': { status: 'cancelled', cp: 10, text: 'Cancelled before dispatched' },
  '16': { status: null, cp: null, text: 'Cancellation requested' },
  // Return to origin
  '9': { status: 'rto_initiated', cp: 12, text: 'RTO initiated' },
  '14': { status: 'rto_initiated', cp: 11, text: 'RTO acknowledged' },
  '75': { status: 'rto_initiated', cp: 12, text: 'RTO lock' },
  '46': { status: 'rto_in_transit', cp: 21, text: 'RTO in transit' },
  '41': { status: 'rto_in_transit', cp: 13, text: 'RTO out for delivery' },
  '40': { status: 'rto_in_transit', cp: 15, text: 'RTO NDR' },
  '78': { status: 'rto_in_transit', cp: 21, text: 'Reached back at seller city' },
  '10': { status: 'rto_delivered', cp: 14, text: 'RTO delivered' },
  // Exceptions
  '12': { status: 'lost', cp: 16, text: 'Lost' },
  '76': { status: 'lost', cp: 16, text: 'Untraceable' },
  '24': { status: 'lost', cp: 16, text: 'Destroyed' },
  '44': { status: 'lost', cp: 16, text: 'Disposed off' },
  '25': { status: 'damaged', cp: 17, text: 'Damaged' },
};

/** Shiprocket's own words that the common text rules miss. */
const SHIPROCKET_TEXT_RULES: TextRule[] = [
  { match: /^shipped$/i, status: 'in_transit' },
  { match: /^undelivered$/i, status: 'ndr' },
];

export const mapShiprocket = makeCodeMap(SHIPROCKET_CODES, SHIPROCKET_TEXT_RULES);
