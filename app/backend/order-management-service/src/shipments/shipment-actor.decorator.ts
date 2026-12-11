import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import type { ShipmentActor } from './shipment-status';

/** Who is acting on a shipment (user until login lands, B-14). */
export const ShipActor = createParamDecorator(
  (_: unknown, context: ExecutionContext): ShipmentActor => {
    const request = context.switchToHttp().getRequest<Request>();
    const requestId = request.headers['x-request-id'];
    return {
      source: 'user',
      by: null,
      requestId: typeof requestId === 'string' ? requestId.slice(0, 64) : null,
    };
  },
);
