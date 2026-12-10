import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Location } from './entities/location.entity';
import { Sku } from './entities/sku.entity';
import { MasterDataService } from './master-data.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';

/** Chainable query builder that records where clauses. */
function builder<T>(rows: T[]) {
  const wheres: string[] = [];
  const b: Record<string, jest.Mock> = {};
  for (const name of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'limit'])
    b[name] = jest.fn((clause: unknown) => {
      if (name.toLowerCase().includes('where')) wheres.push(String(clause));
      return b;
    });
  b.clone = jest.fn(() => ({ getCount: async () => rows.length }));
  b.getMany = jest.fn(async () => rows);
  return { b, wheres };
}

describe('MasterDataService', () => {
  it('lists locations for the organisation only, with filters', async () => {
    const row = { id: 'l-1', code: 'WH-1', name: 'Main', createdAt: new Date() } as Location;
    const { b, wheres } = builder([row]);
    const service = new MasterDataService(
      { createQueryBuilder: () => b } as unknown as Repository<Location>,
      {} as Repository<Sku>,
    );
    const page = await service.listLocations(ORG, { type: 'warehouse', search: 'main' });
    expect(wheres[0]).toBe('l.organisation_id = :organisationId');
    expect(b.where).toHaveBeenCalledWith('l.organisation_id = :organisationId', {
      organisationId: ORG,
    });
    expect(wheres).toContain('l.type = :type');
    expect(page).toEqual({ items: [row], nextCursor: null, total: 1, facets: {} });
  });

  it('creates a SKU in the organisation and reports a duplicate code as 409', async () => {
    const save = jest
      .fn()
      .mockImplementationOnce(async (sku: Sku) => ({ ...sku, id: 's-1' }))
      .mockRejectedValueOnce({ driverError: { code: '23505' } });
    const service = new MasterDataService(
      {} as Repository<Location>,
      {
        create: (value: Partial<Sku>) => value,
        save,
      } as unknown as Repository<Sku>,
    );
    const sku = await service.createSku(ORG, { code: 'MUG-1', title: 'Mug', mrpPaise: 34900 });
    expect(sku).toMatchObject({ id: 's-1', organisationId: ORG, code: 'MUG-1', taxRate: '0' });
    await expect(service.createSku(ORG, { code: 'MUG-1', title: 'Mug' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
