import { channelTone, isNotFound, missingCredentials, scoreLabel, sellableQty } from './helpers';
import { dashboardHref } from '../dashboard/api';
import { webhookUrlError } from '../developer/api';

describe('channel helpers', () => {
  it('sellable = available − buffer, floored at 0, capped by max push (§8.3)', () => {
    expect(sellableQty(10, 3)).toBe(7);
    expect(sellableQty(2, 5)).toBe(0);
    expect(sellableQty(100, 0, 25)).toBe(25);
    expect(sellableQty(10, 2, null)).toBe(8);
    expect(sellableQty(10, -4)).toBe(10);
  });

  it('tones connections by status and health', () => {
    expect(channelTone('active', 'ok')).toBe('green');
    expect(channelTone('active', 'degraded')).toBe('amber');
    expect(channelTone('paused')).toBe('amber');
    expect(channelTone('error')).toBe('red');
    expect(channelTone('active', 'down')).toBe('red');
  });

  it('lists missing credential fields per provider', () => {
    expect(missingCredentials('shopify', { shopDomain: 'x.myshopify.com' })).toEqual([
      'Admin API access token',
      'Webhook signing secret',
    ]);
    expect(missingCredentials('myntra', {})).toEqual([]);
    expect(missingCredentials('sandbox', {})).toEqual([]);
  });

  it('formats suggestion scores given as 0–1 or 0–100', () => {
    expect(scoreLabel(0.92)).toBe('92%');
    expect(scoreLabel(85)).toBe('85%');
    expect(scoreLabel(-1)).toBe('0%');
  });

  it('detects a missing endpoint', () => {
    expect(isNotFound({ response: { status: 404 } })).toBe(true);
    expect(isNotFound({ response: { status: 500 } })).toBe(false);
    expect(isNotFound(null)).toBe(false);
  });
});

describe('dashboard links', () => {
  it('normalises API links into the /orders section', () => {
    expect(dashboardHref('/orders/all?tab=exceptions')).toBe('/orders/all?tab=exceptions');
    expect(dashboardHref('/oms/ndr?age=24h')).toBe('/orders/ndr?age=24h');
    expect(dashboardHref('returns?status=requested')).toBe('/orders/returns?status=requested');
    expect(dashboardHref(null)).toBeNull();
  });
});

describe('webhook url', () => {
  it('requires https except on localhost', () => {
    expect(webhookUrlError('https://erp.example.com/hook')).toBeNull();
    expect(webhookUrlError('http://localhost:4000/hook')).toBeNull();
    expect(webhookUrlError('http://erp.example.com/hook')).toBe('Webhooks must use https.');
    expect(webhookUrlError('not a url')).toMatch(/full URL/);
  });
});
