import { IncomingHttpHeaders } from 'http';
export function forwardHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof headers.authorization === 'string') result.authorization = headers.authorization;
  if (typeof headers['x-request-id'] === 'string') result['x-request-id'] = headers['x-request-id'];
  return result;
}
