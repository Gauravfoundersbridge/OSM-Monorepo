import { EntityManager } from 'typeorm';
import { rtoTatDays } from './rto-sync';

const managerWith = (settings: unknown) =>
  ({ query: jest.fn(async () => (settings ? [{ settings }] : [])) }) as unknown as EntityManager;

describe('rtoTatDays', () => {
  it('uses the per-courier RTO TAT first', async () => {
    const m = managerWith({ rto: { rtoTatDaysByProvider: { delhivery: 9 } } });
    expect(await rtoTatDays(m, 'org', { courierCode: 'delhivery', tatDays: 4 })).toBe(9);
  });

  it('falls back to the shipment TAT, then the default', async () => {
    const m = managerWith(null);
    expect(await rtoTatDays(m, 'org', { courierCode: 'bluedart', tatDays: 4 })).toBe(4);
    expect(await rtoTatDays(m, 'org', { courierCode: 'bluedart', tatDays: null })).toBe(7);
  });
});
