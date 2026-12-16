import { isOverdue } from '../manifests/manifests.service';
import { tabWhere } from '../pickups/pickups.service';
import { TAB_STATUSES, tabCounts } from './shipment-tabs';
import { volumetricWeightG, weightVariance } from './shipment-views';
import { SHIPMENT_STATUSES } from '@oms/oms-domain';

describe('shipment tabs (§6.2)', () => {
  it('maps every status to exactly one tab', () => {
    const covered = Object.values(TAB_STATUSES).flat();
    expect([...covered].sort()).toEqual([...SHIPMENT_STATUSES].sort());
  });

  it('folds status counts into tab counts', () => {
    expect(
      tabCounts({
        created: 2,
        label_generated: 3,
        picked_up: 1,
        in_transit: 4,
        rto_initiated: 1,
        rto_in_transit: 2,
        lost: 1,
        damaged: 1,
      }),
    ).toMatchObject({
      all: 15,
      label_pending: 2,
      pickup_pending: 3,
      in_transit: 5,
      rto_in_transit: 3,
      lost_damaged: 2,
      delivered: 0,
    });
  });
});

describe('weights', () => {
  it('computes volumetric weight with the courier divisor', () => {
    // 20 × 15 × 10 cm / 5000 = 0.6 kg
    expect(volumetricWeightG(200, 150, 100, 5000)).toBe(600);
  });
  it('flags packed weight more than 10 % off', () => {
    expect(weightVariance(1000, 1100)).toBe(false);
    expect(weightVariance(1000, 1101)).toBe(true);
    expect(weightVariance(1000, null)).toBe(false);
  });
});

describe('manifest overdue (§6.4)', () => {
  const closedAt = new Date('2026-12-11T10:00:00Z');
  it('is overdue 4 hours after closing without a pickup scan', () => {
    expect(isOverdue({ status: 'closed', closedAt }, new Date('2026-12-11T13:59:00Z'))).toBe(false);
    expect(isOverdue({ status: 'closed', closedAt }, new Date('2026-12-11T14:01:00Z'))).toBe(true);
    expect(isOverdue({ status: 'picked_up', closedAt }, new Date('2026-12-12T00:00:00Z'))).toBe(
      false,
    );
  });
});

describe('pickup tabs', () => {
  it('filters by date for today and upcoming', () => {
    expect(tabWhere('today', '2026-12-11')).toEqual({
      sql: 'p.pickup_date = :today',
      params: { today: '2026-12-11' },
    });
    expect(tabWhere('all', '2026-12-11')).toBeNull();
    expect(tabWhere('missed', '2026-12-11')?.sql).toContain('missed');
  });
});
