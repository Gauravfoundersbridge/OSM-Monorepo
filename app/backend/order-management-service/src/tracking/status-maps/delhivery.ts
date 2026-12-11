import type { ShipmentStatus } from '@oms/oms-domain';
import type { RawCourierScan } from '../../shipping/adapters/courier-adapter';
import { NdrReason, ndrReasonFromText } from './ndr-reasons';

/**
 * Delhivery status map (Build Spec 1 §6.5, §13). Delhivery reports a scan as `StatusType`
 * (UD forward in progress, PP pickup pending, PU picked up for reverse, DL delivered/closed,
 * RT returning, CN cancelled, LT lost) plus an `NSLCode`/`StatusCode` such as `X-PPOM` or
 * `EOD-38`. We store the code as `<StatusType>:<StatusCode>` (e.g. `UD:X-PPOM`).
 *
 * Codes are taken from Delhivery's B2C tracking documentation; confirm the list on the staging
 * account (open item in TRACKER.md). Unknown codes fall back to the StatusType + Status text.
 */

export interface MappedScan {
  /** Our shipment status, or null for informational scans that do not move the status. */
  status: ShipmentStatus | null;
  /** ClickPost unified status code. */
  clickpostCode: number | null;
  ndrReason: NdrReason | null;
  /** Counts as a delivery attempt (failed or successful). */
  attempt: boolean;
}

interface CodeRule {
  status: ShipmentStatus | null;
  cp: number | null;
  text: string;
  ndr?: NdrReason;
}

/** NSL / status codes by StatusType. */
export const DELHIVERY_CODES: Record<string, CodeRule> = {
  // Manifest and pickup
  'UD:X-UCI': { status: 'label_generated', cp: 1, text: 'Manifest uploaded' },
  'PP:X-ASP': { status: 'label_generated', cp: 2, text: 'Pickup scheduled' },
  'PP:FMPUR-101': { status: 'label_generated', cp: 2, text: 'Pickup request created' },
  'PP:X-PNP': { status: null, cp: 3, text: 'Pickup not done, rescheduled' },
  'UD:FMEOD-152': { status: null, cp: 3, text: 'Pickup cancelled by seller' },
  'UD:X-PPOM': { status: 'picked_up', cp: 4, text: 'Shipment picked up' },
  'UD:FMPUR-102': { status: 'picked_up', cp: 4, text: 'Picked up from seller' },
  // Line haul
  'UD:X-PIOM': { status: 'in_transit', cp: 5, text: 'Shipment received at origin centre' },
  'UD:X-DWS': { status: 'in_transit', cp: 5, text: 'Weight captured at hub' },
  'UD:X-DLL2F': { status: 'in_transit', cp: 5, text: 'Bag added to trip' },
  'UD:X-ILL1F': { status: 'in_transit', cp: 5, text: 'Trip departed from hub' },
  'UD:X-ILL2F': { status: 'in_transit', cp: 5, text: 'Trip arrived at hub' },
  'UD:X-IBD3F': { status: 'in_transit', cp: 5, text: 'Shipment received at destination centre' },
  'UD:X-OLL2F': { status: 'in_transit', cp: 18, text: 'Shipment delayed in line haul' },
  'UD:ST-102': { status: 'in_transit', cp: 18, text: 'Misrouted, re-routed to correct hub' },
  // Last mile
  'UD:X-DDD3FD': { status: 'out_for_delivery', cp: 6, text: 'Out for delivery' },
  'UD:X-DDO3F': { status: 'out_for_delivery', cp: 6, text: 'Dispatched for delivery' },
  // Failed attempts (NDR)
  'UD:EOD-74': {
    status: 'ndr',
    cp: 9,
    text: 'Consignee unavailable',
    ndr: 'customer_unavailable',
  },
  'UD:EOD-11': { status: 'ndr', cp: 9, text: 'Consignee refused to accept', ndr: 'refused' },
  'UD:EOD-69': {
    status: 'ndr',
    cp: 9,
    text: 'Customer asked for future delivery',
    ndr: 'future_delivery',
  },
  'UD:EOD-3': {
    status: 'ndr',
    cp: 9,
    text: 'Delivery rescheduled by customer',
    ndr: 'future_delivery',
  },
  'UD:EOD-15': {
    status: 'ndr',
    cp: 9,
    text: 'Incomplete or incorrect address',
    ndr: 'address_issue',
  },
  'UD:EOD-6': { status: 'ndr', cp: 9, text: 'Cash not ready', ndr: 'cod_not_ready' },
  'UD:EOD-43': {
    status: 'ndr',
    cp: 9,
    text: 'Consignee not reachable on phone',
    ndr: 'customer_not_contactable',
  },
  'UD:EOD-86': { status: 'ndr', cp: 9, text: 'OTP not provided', ndr: 'otp_not_provided' },
  'UD:EOD-104': { status: 'ndr', cp: 9, text: 'Entry restricted', ndr: 'entry_restricted' },
  'UD:EOD-105': {
    status: 'ndr',
    cp: 9,
    text: 'Customer wants open delivery',
    ndr: 'open_delivery_requested',
  },
  'UD:EOD-40': { status: 'ndr', cp: 9, text: 'Office or shop closed', ndr: 'office_closed' },
  'UD:EOD-111': {
    status: 'ndr',
    cp: 9,
    text: 'Customer will collect from branch',
    ndr: 'self_collect',
  },
  'UD:EOD-137': {
    status: 'ndr',
    cp: 9,
    text: 'Order cancelled by customer',
    ndr: 'cancelled_by_customer',
  },
  'UD:ST-NT': {
    status: 'ndr',
    cp: 9,
    text: 'Not attempted, time constraint',
    ndr: 'courier_issue',
  },
  // Delivered
  'DL:EOD-38': { status: 'delivered', cp: 8, text: 'Delivered to consignee' },
  'DL:EOD-37': { status: 'delivered', cp: 8, text: 'Delivered (OTP verified)' },
  // Return to origin
  'RT:RT-101': { status: 'rto_initiated', cp: 11, text: 'Returned as per client instruction' },
  'RT:RT-108': { status: 'rto_initiated', cp: 11, text: 'RTO after maximum attempts' },
  'RT:X-RTPOM': { status: 'rto_in_transit', cp: 21, text: 'RTO in transit' },
  'RT:X-RIBD3F': { status: 'rto_in_transit', cp: 21, text: 'RTO received at origin centre' },
  'RT:X-RDDD3FD': { status: 'rto_in_transit', cp: 13, text: 'RTO out for delivery to seller' },
  'DL:RT-110': { status: 'rto_delivered', cp: 14, text: 'RTO delivered to seller' },
  // Terminal exceptions
  'LT:LT-100': { status: 'lost', cp: 16, text: 'Shipment lost' },
  'UD:ST-114': { status: 'damaged', cp: 17, text: 'Shipment damaged' },
  'CN:CN-101': { status: 'cancelled', cp: 10, text: 'Shipment cancelled' },
};

/** Normalises `UD:X-PPOM`, `UD/X-PPOM`, `ud x-ppom` or a bare `X-PPOM` to the map key. */
export function delhiveryKey(code: string): string {
  const parts = code
    .trim()
    .toUpperCase()
    .split(/[:/|\s]+/)
    .filter(Boolean);
  if (parts.length >= 2) return `${parts[0]}:${parts.slice(1).join('-')}`;
  const bare = parts[0] ?? '';
  const hit = Object.keys(DELHIVERY_CODES).find((k) => k.endsWith(`:${bare}`));
  return hit ?? bare;
}

function byType(type: string, text: string): MappedScan {
  const t = text.toLowerCase();
  switch (type) {
    case 'PP':
      return { status: 'label_generated', clickpostCode: 2, ndrReason: null, attempt: false };
    case 'PU':
      return { status: 'picked_up', clickpostCode: 4, ndrReason: null, attempt: false };
    case 'DL':
      return /rto|return/.test(t)
        ? { status: 'rto_delivered', clickpostCode: 14, ndrReason: null, attempt: false }
        : { status: 'delivered', clickpostCode: 8, ndrReason: null, attempt: true };
    case 'RT':
      return { status: 'rto_in_transit', clickpostCode: 21, ndrReason: null, attempt: false };
    case 'CN':
      return { status: 'cancelled', clickpostCode: 10, ndrReason: null, attempt: false };
    case 'LT':
      return { status: 'lost', clickpostCode: 16, ndrReason: null, attempt: false };
    case 'UD':
    default:
      if (/out for delivery|dispatched/.test(t))
        return { status: 'out_for_delivery', clickpostCode: 6, ndrReason: null, attempt: false };
      if (/not picked/.test(t))
        return { status: null, clickpostCode: 3, ndrReason: null, attempt: false };
      if (/undelivered|not delivered|failed|attempt|pending/.test(t))
        return { status: 'ndr', clickpostCode: 9, ndrReason: ndrReasonFromText(t), attempt: true };
      if (/manifest/.test(t))
        return { status: 'label_generated', clickpostCode: 1, ndrReason: null, attempt: false };
      if (/picked/.test(t))
        return { status: 'picked_up', clickpostCode: 4, ndrReason: null, attempt: false };
      if (/transit|hub|center|centre|bag|trip/.test(t))
        return { status: 'in_transit', clickpostCode: 5, ndrReason: null, attempt: false };
      return { status: null, clickpostCode: null, ndrReason: null, attempt: false };
  }
}

export function mapDelhivery(code: string, text: string | null): MappedScan {
  const key = delhiveryKey(code);
  const rule = DELHIVERY_CODES[key];
  if (rule) {
    return {
      status: rule.status,
      clickpostCode: rule.cp,
      ndrReason: rule.status === 'ndr' ? (rule.ndr ?? ndrReasonFromText(text)) : null,
      attempt: rule.status === 'ndr' || rule.status === 'delivered',
    };
  }
  // The adapter sends `<ScanType>:<StatusCode or Status>` (e.g. `DL:Delivered`): the part after
  // the colon is a status word when Delhivery gave no NSL code, so read it with the text.
  const [type, rest] = key.includes(':')
    ? [key.split(':')[0], key.split(':').slice(1).join(':')]
    : ['UD', key];
  return byType(type, `${rest.replace(/[-_]/g, ' ')} ${text ?? ''}`);
}

/** Delhivery push webhook body: `{ Shipment: { AWB, Status: {...}, NSLCode, ... } }`. */
interface DelhiveryPush {
  Shipment?: {
    AWB?: string;
    Status?: {
      Status?: string;
      StatusType?: string;
      StatusDateTime?: string;
      StatusLocation?: string;
      Instructions?: string;
      RecievedBy?: string;
      ReceivedBy?: string;
    };
    NSLCode?: string;
    PickUpDate?: string;
    ReferenceNo?: string;
    ExpectedDeliveryDate?: string;
    PromisedDeliveryDate?: string;
  };
}

/** Delhivery sends IST timestamps without a zone (`2026-12-10T14:05:22.000`). */
export function delhiveryTime(value: string | undefined): string {
  if (!value) return new Date().toISOString();
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) return new Date(value).toISOString();
  const d = new Date(`${value.replace(' ', 'T')}+05:30`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function parseDelhiveryWebhook(body: unknown): RawCourierScan[] {
  const items = Array.isArray(body) ? body : [body];
  const scans: RawCourierScan[] = [];
  for (const item of items as DelhiveryPush[]) {
    const s = item?.Shipment;
    if (!s?.AWB || !s.Status) continue;
    const type = (s.Status.StatusType ?? 'UD').toUpperCase();
    const code = `${type}:${(s.NSLCode ?? s.Status.Status ?? 'NA').toUpperCase()}`;
    const text = [s.Status.Status, s.Status.Instructions].filter(Boolean).join(' – ');
    const mapped = mapDelhivery(code, text);
    const receiver = s.Status.ReceivedBy ?? s.Status.RecievedBy ?? null;
    scans.push({
      awb: String(s.AWB),
      code,
      text,
      location: s.Status.StatusLocation ?? null,
      at: delhiveryTime(s.Status.StatusDateTime),
      ndrReason: mapped.ndrReason,
      expectedDeliveryDate:
        (s.ExpectedDeliveryDate ?? s.PromisedDeliveryDate ?? '').slice(0, 10) || null,
      pod: mapped.status === 'delivered' ? { receiverName: receiver } : null,
      raw: item as unknown as Record<string, unknown>,
    });
  }
  return scans;
}
