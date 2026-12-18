import { CourierApiError } from './courier-adapter';

export type Fetch = typeof fetch;

export interface CourierHttpOptions {
  /** Courier name for messages ("Xpressbees answered HTTP 500 …"). */
  name: string;
  baseUrl: string;
  http?: Fetch;
  timeoutMs?: number;
  /** Retries for idempotent calls (GET, tracking, token login) on network errors, 429 and 5xx. */
  retries?: number;
}

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  /** Object → JSON body; string → sent as is (form bodies). */
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Safe to repeat (no side effects at the courier). GET is idempotent by default. */
  idempotent?: boolean;
  /** `json` (default), `text` (XML / CSV answers) or `binary` (label PDFs). */
  expect?: 'json' | 'text' | 'binary';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Removes secrets from text before it goes into an error or a log line. */
export function redact(text: string): string {
  return text
    .replace(/(Bearer|Token)\s+[A-Za-z0-9._~+/=-]+/g, '$1 ***')
    .replace(
      /("?(?:token|password|key|secret|license_?key|lickey|authorization)"?\s*[:=]\s*"?)(?!Bearer\b|Token\b|\*\*\*)[^",&\s]+/gi,
      '$1***',
    );
}

/**
 * Shared HTTP plumbing for courier adapters (design note 09, P8-02): base URL, timeout, retries
 * with back-off for idempotent calls, plain-language `CourierApiError`s (retryable for network,
 * 429 and 5xx), 401/403 reported as a credentials problem, secrets redacted from messages.
 */
export class CourierHttp {
  private readonly http: Fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;

  constructor(private readonly options: CourierHttpOptions) {
    this.http = options.http ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.retries = options.retries ?? 2;
  }

  url(path: string, query?: CallOptions['query']): string {
    const base = path.startsWith('http')
      ? path
      : `${this.options.baseUrl.replace(/\/$/, '')}${path}`;
    if (!query) return base;
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    return qs ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base;
  }

  async call<T = Record<string, unknown>>(path: string, opts: CallOptions = {}): Promise<T> {
    const method = opts.method ?? (opts.body === undefined ? 'GET' : 'POST');
    const idempotent = opts.idempotent ?? method === 'GET';
    const attempts = idempotent ? this.retries + 1 : 1;
    const name = this.options.name;
    let lastError: CourierApiError | null = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (attempt > 1) await sleep(300 * 2 ** (attempt - 2));
      let response: Response;
      try {
        const isString = typeof opts.body === 'string';
        response = await this.http(this.url(path, opts.query), {
          method,
          headers: {
            Accept: opts.expect === 'binary' ? 'application/pdf' : 'application/json',
            ...(opts.body !== undefined && !isString ? { 'Content-Type': 'application/json' } : {}),
            ...opts.headers,
          },
          body:
            opts.body === undefined
              ? undefined
              : isString
                ? (opts.body as string)
                : JSON.stringify(opts.body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        lastError = new CourierApiError(
          `${name} is not reachable: ${(error as Error).message}`,
          true,
        );
        continue;
      }
      if (response.status === 401 || response.status === 403)
        throw new CourierApiError(`${name} rejected the credentials; update the courier account.`);
      if (response.status === 429 || response.status >= 500) {
        const text = await response.text().catch(() => '');
        lastError = new CourierApiError(
          `${name} answered HTTP ${response.status}: ${redact(text.slice(0, 200))}`,
          true,
        );
        continue;
      }
      if (opts.expect === 'binary') {
        if (!response.ok) throw new CourierApiError(`${name} answered HTTP ${response.status}`);
        return Buffer.from(await response.arrayBuffer()) as unknown as T;
      }
      const text = await response.text();
      if (!response.ok)
        throw new CourierApiError(
          `${name} answered HTTP ${response.status}: ${redact(text.slice(0, 300))}`,
        );
      if (opts.expect === 'text') return text as unknown as T;
      if (!text.trim()) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new CourierApiError(
          `${name} sent an unreadable answer: ${redact(text.slice(0, 200))}`,
        );
      }
    }
    throw lastError ?? new CourierApiError(`${name} did not answer`, true);
  }
}

/** Form-encoded body (`a=1&b=2`). */
export function formBody(values: Record<string, string | number | undefined | null>): string {
  return Object.entries(values)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

/** Paise → rupees with 2 decimals, as couriers expect. */
export const rupees = (paise: number) => Number((paise / 100).toFixed(2));

/** Courier timestamps without an offset are IST. */
export function istToIso(value: string | null | undefined): string {
  if (!value) return new Date().toISOString();
  const v = value.trim();
  // A bare date (yyyy-mm-dd) is that day in IST, at midnight.
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00+05:30`).toISOString();
  // dd-mm-yyyy[ hh:mm[:ss]] → yyyy-mm-dd…
  const dmy = v.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const normal = dmy
    ? `${dmy[3]}-${dmy[2]}-${dmy[1]}T${(dmy[4] ?? '00').padStart(2, '0')}:${dmy[5] ?? '00'}:${dmy[6] ?? '00'}`
    : v.replace(' ', 'T');
  const date = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normal)
    ? new Date(normal)
    : new Date(`${normal}+05:30`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** Reads `<tag>value</tag>` from simple XML answers (Bluedart, Ecom tracking). */
export function xmlValues(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  for (let m = re.exec(xml); m; m = re.exec(xml))
    out.push(m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim());
  return out;
}

export const xmlValue = (xml: string, tag: string): string | null => xmlValues(xml, tag)[0] ?? null;
