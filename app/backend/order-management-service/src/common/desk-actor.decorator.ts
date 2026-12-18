import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';

export interface DeskActor {
  source: 'user';
  /** Who acts. Until login (P10) it comes from `x-user-id`, else `desk`. */
  by: string;
  requestId: string | null;
}

/**
 * Actor for maker-checker flows (refund approvals, customer merges, design note 08). These need a
 * name to tell two people apart, so unlike `Actor` it never returns `by: null`. When auth lands
 * this reads the token subject instead of the header.
 */
export const Desk = createParamDecorator((_: unknown, context: ExecutionContext): DeskActor => {
  const request = context.switchToHttp().getRequest<Request>();
  const header = (name: string) => {
    const value = request.headers[name];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };
  return {
    source: 'user',
    by: (header('x-user-id') ?? 'desk').slice(0, 128),
    requestId: header('x-request-id')?.slice(0, 64) ?? null,
  };
});
