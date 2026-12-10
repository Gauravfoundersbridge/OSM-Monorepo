import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { map, Observable } from 'rxjs';

/** Field names that carry cost or valuation (spec §14: stripped server-side, not just hidden). */
const COST_FIELD = /cost|valuation|value_paise|valuePaise/i;

export function stripCostFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCostFields);
  if (value instanceof Date || value === null || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (!COST_FIELD.test(key)) result[key] = stripCostFields(inner);
  }
  return result;
}

/** Removes cost fields from responses for users without `wms.valuation.read` (P1-BE-02). */
@Injectable()
export class CostStripInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const actor = context.switchToHttp().getRequest<Request>().wmsActor;
    if (!actor || actor.permissions.includes('wms.valuation.read')) return next.handle();
    return next.handle().pipe(map(stripCostFields));
  }
}
