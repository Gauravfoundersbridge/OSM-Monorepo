import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import type { CallerClaims } from './claims';

export interface ScopeColumns {
  /** Column holding the ship-from / origin location id (default `ship_from_location_id`). */
  location?: string | null;
  /** Column holding the channel (default `channel`). */
  channel?: string | null;
}

/**
 * Build Spec 1 §14 scopes: `location_ids` restrict orders by ship-from and shipments by origin;
 * `channel_ids` restrict orders and listings. No claim (or an empty list) means unrestricted.
 * Apply in every repository query that lists, searches, counts or exports.
 */
export function applyScopes<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  alias: string,
  claims: Pick<CallerClaims, 'locationIds' | 'channelIds'> | null,
  columns: ScopeColumns = {},
): SelectQueryBuilder<T> {
  if (!claims) return qb;
  const location = columns.location === undefined ? 'ship_from_location_id' : columns.location;
  const channel = columns.channel === undefined ? 'channel' : columns.channel;
  if (location && claims.locationIds.length)
    qb.andWhere(`${alias}.${location} IN (:...scopeLocationIds)`, {
      scopeLocationIds: claims.locationIds,
    });
  if (channel && claims.channelIds.length)
    qb.andWhere(`${alias}.${channel} IN (:...scopeChannelIds)`, {
      scopeChannelIds: claims.channelIds,
    });
  return qb;
}
