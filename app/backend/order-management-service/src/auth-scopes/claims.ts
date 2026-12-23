import type { Request } from 'express';

/** What the OMS needs from the caller's verified token (docs/platform/login-and-roles.md). */
export interface CallerClaims {
  sub: string | null;
  org: string | null;
  role: string | null;
  perms: string[];
  locationIds: string[];
  channelIds: string[];
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/**
 * Reads the JWT payload of the bearer token. The signature is verified by `ServiceAuthGuard`
 * (auth-service) before this runs; until auth-service issues real JWTs the token may be opaque,
 * in which case there are no claims. Never throws.
 */
export function claimsFromRequest(request: Pick<Request, 'headers'>): CallerClaims | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const parts = header.slice(7).trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    return {
      sub: typeof payload.sub === 'string' ? payload.sub : null,
      org: typeof payload.org === 'string' ? payload.org : null,
      role: typeof payload.role === 'string' ? payload.role : null,
      perms: strings(payload.perms),
      locationIds: strings(payload.location_ids),
      channelIds: strings(payload.channel_ids),
    };
  } catch {
    return null;
  }
}
