import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { AppConfig } from '../config/config';
import { forwardHeaders } from './forward-headers';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const config = this.config.getOrThrow<AppConfig>('app');
    if (config.serviceName !== 'log-tracer') {
      this.http
        .post(
          `${config.logApiServiceUrl}/logs`,
          {
            service: config.serviceName,
            method: request.method,
            path: request.path,
            requestId: request.headers['x-request-id'] ?? null,
            timestamp: new Date().toISOString(),
          },
          { headers: forwardHeaders(request.headers) },
        )
        .subscribe({
          error: (error: Error) => console.error(`Audit delivery failed: ${error.message}`),
        });
    }
    return next.handle();
  }
}
