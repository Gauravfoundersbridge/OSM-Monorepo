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
import { FloorAuthGuard, isFloorPath } from '../floor/floor-auth.guard';
import { AuthClient } from './service-clients';
import { forwardHeaders } from './forward-headers';

@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly auth: AuthClient,
    private readonly floorAuth: FloorAuthGuard,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.path === '/health' || request.path.startsWith('/auth/')) return true;
    // Handhelds hold no platform token: /floor/* is authenticated by device token + PIN
    // session instead, always (AUTH_DISABLED does not relax it). Throws on any failure.
    if (isFloorPath(request.path)) return this.floorAuth.canActivate(context);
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
