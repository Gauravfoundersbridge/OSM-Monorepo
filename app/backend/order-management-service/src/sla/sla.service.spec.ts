import { DataSource, EntityManager, Repository } from 'typeorm';
import { Location } from '../master-data/entities/location.entity';
import { Order } from '../orders/entities/order.entity';
import { RateCardsService } from '../rate-cards/rate-cards.service';
import { DEFAULT_ORDER_SETTINGS } from '../settings/order-settings.defaults';
import { OrderSettingsService } from '../settings/order-settings.service';
import { LocationCutoff, SlaBreach, SlaDefinition } from './entities/sla.entities';
import { SlaService } from './sla.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const ist = (s: string) => new Date(`${s}+05:30`);

function setup(order: Partial<Order>, confirmedAt: Date | null) {
  const location = {
    id: 'loc-1',
    organisationId: ORG,
    pincode: '110001',
    timezone: 'Asia/Kolkata',
    businessHours: {
      mon: ['09:00', '19:00'],
      tue: ['09:00', '19:00'],
      wed: ['09:00', '19:00'],
      thu: ['09:00', '19:00'],
      fri: ['09:00', '19:00'],
      sat: ['09:00', '19:00'],
      sun: null,
    },
    holidays: [],
    priority: 100,
  } as unknown as Location;
  const definitions = [
    {
      organisationId: ORG,
      channel: null,
      locationId: null,
      kind: 'confirm',
      hours: 24,
      businessHoursOnly: true,
    },
    {
      organisationId: ORG,
      channel: 'amazon',
      locationId: null,
      kind: 'confirm',
      hours: 2,
      businessHoursOnly: true,
    },
    {
      organisationId: ORG,
      channel: null,
      locationId: null,
      kind: 'ship',
      hours: 48,
      businessHoursOnly: true,
    },
  ] as SlaDefinition[];
  const cutoffs = [
    {
      organisationId: ORG,
      locationId: 'loc-1',
      courierAccountId: null,
      cutoffTime: '14:00',
      days: [1, 2, 3, 4, 5, 6],
    },
  ] as LocationCutoff[];
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    void _params;
    if (sql.includes('MIN(changed_at)')) return [{ at: confirmedAt }];
    if (sql.includes('to_regclass')) return [{ t: null }];
    return [];
  });
  const manager = {
    findOne: jest.fn(async (entity: unknown) =>
      entity === Order
        ? { organisationId: ORG, id: 'o1', shipFromLocationId: 'loc-1', ...order }
        : location,
    ),
    find: jest.fn(async (entity: unknown) =>
      entity === SlaDefinition ? definitions : entity === LocationCutoff ? cutoffs : [],
    ),
    query,
  };
  const settings = { get: jest.fn(async () => DEFAULT_ORDER_SETTINGS) };
  const service = new SlaService(
    {} as DataSource,
    settings as unknown as OrderSettingsService,
    { findEffective: jest.fn(async () => new Map()) } as unknown as RateCardsService,
    {} as Repository<SlaBreach>,
  );
  const update = () =>
    query.mock.calls.find(([sql]) =>
      (sql as string).startsWith('UPDATE orders'),
    )?.[1] as unknown as unknown[];
  return { service, manager: manager as unknown as EntityManager, update };
}

describe('SlaService.stampOrder', () => {
  it('stamps process_by from the most specific confirm definition on create', async () => {
    const { service, manager, update } = setup(
      { status: 'received', channel: 'amazon', orderDate: ist('2026-12-14T10:00:00') },
      null,
    );
    const stamp = await service.stampOrder(manager, 'o1');
    expect(stamp?.processBy).toEqual(ist('2026-12-14T12:00:00'));
    expect(stamp?.shipBy).toBeNull();
    expect(update()).toEqual(['o1', ist('2026-12-14T12:00:00'), null, null]);
  });

  it('stamps ship_by from the cut-off and the promise from the TAT fallback on confirm', async () => {
    const { service, manager } = setup(
      {
        status: 'confirmed',
        channel: 'manual',
        orderDate: ist('2026-12-14T08:00:00'),
        shippingAddress: { pincode: '400001' } as Order['shippingAddress'],
      },
      ist('2026-12-14T10:00:00'),
    );
    const stamp = await service.stampOrder(manager, 'o1');
    // Confirm: Monday 08:00 + 24 business h → Wednesday 13:00.
    // Ship: Monday 10:00 + 48 business h → Friday 18:00; latest 14:00 cut-off before → Friday.
    expect(stamp?.processBy).toEqual(ist('2026-12-16T13:00:00'));
    expect(stamp?.shipBy).toEqual(ist('2026-12-18T14:00:00'));
    // No courier and no rate card: settings defaultTatDays (5).
    expect(stamp?.promiseDate).toBe('2026-12-23');
  });

  it('leaves cancelled orders alone', async () => {
    const { service, manager, update } = setup({ status: 'cancelled' }, null);
    expect(await service.stampOrder(manager, 'o1')).toBeNull();
    expect(update()).toBeUndefined();
  });
});
