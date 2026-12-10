import { PATH_METADATA } from '@nestjs/common/constants';
import { AllocationRulesController } from './allocation-rules.controller';

describe('AllocationRulesController', () => {
  it('serves /v1/couriers/rules, /v1/allocation-rules', () => {
    expect([Reflect.getMetadata(PATH_METADATA, AllocationRulesController)].flat()).toEqual([
      'couriers/rules',
      'allocation-rules',
    ]);
  });

  it('returns an empty tenant-scoped page until the allocation-rules tables exist', () => {
    expect(new AllocationRulesController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
