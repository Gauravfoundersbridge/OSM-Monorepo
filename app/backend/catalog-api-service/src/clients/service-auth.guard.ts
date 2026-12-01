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

@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly auth: AuthClient,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.path === '/health' || request.path.startsWith('/auth/')) return true;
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
