import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

/**
 * The version a client last saw (Build Spec 1 §11 `If-Match`), from the header (`3`, `"3"`,
 * `W/"3"`) or `body.version`. `required` and neither sent → 428; both sent and different → 400.
 */
export function readIfMatch(
  ifMatch: string | undefined,
  bodyVersion: number | undefined,
  required: boolean,
): number | undefined {
  let header: number | undefined;
  if (ifMatch !== undefined && ifMatch.trim() !== '') {
    const match = /^(?:W\/)?"?(\d{1,9})"?$/.exec(ifMatch.trim());
    if (!match) throw new BadRequestException('If-Match must be the record version, e.g. "3".');
    header = Number(match[1]);
  }
  if (header !== undefined && bodyVersion !== undefined && header !== bodyVersion)
    throw new BadRequestException('If-Match and body.version disagree; send one version.');
  const version = header ?? bodyVersion;
  if (version === undefined && required)
    throw new HttpException(
      'Send the version you are editing (If-Match header or body.version), so changes made by others are not overwritten.',
      HttpStatus.PRECONDITION_REQUIRED,
    );
  return version;
}
