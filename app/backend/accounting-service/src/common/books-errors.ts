import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A business rule refused the request (HTTP 422). `code` is a stable string such as
 * `journal.unbalanced` or `period.locked` (Spec 0 §6: codes are stable, never only messages).
 */
export class BusinessRuleException extends HttpException {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super({ message: `${code}: ${message}`, code }, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

/** Postgres error codes Books reacts to. */
export const PG = {
  uniqueViolation: '23505',
  foreignKeyViolation: '23503',
  checkViolation: '23514',
  raiseException: 'P0001',
} as const;

export function pgCode(error: unknown): string | undefined {
  const candidate = error as { code?: unknown; driverError?: { code?: unknown } };
  const code = candidate?.driverError?.code ?? candidate?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Message raised by a Books trigger, e.g. `books.journal_unbalanced: ...`. */
export function pgMessage(error: unknown): string {
  const candidate = error as { message?: unknown; driverError?: { message?: unknown } };
  const message = candidate?.driverError?.message ?? candidate?.message;
  return typeof message === 'string' ? message : 'Unknown database error';
}

/**
 * Several rule failures at once (e.g. every problem of a contact form): 422 with each
 * message in `errors[]` and `code: first; second` as the exception message.
 */
export class BusinessRulesException extends HttpException {
  constructor(
    readonly code: string,
    readonly problems: string[],
  ) {
    super({ message: problems, code }, HttpStatus.UNPROCESSABLE_ENTITY);
    this.message = `${code}: ${problems.join('; ')}`;
  }
}
