import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import type { ChangeActor } from '../orders/status/order-status';

/**
 * Who is making the request, for status history and events. Until real login (B-14) the user is
 * unknown (`by` NULL); the request id ties history rows to logs and audit records.
 */
export const Actor = createParamDecorator((_: unknown, context: ExecutionContext): ChangeActor => {
  const request = context.switchToHttp().getRequest<Request>();
  const requestId = request.headers['x-request-id'];
  return {
    source: 'user',
    by: null,
    requestId: typeof requestId === 'string' ? requestId.slice(0, 128) : null,
  };
});
