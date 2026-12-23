import { applyScopes } from './scopes';

const qb = () => {
  const calls: [string, Record<string, unknown>][] = [];
  const b = {
    andWhere: (sql: string, params: Record<string, unknown>) => (calls.push([sql, params]), b),
  };
  return { b: b as never, calls };
};

describe('applyScopes', () => {
  it('no claims or empty lists leave the query alone', () => {
    const { b, calls } = qb();
    applyScopes(b, 'o', null);
    applyScopes(b, 'o', { locationIds: [], channelIds: [] });
    expect(calls).toEqual([]);
  });
  it('restricts by location and channel', () => {
    const { b, calls } = qb();
    applyScopes(b, 'o', { locationIds: ['l1'], channelIds: ['shopify'] });
    expect(calls).toEqual([
      ['o.ship_from_location_id IN (:...scopeLocationIds)', { scopeLocationIds: ['l1'] }],
      ['o.channel IN (:...scopeChannelIds)', { scopeChannelIds: ['shopify'] }],
    ]);
  });
  it('custom columns and skipping one', () => {
    const { b, calls } = qb();
    applyScopes(
      b,
      's',
      { locationIds: ['l1'], channelIds: ['x'] },
      { location: 'ship_from_location_id', channel: null },
    );
    expect(calls).toHaveLength(1);
  });
});
