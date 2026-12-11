import { CLICKPOST_STATUS_CODES, SHIPMENT_STATUSES, ShipmentStatus } from '@oms/oms-domain';
import { MappedScan, mapDelhivery } from './delhivery';
import { NDR_REASONS, NdrReason, ndrReasonFromText } from './ndr-reasons';

export * from './delhivery';
export * from './ndr-reasons';

/**
 * Generic (sandbox) codes for couriers whose adapters arrive in P8: `SBX:<STATUS>` or
 * `SBX:NDR:<reason>`, e.g. `SBX:IN_TRANSIT`, `SBX:NDR:refused`. Also accepts ClickPost numeric
 * codes (`CP:6`) so aggregator payloads map one to one.
 */
export function mapGeneric(code: string, text: string | null): MappedScan {
  const parts = code.trim().split(':');
  const body = (
    parts[0]?.toUpperCase() === 'SBX' || parts[0]?.toUpperCase() === 'CP' ? parts.slice(1) : parts
  ).filter(Boolean);
  if (parts[0]?.toUpperCase() === 'CP') {
    const n = Number(body[0]);
    const status = (Object.keys(CLICKPOST_STATUS_CODES) as ShipmentStatus[]).find((s) =>
      CLICKPOST_STATUS_CODES[s].includes(n),
    );
    return {
      status: status ?? null,
      clickpostCode: Number.isFinite(n) ? n : null,
      ndrReason: status === 'ndr' ? ndrReasonFromText(text) : null,
      attempt: status === 'ndr' || status === 'delivered',
    };
  }
  const name = (body[0] ?? '').toLowerCase();
  if (name === 'ndr') {
    const reason = (body[1] ?? '').toLowerCase();
    return {
      status: 'ndr',
      clickpostCode: 9,
      ndrReason: (NDR_REASONS as readonly string[]).includes(reason)
        ? (reason as NdrReason)
        : ndrReasonFromText(text),
      attempt: true,
    };
  }
  if (name === 'info')
    return { status: null, clickpostCode: null, ndrReason: null, attempt: false };
  const status = (SHIPMENT_STATUSES as readonly string[]).includes(name)
    ? (name as ShipmentStatus)
    : null;
  return {
    status,
    clickpostCode: status ? (CLICKPOST_STATUS_CODES[status][0] ?? null) : null,
    ndrReason: null,
    attempt: status === 'delivered',
  };
}

/** Maps one courier scan to our status by provider. */
export function mapScan(provider: string, code: string, text: string | null): MappedScan {
  if (provider === 'delhivery' && !/^(SBX|CP):/i.test(code)) return mapDelhivery(code, text);
  return mapGeneric(code, text);
}
