import { createHash, randomBytes } from 'node:crypto';

export const API_KEY_PREFIX = 'osm_live_';

/** New random key: `osm_live_` + 32 random bytes (base64url). */
export function generateApiKey(): string {
  return API_KEY_PREFIX + randomBytes(32).toString('base64url');
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** Shown in lists: `osm_live_AbCd…`. */
export function displayPrefix(key: string): string {
  return key.slice(0, API_KEY_PREFIX.length + 4);
}

/** Scopes a brand key may carry: the public API's permission codes. */
export const API_KEY_SCOPES = [
  'orders.read',
  'orders.write',
  'shipments.read',
  'tracking.read',
  'returns.write',
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const DEFAULT_API_KEY_SCOPES: ApiKeyScope[] = [
  'orders.read',
  'orders.write',
  'tracking.read',
];

/** Key scope → the permission codes it grants on `/v1/public/*`. */
const SCOPE_PERMISSIONS: Record<ApiKeyScope, string[]> = {
  'orders.read': ['oms.orders.read'],
  'orders.write': ['oms.orders.create', 'oms.orders.cancel'],
  'shipments.read': ['oms.shipments.read'],
  'tracking.read': ['oms.shipments.read'],
  'returns.write': ['oms.returns.create'],
};

export function scopePermissions(scopes: readonly string[]): string[] {
  return scopes.flatMap((s) => SCOPE_PERMISSIONS[s as ApiKeyScope] ?? []);
}
