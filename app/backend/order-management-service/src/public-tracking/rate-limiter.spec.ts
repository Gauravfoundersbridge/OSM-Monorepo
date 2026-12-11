import { isPublicPath } from '../clients/service-auth.guard';
import { FixedWindowLimiter } from './rate-limiter';

describe('FixedWindowLimiter', () => {
  it('allows 60 per minute per IP, then asks to wait, and resets', () => {
    const limiter = new FixedWindowLimiter(60, 60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 60; i++) expect(limiter.take('1.1.1.1', t0 + i)).toBe(0);
    expect(limiter.take('1.1.1.1', t0 + 100)).toBe(60);
    expect(limiter.take('2.2.2.2', t0 + 100)).toBe(0);
    expect(limiter.take('1.1.1.1', t0 + 60_000)).toBe(0);
  });
});

describe('public paths', () => {
  it('lets the tracking page and courier webhooks through without login', () => {
    expect(isPublicPath('/v1/public/track/demo/123')).toBe(true);
    expect(isPublicPath('/v1/webhooks/in/delhivery/abc')).toBe(true);
    expect(isPublicPath('/v1/shipments')).toBe(false);
    expect(isPublicPath('/v1/public/other')).toBe(false);
  });
});
