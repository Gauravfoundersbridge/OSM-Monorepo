import { ListResult } from './list';

/**
 * The standard list response with no rows (P1-17). Used by OMS areas whose tables arrive in a
 * later phase, so the web app can already call every list with the final shape. The tenant is
 * required so these endpoints reject requests without `x-organisation-id` like real lists do.
 */
export function emptyPage<T = never>(organisationId: string): ListResult<T> {
  if (!organisationId) throw new Error('emptyPage needs the request tenant');
  return { items: [], nextCursor: null, total: 0, facets: {} };
}
