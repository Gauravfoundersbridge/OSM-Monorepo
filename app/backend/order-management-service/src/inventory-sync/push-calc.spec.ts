import { effectiveBuffer, pushExclusion, sellableQty } from './push-calc';

describe('inventory push calculation', () => {
  it('sellable = max(0, available − buffer), capped', () => {
    expect(sellableQty(10, 2, null)).toBe(8);
    expect(sellableQty(1, 5, null)).toBe(0);
    expect(sellableQty(100, 0, 25)).toBe(25);
    expect(sellableQty(10, 0, 0)).toBe(0);
    expect(sellableQty(7.9, 0, undefined)).toBe(7);
  });

  it('buffer: listing, then channel, then global', () => {
    expect(effectiveBuffer(3, 5)).toBe(3);
    expect(effectiveBuffer(null, 5)).toBe(5);
    expect(effectiveBuffer(undefined, undefined, 2)).toBe(2);
    expect(effectiveBuffer(0, 5)).toBe(0);
    expect(effectiveBuffer(-4, null)).toBe(0);
  });

  const base = {
    fulfilmentType: 'self',
    connectionStatus: 'active',
    masterSku: 'A',
    syncEnabled: true,
    inventoryPush: true,
    provider: 'shopify',
  };
  it.each([
    [{ fulfilmentType: 'fba' }, 'fba'],
    [{ fulfilmentType: 'fbf' }, 'fbf'],
    [{ connectionStatus: 'paused' }, 'paused'],
    [{ inventoryPush: false }, 'push_off'],
    [{ syncEnabled: false }, 'sync_off'],
    [{ masterSku: null }, 'unmapped'],
    [{ provider: 'myntra' }, 'no_api'],
    [{}, null],
  ])('%j → %s', (over, expected) => expect(pushExclusion({ ...base, ...over })).toBe(expected));
});
