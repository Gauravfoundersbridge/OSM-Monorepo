import { CLICKPOST_STATUS_CODES, SHIPMENT_STATUSES, ShipmentStatus } from '@oms/oms-domain';
import { MappedScan, mapDelhivery } from './delhivery';
import { NDR_REASONS, NdrReason, ndrReasonFromText } from './ndr-reasons';

export * from './delhivery';
export * from './ndr-reasons';
export * from './code-map';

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

type Mapper = (code: string, text: string | null) => MappedScan;

/**
 * Status maps by scan-code prefix (design note 09): every P8 adapter emits `<PREFIX>:<code>`, so
 * the map follows the system that sent the scan — for aggregator shipments that is the
 * aggregator (Shiprocket `SR:`), not the partner courier. `CP:` (ClickPost unified codes) and
 * `SBX:` (sandbox) are handled by `mapGeneric`.
 */
const PREFIX_MAPS = new Map<string, Mapper>();

export function registerStatusMap(prefix: string, mapper: Mapper): void {
  PREFIX_MAPS.set(prefix.toUpperCase(), mapper);
}

export function statusMapPrefixes(): string[] {
  return [...PREFIX_MAPS.keys()];
}

/** Maps one courier scan to our status: by code prefix first, then by provider. */
export function mapScan(provider: string, code: string, text: string | null): MappedScan {
  const prefix = code.includes(':') ? code.slice(0, code.indexOf(':')).toUpperCase() : '';
  const byPrefix = PREFIX_MAPS.get(prefix);
  if (byPrefix) return byPrefix(code, text);
  if (provider === 'delhivery' && !/^(SBX|CP):/i.test(code)) return mapDelhivery(code, text);
  return mapGeneric(code, text);
}
