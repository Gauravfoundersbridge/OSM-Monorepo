import { CLICKPOST_STATUS_CODES, SHIPMENT_STATUSES, ShipmentStatus } from '@oms/oms-domain';
import { MappedScan, mapDelhivery } from './delhivery';
import { NDR_REASONS, NdrReason, ndrReasonFromText } from './ndr-reasons';

export * from './delhivery';
export * from './ndr-reasons';
export * from './code-map';
export * from './shiprocket';
export * from './xpressbees';
export * from './ecom-express';
export * from './bluedart';
export * from './dtdc';
export * from './shadowfax';
import { BLUEDART_PREFIX, mapBluedart } from './bluedart';
import { DTDC_PREFIX, mapDtdc } from './dtdc';
import { SHADOWFAX_PREFIX, mapShadowfax } from './shadowfax';
import { XPRESSBEES_PREFIX, mapXpressbees } from './xpressbees';
import { ECOM_PREFIX, mapEcomExpress } from './ecom-express';
import { SHIPROCKET_PREFIX, mapShiprocket } from './shiprocket';

/**
 * ClickPost codes that arrive after our label exists (design note 09): order placed (1), AWB
 * registered (28), pickup pending (2) and out for pickup (25) all mean "label done, waiting for
 * pickup" here, never a step back to `created` or our own `manifested`.
 */
const CP_OVERRIDES: Record<number, ShipmentStatus> = {
  1: 'label_generated',
  2: 'label_generated',
  25: 'label_generated',
  28: 'label_generated',
};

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
    const status =
      n in CP_OVERRIDES
        ? CP_OVERRIDES[n]
        : (Object.keys(CLICKPOST_STATUS_CODES) as ShipmentStatus[]).find((s) =>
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

registerStatusMap(SHIPROCKET_PREFIX, mapShiprocket);
registerStatusMap(XPRESSBEES_PREFIX, mapXpressbees);
registerStatusMap(ECOM_PREFIX, mapEcomExpress);
registerStatusMap(BLUEDART_PREFIX, mapBluedart);
registerStatusMap(DTDC_PREFIX, mapDtdc);
registerStatusMap(SHADOWFAX_PREFIX, mapShadowfax);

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
