import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

export interface RateLimitRule {
  /** Bucket name prefix, e.g. `register:ip`. */
  name: string;
  limit: number;
  windowSeconds: number;
}

/**
 * Limits for the credential entry points (task.md §7.9 hardening; not in the spec, requested
 * in review). They sit on top of the per-user PIN lockout:
 * - registration: no device yet, so by client address;
 * - PIN entry (login, unlock, supervisor PIN): by device and by client address.
 * Client address is `req.ip`; behind a proxy it is the proxy unless Express `trust proxy` is
 * configured (open item), so the per-address limits are deliberately generous.
 * Limits are proposed, awaiting founder approval (P6-D5).
 */
export const FLOOR_RATE_LIMITS = {
  registerByAddress: { name: 'register:ip', limit: 10, windowSeconds: 15 * 60 },
  pinByDevice: { name: 'pin:device', limit: 10, windowSeconds: 5 * 60 },
  pinByAddress: { name: 'pin:ip', limit: 60, windowSeconds: 5 * 60 },
} as const satisfies Record<string, RateLimitRule>;

export class RateLimitedException extends HttpException {
  constructor(retryAfterSeconds: number) {
    super(
      `RATE_LIMITED: too many attempts; try again in ${retryAfterSeconds} s`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Fixed-window counter in `wms.floor_rate_limits`. One atomic upsert per hit, so it holds
 * across service instances and concurrent requests; it runs outside any business transaction
 * so a hit is counted even when the attempt then fails.
 */
@Injectable()
export class FloorRateLimiter {
  constructor(private readonly dataSource: DataSource) {}

  async hit(rule: RateLimitRule, key: string, now = new Date()): Promise<void> {
    const bucket = `${rule.name}:${key}`.slice(0, 200);
    const [row] = (await this.dataSource.query(
      `INSERT INTO wms.floor_rate_limits AS r (bucket, window_started_at, hits)
       VALUES ($1, $2, 1)
       ON CONFLICT (bucket) DO UPDATE SET
         hits = CASE WHEN r.window_started_at <= $2 - make_interval(secs => $3) THEN 1 ELSE r.hits + 1 END,
         window_started_at = CASE WHEN r.window_started_at <= $2 - make_interval(secs => $3) THEN $2 ELSE r.window_started_at END
       RETURNING hits, window_started_at AS "windowStartedAt"`,
      [bucket, now, rule.windowSeconds],
    )) as { hits: number; windowStartedAt: Date }[];
    if (row.hits > rule.limit) {
      const resetsAt = new Date(row.windowStartedAt).getTime() + rule.windowSeconds * 1000;
      throw new RateLimitedException(Math.max(1, Math.ceil((resetsAt - now.getTime()) / 1000)));
    }
  }
}
