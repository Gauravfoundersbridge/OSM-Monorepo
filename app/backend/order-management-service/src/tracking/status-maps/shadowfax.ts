import { CodeRule, TextRule, makeCodeMap } from './code-map';

/**
 * Shadowfax status map (Build Spec 1 §13; design note 09). The Shadowfax adapter emits
 * `SFX:<status_id>` from tracking answers and webhooks (e.g. `SFX:ofd`, `SFX:nc`, `SFX:rts_d`).
 * Shadowfax reports NDRs as their own status ids (`cid` customer-initiated delay, `nc` not
 * contactable, `na` not attempted, …) with free-text remarks; ids without a fixed bucket take the
 * bucket from the remarks.
 *
 * Status ids follow Shadowfax's client API documentation (marketplace forward, reverse pickup and
 * return-to-seller flows); confirm the list on the brand's staging account (open item, P8).
 */
export const SHADOWFAX_PREFIX = 'SFX';

export const SHADOWFAX_CODES: Record<string, CodeRule & { text: string }> = {
  // Order and pickup (forward and reverse)
  new: { status: 'label_generated', text: 'Order created' },
  assigned_for_seller_pickup: { status: 'label_generated', cp: 2, text: 'Pickup assigned' },
  assigned_for_pickup: { status: 'label_generated', cp: 2, text: 'Pickup assigned' },
  ofp: { status: 'label_generated', cp: 2, text: 'Out for pickup' },
  pickup_on_hold: { status: null, cp: 3, text: 'Pickup on hold' },
  seller_initiated_delay: { status: null, cp: 3, text: 'Pickup delayed by seller' },
  pickup_failed: { status: null, cp: 3, text: 'Pickup failed' },
  picked: { status: 'picked_up', text: 'Picked up' },
  // Line haul
  recd_at_fwd_hub: { status: 'in_transit', text: 'Received at forward hub' },
  in_transit: { status: 'in_transit', text: 'In transit' },
  sent_to_fwd: { status: 'in_transit', text: 'Sent to forward hub' },
  recd_at_fwd_dc: { status: 'in_transit', text: 'Received at delivery centre' },
  recd_at_rev_hub: { status: 'in_transit', text: 'Received at reverse hub' },
  assigned_for_delivery: { status: 'in_transit', text: 'Assigned to delivery rider' },
  on_hold: { status: 'in_transit', cp: 20, text: 'Shipment on hold' },
  delayed: { status: 'in_transit', cp: 18, text: 'Shipment delayed' },
  // Last mile
  ofd: { status: 'out_for_delivery', text: 'Out for delivery' },
  delivered: { status: 'delivered', text: 'Delivered' },
  /** Reverse pickup handed over at our location. */
  returned_to_client: { status: 'delivered', text: 'Returned to client' },
  // Failed delivery (NDR)
  cid: { status: 'ndr', ndr: 'future_delivery', text: 'Customer asked to deliver later' },
  nc: { status: 'ndr', ndr: 'customer_not_contactable', text: 'Customer not contactable' },
  na: { status: 'ndr', ndr: 'courier_issue', attempt: false, text: 'Not attempted' },
  cna: { status: 'ndr', ndr: 'customer_unavailable', text: 'Customer not available' },
  customer_refused: { status: 'ndr', ndr: 'refused', text: 'Customer refused delivery' },
  cancelled_by_customer: {
    status: 'ndr',
    ndr: 'cancelled_by_customer',
    text: 'Customer cancelled at the door',
  },
  address_issue: { status: 'ndr', ndr: 'address_issue', text: 'Address incomplete or wrong' },
  cod_not_ready: { status: 'ndr', ndr: 'cod_not_ready', text: 'COD amount not ready' },
  otp_not_provided: { status: 'ndr', ndr: 'otp_not_provided', text: 'OTP not shared' },
  undelivered: { status: 'ndr', text: 'Undelivered' },
  reopen_ndr: { status: 'ndr', text: 'NDR reopened' },
  // Return to seller (RTO)
  rts: { status: 'rto_initiated', text: 'Return to seller initiated' },
  rts_initiated: { status: 'rto_initiated', text: 'Return to seller initiated' },
  rts_in_transit: { status: 'rto_in_transit', text: 'Return to seller in transit' },
  recd_at_rts_hub: { status: 'rto_in_transit', text: 'Received at return hub' },
  rts_ofd: { status: 'rto_in_transit', text: 'Out for delivery to seller' },
  rts_nd: { status: 'rto_in_transit', cp: 27, text: 'Return to seller not delivered' },
  rts_d: { status: 'rto_delivered', text: 'Returned to seller' },
  // Exceptions
  lost: { status: 'lost', text: 'Shipment lost' },
  damaged: { status: 'damaged', text: 'Shipment damaged' },
  cancelled: { status: 'cancelled', text: 'Order cancelled' },
  cancelled_by_seller: { status: 'cancelled', text: 'Order cancelled by seller' },
  pickup_cancelled: { status: 'cancelled', text: 'Pickup cancelled' },
};

/** Shadowfax wording the shared rules miss. */
export const SHADOWFAX_TEXT_RULES: TextRule[] = [
  { match: /\brts\b.*deliver|returned to seller/i, status: 'rto_delivered' },
  { match: /return to seller|\brts\b/i, status: 'rto_initiated' },
  { match: /not contactable/i, status: 'ndr', ndr: 'customer_not_contactable' },
  { match: /customer (initiated|requested) delay/i, status: 'ndr', ndr: 'future_delivery' },
  { match: /assigned to rider|rider assigned/i, status: 'in_transit' },
];

export const mapShadowfax = makeCodeMap(SHADOWFAX_CODES, SHADOWFAX_TEXT_RULES);
