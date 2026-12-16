import { PATH_METADATA } from '@nestjs/common/constants';
import { CourierAccountsService } from './courier-accounts.service';
import { CouriersController } from './couriers.controller';

const ORG = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

describe('CouriersController', () => {
  it('serves /v1/couriers, /v1/courier-accounts', () => {
    expect([Reflect.getMetadata(PATH_METADATA, CouriersController)].flat()).toEqual([
      'couriers',
      'courier-accounts',
    ]);
  });

  it('only routes UUIDs to :id, so /couriers/rate-cards is never captured', () => {
    const path = Reflect.getMetadata(PATH_METADATA, CouriersController.prototype.get) as string;
    const pattern = /^:id\((.+)\)$/.exec(path)?.[1] as string;
    expect(new RegExp(`^${pattern}$`).test(ID)).toBe(true);
    expect(new RegExp(`^${pattern}$`).test('rate-cards')).toBe(false);
  });

  it('lists tenant-scoped accounts and requires a version on PATCH', async () => {
    const service = {
      list: jest.fn(async () => ({ items: [], nextCursor: null, total: 0, facets: {} })),
      update: jest.fn(async () => ({})),
    } as unknown as CourierAccountsService;
    const controller = new CouriersController(service);
    await controller.list(ORG, {});
    expect(service.list).toHaveBeenCalledWith(ORG, {});
    expect(() => controller.update(ORG, ID, undefined, {}, {} as never)).toThrow(
      /Send the version/,
    );
    await controller.update(ORG, ID, '"3"', { label: 'X' }, {} as never);
    expect(service.update).toHaveBeenCalledWith(ORG, ID, { label: 'X' }, 3, {});
  });
});
