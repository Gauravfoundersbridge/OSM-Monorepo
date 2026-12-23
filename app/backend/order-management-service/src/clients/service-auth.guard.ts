import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { AppConfig } from '../config/config';
import { AuthClient } from './service-clients';
import { forwardHeaders } from './forward-headers';

/** Routes served without a bearer token. */
export function isPublicPath(path: string): boolean {
  return (
    path.startsWith('/v1/public/track/') ||
    path.startsWith('/v1/webhooks/in/') ||
    // Channel push webhooks: signature checked per connection (P10 channels).
    path.startsWith('/v1/channels/webhooks/') ||
    // Brand systems: authenticated by `x-api-key` (ApiKeyGuard), not a bearer token (P10).
    path === '/v1/public/orders' ||
    path.startsWith('/v1/public/orders/')
  );
}

@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly auth: AuthClient,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.path === '/health' || request.path.startsWith('/auth/')) return true;
    // Customer tracking page and courier webhooks have no login (rate limit / webhook token instead).
    if (isPublicPath(request.path)) return true;
    if (this.config.getOrThrow<AppConfig>('app').authDisabled) return true;
    if (!request.headers.authorization)
      throw new UnauthorizedException('Authorization header required');
    try {
      if (await this.auth.verify(forwardHeaders(request.headers))) return true;
    } catch {
      throw new ServiceUnavailableException('Authentication service is unavailable');
    }
    throw new UnauthorizedException('Invalid bearer token');
  }
}
