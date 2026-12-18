import { CLICKPOST_STATUS_CODES, ShipmentStatus } from '@oms/oms-domain';
import type { MappedScan } from './delhivery';
import { NdrReason, ndrReasonFromText } from './ndr-reasons';

/**
 * Builds a courier status map from a code table (design note 09, P8). Each courier adapter emits
 * scan codes as `<PREFIX>:<courier code>` (e.g. `XB:RTO-OFD`, `SR:6`); the table maps the part
 * after the prefix (case-insensitive) to our status, the ClickPost unified code and, for NDR,
 * the NDR bucket. Unknown codes fall back to text rules, then to "informational" (no move).
 */
export interface CodeRule {
  status: ShipmentStatus | null;
  /** ClickPost unified status code; defaults to the first code for the status. */
  cp?: number | null;
  ndr?: NdrReason;
  /** Counts as a delivery attempt; defaults to true for `ndr` and `delivered`. */
  attempt?: boolean;
}

export interface TextRule {
  match: RegExp;
  status: ShipmentStatus | null;
  ndr?: NdrReason;
}

/** Text fallbacks shared by every courier (applied after the courier's own table). */
export const COMMON_TEXT_RULES: TextRule[] = [
  {
    match: /rto.*deliver|return(ed)? to (origin|seller|shipper)|rto delivered/i,
    status: 'rto_delivered',
  },
  { match: /rto.*(in transit|intransit|dispatch)|return in transit/i, status: 'rto_in_transit' },
  {
    match: /\brto\b.*(initiat|mark|request)|return initiated|marked for return/i,
    status: 'rto_initiated',
  },
  { match: /out for delivery|\bofd\b|dispatched for delivery/i, status: 'out_for_delivery' },
  {
    match:
      /undeliver|not delivered|delivery attempt(ed)? fail|customer (not available|unavailable|refused)|\bndr\b/i,
    status: 'ndr',
  },
  { match: /\bdelivered\b/i, status: 'delivered' },
  { match: /\blost\b/i, status: 'lost' },
  { match: /damage/i, status: 'damaged' },
  { match: /cancel/i, status: 'cancelled' },
  {
    match: /picked ?up|pickup (done|complete)|shipment received from seller/i,
    status: 'picked_up',
  },
  {
    match: /in transit|intransit|arrived|departed|reached|received at|forwarded|connected|bagged/i,
    status: 'in_transit',
  },
  {
    match:
      /manifest|pickup (scheduled|pending|generated)|awb (assigned|generated)|label generated|order (placed|created)/i,
    status: 'label_generated',
  },
];

export function makeCodeMap(
  table: Record<string, CodeRule>,
  textRules: TextRule[] = [],
): (code: string, text: string | null) => MappedScan {
  const byCode = new Map(Object.entries(table).map(([k, v]) => [k.toUpperCase(), v]));
  const rules = [...textRules, ...COMMON_TEXT_RULES];
  return (code, text) => {
    const body = code.includes(':') ? code.slice(code.indexOf(':') + 1) : code;
    const rule = byCode.get(body.trim().toUpperCase());
    if (rule) return fromRule(rule, text);
    const hit = text ? rules.find((r) => r.match.test(text)) : undefined;
    if (hit) return fromRule({ status: hit.status, ndr: hit.ndr }, text);
    return { status: null, clickpostCode: null, ndrReason: null, attempt: false };
  };
}

function fromRule(rule: CodeRule, text: string | null): MappedScan {
  const status = rule.status;
  return {
    status,
    clickpostCode: rule.cp ?? (status ? (CLICKPOST_STATUS_CODES[status]?.[0] ?? null) : null),
    ndrReason: status === 'ndr' ? (rule.ndr ?? ndrReasonFromText(text)) : null,
    attempt: rule.attempt ?? (status === 'ndr' || status === 'delivered'),
  };
}
