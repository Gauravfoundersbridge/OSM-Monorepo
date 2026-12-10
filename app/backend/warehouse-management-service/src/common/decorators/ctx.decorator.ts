import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { Ctx } from '../request-context';

/** Request context for WMS handlers. Requires WmsAccessGuard to have resolved the actor. */
export const RequestCtx = createParamDecorator((_: unknown, context: ExecutionContext): Ctx => {
  const request = context.switchToHttp().getRequest<Request>();
  if (!request.wmsActor) throw new UnauthorizedException('No acting WMS user');
  return { organisationId: request.wmsActor.organisationId, actor: request.wmsActor };
});
