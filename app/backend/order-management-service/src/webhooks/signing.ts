import { createHmac, timingSafeEqual } from 'node:crypto';

/** Retries after the first attempt fails: attempt n waits 30 s × 2^(n−1), capped at 6 h. */
export const WEBHOOK_MAX_ATTEMPTS = 8;
const BASE_SECONDS = 30;
const CAP_SECONDS = 6 * 3600;

export function webhookBackoffSeconds(attempt: number): number {
  return Math.min(BASE_SECONDS * 2 ** Math.max(0, attempt - 1), CAP_SECONDS);
}

/**
 * `X-OMS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` — the timestamp is
 * signed with the body so a receiver can reject replays outside its tolerance window.
 */
export function signWebhook(secret: string, body: string, timestamp: number): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

/** Receiver-side check (documented for brands; used by our tests). */
export function verifyWebhook(
  secret: string,
  body: string,
  header: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > toleranceSeconds || !parts.v1) return false;
  const expected = Buffer.from(signWebhook(secret, body, t).split('v1=')[1], 'hex');
  const given = Buffer.from(parts.v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Friendly names the web offers that are not literal outbox event types. Every other name
 * without the `oms.` prefix means `oms.<name>` (`order.created` → `oms.order.created`).
 */
const EVENT_ALIASES: Record<string, string[]> = {
  'shipment.status_changed': ['oms.shipment.*'],
  'ndr.raised': ['oms.shipment.ndr_raised', 'oms.shipment.ndr'],
};

export function expandEventPattern(p: string): string[] {
  if (p === '*' || p.startsWith('oms.')) return [p];
  return EVENT_ALIASES[p] ?? [`oms.${p}`];
}

/** Exact match, `prefix.*` wildcard, `*`, or a friendly name (see `expandEventPattern`). */
export function matchesEventType(patterns: readonly string[], type: string): boolean {
  return patterns
    .flatMap(expandEventPattern)
    .some((p) => p === '*' || p === type || (p.endsWith('.*') && type.startsWith(p.slice(0, -1))));
}

/** http(s) only; in production https only and no localhost / private literal hosts. */
export function checkWebhookUrl(raw: string, production: boolean): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'url must be a valid URL.';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'url must be http or https.';
  if (url.username || url.password) return 'url must not contain credentials.';
  if (!production) return null;
  if (url.protocol !== 'https:') return 'url must use https.';
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '[::1]'
  )
    return 'url must be a public address.';
  return null;
}
