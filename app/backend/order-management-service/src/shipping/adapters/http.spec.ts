import { CourierApiError } from './courier-adapter';
import { CourierHttp, formBody, istToIso, redact, rupees, xmlValue, xmlValues } from './http';

const reply = (status: number, body: string) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    text: async () => body,
    arrayBuffer: async () => Buffer.from(body),
  }) as unknown as Response;

describe('CourierHttp', () => {
  it('sends JSON, adds query params and parses the answer', async () => {
    const fetchFn = jest.fn(async () => reply(200, '{"ok":true}'));
    const http = new CourierHttp({
      name: 'Test',
      baseUrl: 'https://api.test/',
      http: fetchFn as never,
    });
    await expect(
      http.call('/x', { body: { a: 1 }, query: { k: 'v', skip: undefined } }),
    ).resolves.toEqual({ ok: true });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/x?k=v');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('retries idempotent calls on 5xx and gives up with a retryable error', async () => {
    const fetchFn = jest.fn(async () => reply(503, 'busy'));
    const http = new CourierHttp({
      name: 'Test',
      baseUrl: 'https://api.test',
      http: fetchFn as never,
      retries: 2,
    });
    const error = await http.call('/track').catch((e) => e);
    expect(error).toBeInstanceOf(CourierApiError);
    expect(error.retryable).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('never repeats a POST that is not marked idempotent', async () => {
    const fetchFn = jest.fn(async () => reply(500, 'oops'));
    const http = new CourierHttp({
      name: 'Test',
      baseUrl: 'https://api.test',
      http: fetchFn as never,
    });
    await expect(http.call('/create', { body: {} })).rejects.toThrow('Test answered HTTP 500');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('reports 401 as a credentials problem and 4xx as not retryable', async () => {
    const http401 = new CourierHttp({
      name: 'Test',
      baseUrl: 'x',
      http: (async () => reply(401, '')) as never,
    });
    await expect(http401.call('/a')).rejects.toThrow('rejected the credentials');
    const http400 = new CourierHttp({
      name: 'Test',
      baseUrl: 'x',
      http: (async () => reply(400, 'bad pin')) as never,
    });
    const error = await http400.call('/a', { body: {} }).catch((e) => e);
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('bad pin');
  });

  it('turns network failures into retryable errors', async () => {
    const http = new CourierHttp({
      name: 'Test',
      baseUrl: 'x',
      retries: 0,
      http: (async () => {
        throw new Error('ECONNRESET');
      }) as never,
    });
    const error = await http.call('/a').catch((e) => e);
    expect(error).toMatchObject({ retryable: true, message: 'Test is not reachable: ECONNRESET' });
  });
});

describe('helpers', () => {
  it('redacts secrets', () => {
    expect(redact('{"token":"abc123","x":1} Authorization: Bearer zzz.yyy password=hunter2')).toBe(
      '{"token":"***","x":1} Authorization: Bearer *** password=***',
    );
  });

  it('formats form bodies, rupees and IST timestamps', () => {
    expect(formBody({ a: 'x y', b: 2, c: undefined, d: null })).toBe('a=x%20y&b=2');
    expect(rupees(149950)).toBe(1499.5);
    expect(istToIso('2026-12-18 10:30:00')).toBe('2026-12-18T05:00:00.000Z');
    expect(istToIso('18-12-2026 10:30')).toBe('2026-12-18T05:00:00.000Z');
    expect(istToIso('2026-12-18T10:30:00Z')).toBe('2026-12-18T10:30:00.000Z');
    expect(istToIso('2026-12-20')).toBe('2026-12-19T18:30:00.000Z');
  });

  it('reads simple XML', () => {
    const xml = '<A><Status>Delivered</Status><Status><![CDATA[In transit]]></Status></A>';
    expect(xmlValues(xml, 'Status')).toEqual(['Delivered', 'In transit']);
    expect(xmlValue(xml, 'Missing')).toBeNull();
  });
});
