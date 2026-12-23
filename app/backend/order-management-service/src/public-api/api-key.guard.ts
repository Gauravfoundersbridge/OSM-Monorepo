import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { grants } from '../auth-scopes/permissions';
import { requiredPermission } from '../auth-scopes/permission.guard';
import { FixedWindowLimiter } from '../public-tracking/rate-limiter';
import { scopePermissions } from './api-keys';
import { ApiKeysService } from './api-keys.service';

/** Per-key fixed windows; one limiter per distinct limit. */
export class KeyRateLimiter {
  private readonly limiters = new Map<number, FixedWindowLimiter>();
  take(keyId: string, perMinute: number, now = Date.now()): number {
    let limiter = this.limiters.get(perMinute);
    if (!limiter)
      this.limiters.set(perMinute, (limiter = new FixedWindowLimiter(perMinute, 60_000)));
    return limiter.take(keyId, now);
  }
}

/**
 * `x-api-key` authentication for `/v1/public/orders*` (Build Spec 1 §11, §14): resolves the
 * key, rate-limits per key, checks the handler's permission against the key's scopes, and sets
 * `x-organisation-id` from the key (any value the caller sent is overwritten).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  static readonly limiter = new KeyRateLimiter();

  constructor(
    private readonly keys: ApiKeysService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const presented = request.headers['x-api-key'];
    if (typeof presented !== 'string' || !presented)
      throw new UnauthorizedException('x-api-key header required');
    const key = await this.keys.resolve(presented.trim());
    if (!key) throw new UnauthorizedException('Invalid or revoked API key');

    const wait = ApiKeyGuard.limiter.take(key.id, key.rateLimitPerMin);
    if (wait > 0) {
      http.getResponse<Response>().setHeader('Retry-After', String(wait));
      throw new HttpException(
        'Rate limit exceeded for this API key.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const required = requiredPermission(this.reflector, context, request.method);
    if (required && !grants(scopePermissions(key.scopes), required))
      throw new ForbiddenException(`This API key does not allow this call (needs ${required}).`);

    request.headers['x-organisation-id'] = key.organisationId;
    (request as Request & { apiKeyId?: string }).apiKeyId = key.id;
    return true;
  }
}
