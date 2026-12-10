import { HttpException } from '@nestjs/common';
import { WMS_ERROR_CODES, WmsErrorCode } from '@oms/shared-types';

/**
 * WMS business error (task.md P1-BE-04). Keeps the repo's standard exception shape and puts
 * the stable machine code at the start of `exceptionMessage`, e.g.
 * `CAPACITY_EXCEEDED: bin A-01-01-A-1 is at 104%`.
 */
export class WmsError extends HttpException {
  constructor(
    readonly code: WmsErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`, WMS_ERROR_CODES[code]);
  }
}

/** Reads the machine code back out of an `exceptionMessage`, if it has one. */
export function wmsErrorCode(message: string): WmsErrorCode | undefined {
  const code = message.split(':', 1)[0];
  return code in WMS_ERROR_CODES ? (code as WmsErrorCode) : undefined;
}
