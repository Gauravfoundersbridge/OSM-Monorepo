import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Request, Response } from 'express';

/**
 * Fixed-window, in-memory rate limiter per client IP (public tracking page, Build Spec 1 §6.5).
 * Per process: behind several replicas the effective limit is limit × replicas, acceptable for a
 * read-only page; move to Redis if abuse shows up.
 */
export class FixedWindowLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
  ) {}

  /** Returns seconds to wait when over the limit, else 0. */
  take(key: string, now = Date.now()): number {
    const entry = this.hits.get(key);
    if (!entry || now - entry.start >= this.windowMs) {
      this.hits.set(key, { start: now, count: 1 });
      if (this.hits.size > 50_000) this.sweep(now);
      return 0;
    }
    entry.count++;
    if (entry.count <= this.limit) return 0;
    return Math.ceil((entry.start + this.windowMs - now) / 1000);
  }

  private sweep(now: number): void {
    for (const [key, entry] of this.hits)
      if (now - entry.start >= this.windowMs) this.hits.delete(key);
  }
}

@Injectable()
export class PublicRateLimitGuard implements CanActivate {
  static readonly limiter = new FixedWindowLimiter(60, 60_000);

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const wait = PublicRateLimitGuard.limiter.take(
      request.ip ?? request.socket.remoteAddress ?? 'unknown',
    );
    if (wait > 0) {
      http.getResponse<Response>().setHeader('Retry-After', String(wait));
      throw new HttpException(
        'Too many requests; try again in a minute.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
