import { PATH_METADATA } from '@nestjs/common/constants';
import { RateCardsController } from './rate-cards.controller';
import { RateCardsService } from './rate-cards.service';

const ORG = '11111111-1111-4111-8111-111111111111';

describe('RateCardsController', () => {
  it('serves /v1/couriers/rate-cards, /v1/rate-cards', () => {
    expect([Reflect.getMetadata(PATH_METADATA, RateCardsController)].flat()).toEqual([
      'couriers/rate-cards',
      'rate-cards',
    ]);
  });

  it('passes the tenant and filters to the service', async () => {
    const service = {
      list: jest.fn(async () => ({ items: [], nextCursor: null, total: 0, facets: {} })),
    } as unknown as RateCardsService;
    await new RateCardsController(service).list(ORG, { status: 'active' });
    expect(service.list).toHaveBeenCalledWith(ORG, { status: 'active' });
  });
});
