import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Tenant id for the request. Until real login (B-14) lands, callers send it in the
 * `x-organisation-id` header; afterwards it will come only from the verified token
 * (docs/platform/login-and-roles.md, "Data isolation"). Same contract as order-management.
 */
export const OrganisationId = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const value = context.switchToHttp().getRequest<Request>().headers['x-organisation-id'];
  if (typeof value !== 'string' || !UUID.test(value))
    throw new BadRequestException('x-organisation-id header must be a UUID');
  return value.toLowerCase();
});

/** Acting user until auth-service issues tokens; falls back to `system`. */
export const ActorId = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const value = context.switchToHttp().getRequest<Request>().headers['x-user-id'];
  return typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : 'system';
});
