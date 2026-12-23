import {
  checkWebhookUrl,
  matchesEventType,
  signWebhook,
  verifyWebhook,
  WEBHOOK_MAX_ATTEMPTS,
  webhookBackoffSeconds,
} from './signing';
import { WebhooksService } from './webhooks.service';

describe('webhook signing', () => {
  it('signs timestamp + body and verifies within tolerance', () => {
    const header = signWebhook('s3cret', '{"a":1}', 1_000);
    expect(header).toMatch(/^t=1000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhook('s3cret', '{"a":1}', header, 1_100)).toBe(true);
    expect(verifyWebhook('other', '{"a":1}', header, 1_100)).toBe(false);
    expect(verifyWebhook('s3cret', '{"a":2}', header, 1_100)).toBe(false);
    expect(verifyWebhook('s3cret', '{"a":1}', header, 2_000)).toBe(false);
  });

  it('backoff doubles from 30 s, capped at 6 h, 8 attempts', () => {
    expect([1, 2, 3, 4].map(webhookBackoffSeconds)).toEqual([30, 60, 120, 240]);
    expect(webhookBackoffSeconds(20)).toBe(6 * 3600);
    expect(WEBHOOK_MAX_ATTEMPTS).toBe(8);
  });

  it('matches exact, prefix and catch-all patterns', () => {
    expect(matchesEventType(['oms.order.created'], 'oms.order.created')).toBe(true);
    expect(matchesEventType(['oms.shipment.*'], 'oms.shipment.delivered')).toBe(true);
    expect(matchesEventType(['oms.shipment.*'], 'oms.order.created')).toBe(false);
    expect(matchesEventType(['*'], 'anything')).toBe(true);
  });

  it('URL rules: production needs public https', () => {
    expect(checkWebhookUrl('http://localhost:9999/x', false)).toBeNull();
    expect(checkWebhookUrl('ftp://x', false)).toMatch(/http/);
    expect(checkWebhookUrl('https://u:p@example.com', false)).toMatch(/credentials/);
    expect(checkWebhookUrl('http://example.com', true)).toMatch(/https/);
    expect(checkWebhookUrl('https://10.0.0.5/h', true)).toMatch(/public/);
    expect(checkWebhookUrl('https://hooks.example.com/oms', true)).toBeNull();
  });
});

describe('WebhooksService delivery attempts', () => {
  const make = (attempt: number, post: () => Promise<{ status: number; body: string }>) => {
    const delivery = {
      id: 'd1',
      subscriptionId: 's1',
      eventId: 'e1',
      eventType: 'oms.order.created',
      payload: { id: 'e1' },
      attempt,
      status: 'pending',
    };
    const deliveries = {
      findOne: jest.fn(async () => delivery),
      update: jest.fn(),
    };
    const qb = {
      addSelect: () => qb,
      where: () => qb,
      getOne: async () => ({ id: 's1', organisationId: 'o', url: 'http://x', secretEnc: 'enc' }),
    };
    const subs = { createQueryBuilder: () => qb };
    const ds = { query: jest.fn() };
    const cipher = { decrypt: () => ({ secret: 'k' }) };
    const service = new WebhooksService(
      ds as never,
      subs as never,
      deliveries as never,
      cipher as never,
    );
    service.post = jest.fn(post);
    return { service, deliveries, post: service.post as jest.Mock };
  };

  it('2xx marks delivered with a signed request', async () => {
    const { service, deliveries, post } = make(0, async () => ({ status: 204, body: '' }));
    await (service as unknown as { attempt(id: string): Promise<void> }).attempt('d1');
    expect(post.mock.calls[0][2]['x-oms-signature']).toMatch(/^t=\d+,v1=/);
    expect(deliveries.update.mock.calls[0][1]).toMatchObject({ status: 'delivered', attempt: 1 });
  });

  it('failure schedules a retry with backoff', async () => {
    const { service, deliveries } = make(2, async () => ({ status: 500, body: 'no' }));
    const before = Date.now();
    await (service as unknown as { attempt(id: string): Promise<void> }).attempt('d1');
    const patch = deliveries.update.mock.calls[0][1];
    expect(patch).toMatchObject({ status: 'failed', attempt: 3, responseCode: 500 });
    expect(patch.nextAttemptAt.getTime() - before).toBeGreaterThanOrEqual(119_000);
  });

  it('the eighth failure is dead', async () => {
    const { service, deliveries } = make(7, async () => {
      throw new Error('ECONNREFUSED');
    });
    await (service as unknown as { attempt(id: string): Promise<void> }).attempt('d1');
    expect(deliveries.update.mock.calls[0][1]).toMatchObject({
      status: 'dead',
      attempt: 8,
      error: 'ECONNREFUSED',
    });
  });
});

describe('friendly event names (web Developer settings)', () => {
  it('maps prefix-less names and aliases', () => {
    expect(matchesEventType(['order.created'], 'oms.order.created')).toBe(true);
    expect(matchesEventType(['shipment.status_changed'], 'oms.shipment.in_transit')).toBe(true);
    expect(matchesEventType(['ndr.raised'], 'oms.shipment.ndr_raised')).toBe(true);
    expect(matchesEventType(['invoice.issued'], 'oms.invoice.issued')).toBe(true);
    expect(matchesEventType(['order.created'], 'oms.order.confirmed')).toBe(false);
  });
});

describe('deliverDue', () => {
  it('reads ids from the [rows, count] shape of UPDATE … RETURNING', async () => {
    const ds = { query: jest.fn(async () => [[{ id: 'a' }, { id: 'b' }], 2]) };
    const service = new WebhooksService(ds as never, {} as never, {} as never, {} as never);
    const attempt = jest
      .spyOn(service as unknown as { attempt(id: string): Promise<void> }, 'attempt')
      .mockResolvedValue();
    expect(await service.deliverDue()).toBe(2);
    expect(attempt.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
  });
});
