/**
 * NDR reason buckets, following ClickPost's unified NDR reasons so courier-specific failure codes
 * land on one list for the NDR workbench (P6) and the dashboard (P4).
 */
export const NDR_REASONS = [
  'customer_unavailable',
  'customer_not_contactable',
  'refused',
  'future_delivery',
  'address_issue',
  'cod_not_ready',
  'otp_not_provided',
  'open_delivery_requested',
  'entry_restricted',
  'out_of_delivery_area',
  'self_collect',
  'cancelled_by_customer',
  'office_closed',
  'weather_or_disruption',
  'shipment_damaged',
  'courier_issue',
  /** Spec §7.1 reason list: the desk disputes an attempt the customer says never happened. */
  'fake_attempt_suspected',
  'other',
] as const;
export type NdrReason = (typeof NDR_REASONS)[number];

export const NDR_REASON_LABELS: Record<NdrReason, string> = {
  customer_unavailable: 'Customer unavailable',
  customer_not_contactable: 'Customer not contactable',
  refused: 'Customer refused delivery',
  future_delivery: 'Customer asked for future delivery',
  address_issue: 'Address incomplete or incorrect',
  cod_not_ready: 'COD amount not ready',
  otp_not_provided: 'OTP not provided',
  open_delivery_requested: 'Customer wants open delivery',
  entry_restricted: 'Entry restricted',
  out_of_delivery_area: 'Out of delivery area',
  self_collect: 'Customer will self-collect',
  cancelled_by_customer: 'Customer cancelled the order',
  office_closed: 'Office or shop closed',
  weather_or_disruption: 'Weather or local disruption',
  shipment_damaged: 'Shipment damaged',
  courier_issue: 'Courier could not attempt',
  fake_attempt_suspected: 'Fake attempt suspected',
  other: 'Other',
};

/** Free-text fallback for couriers that only send the instruction text. */
export function ndrReasonFromText(text: string | null | undefined): NdrReason {
  const t = (text ?? '').toLowerCase();
  if (/fake attempt|no attempt|not attempted|false attempt/.test(t))
    return 'fake_attempt_suspected';
  if (/refus|reject|not accept/.test(t)) return 'refused';
  if (/otp/.test(t)) return 'otp_not_provided';
  if (/cash|cod|amount not ready|payment/.test(t)) return 'cod_not_ready';
  if (/address|incomplete|wrong pin|untraceable|landmark/.test(t)) return 'address_issue';
  if (/future|resched|next day|later date/.test(t)) return 'future_delivery';
  if (/not reachable|switched off|not contact|no response|phone/.test(t))
    return 'customer_not_contactable';
  if (/unavailable|not available|door lock|not at home|consignee not/.test(t))
    return 'customer_unavailable';
  if (/open delivery|open box/.test(t)) return 'open_delivery_requested';
  if (/entry|restricted|security|gate/.test(t)) return 'entry_restricted';
  if (/oda|out of delivery|non serviceable/.test(t)) return 'out_of_delivery_area';
  if (/self collect|pick up from|collect/.test(t)) return 'self_collect';
  if (/cancel/.test(t)) return 'cancelled_by_customer';
  if (/closed|holiday|sunday/.test(t)) return 'office_closed';
  if (/rain|weather|flood|curfew|strike|disrupt/.test(t)) return 'weather_or_disruption';
  if (/damage/.test(t)) return 'shipment_damaged';
  if (/vehicle|time constraint|not attempted|misroute|courier/.test(t)) return 'courier_issue';
  return 'other';
}
