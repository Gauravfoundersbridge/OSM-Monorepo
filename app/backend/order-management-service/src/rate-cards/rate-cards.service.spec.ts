import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CourierAccountsService } from '../couriers/courier-accounts.service';
import { InMemoryRepository } from '../couriers/testing/in-memory-repository';
import { RateCard, RateCardSlab, ZoneRuleRow } from './rate-card.entity';
import { RateCardsService } from './rate-cards.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const OTHER = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

type R = Record<string, unknown>;

function setup() {
  const registry = new Map<unknown, InMemoryRepository<R>>();
  const cards = new InMemoryRepository<R>({}, registry);
  const slabs = new InMemoryRepository<R>({}, registry);
  const rules = new InMemoryRepository<R>({}, registry);
  registry.set(RateCard, cards);
  registry.set(RateCardSlab, slabs);
  registry.set(ZoneRuleRow, rules);
  const accounts = {
    findAccount: jest.fn(async (org: string, id: string) => {
      if (org !== ORG || ![ACCOUNT, ACCOUNT_2].includes(id))
        throw new NotFoundException('Courier account not found.');
      return { id, organisationId: org, volumetricDivisor: 4000 } as CourierAccount;
    }),
  } as unknown as CourierAccountsService;
  const service = new RateCardsService(
    cards as unknown as Repository<RateCard>,
    slabs as unknown as Repository<RateCardSlab>,
    rules as unknown as Repository<ZoneRuleRow>,
    accounts,
  );
  return { service, cards, slabs, rules };
}

const grid = (zones = ['A', 'B', 'C', 'D', 'E']) =>
  zones.map((zone) => ({
    mode: 'surface',
    zone,
    slabFromG: 0,
    slabToG: 500,
    chargePaise: 3000,
    additionalPerG: 500,
    additionalChargePaise: 2500,
    tatDays: 3,
  }));

describe('RateCardsService', () => {
  it('creates drafts with the next version per account and the account divisor', async () => {
    const { service } = setup();
    const first = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'FY27',
      effectiveFrom: '2026-12-01',
    });
    const second = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'FY27 rev',
      effectiveFrom: '2027-01-01',
    });
    const other = await service.create(ORG, {
      courierAccountId: ACCOUNT_2,
      name: 'X',
      effectiveFrom: '2026-12-01',
    });
    expect([first.version, second.version, other.version]).toEqual([1, 2, 1]);
    expect(first).toMatchObject({ status: 'draft', volumetricDivisor: 4000, gstPct: 18 });
    await expect(
      service.create(OTHER, { courierAccountId: ACCOUNT, name: 'X', effectiveFrom: '2026-12-01' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates the slab grid and refuses stale versions', async () => {
    const { service } = setup();
    const card = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'FY27',
      effectiveFrom: '2026-12-01',
    });
    await expect(
      service.replaceSlabs(
        ORG,
        card.id,
        [{ ...grid(['A'])[0] }, { ...grid(['A'])[0], slabFromG: 300, slabToG: 800 }],
        undefined,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.replaceSlabs(ORG, card.id, grid(['Z']), undefined)).rejects.toThrow(
      /not standard zones/,
    );
    const saved = await service.replaceSlabs(ORG, card.id, grid(), 1);
    expect(saved.slabs).toHaveLength(5);
    expect(saved.rowVersion).toBe(2);
    await expect(service.update(ORG, card.id, { name: 'late' }, 1)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('activating archives the previous active card and closes its effective_to', async () => {
    const { service, cards } = setup();
    const v1 = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'v1',
      effectiveFrom: '2026-10-01',
    });
    await service.replaceSlabs(ORG, v1.id, grid(), undefined);
    await expect(
      service.activate(
        ORG,
        (
          await service.create(ORG, {
            courierAccountId: ACCOUNT,
            name: 'e',
            effectiveFrom: '2026-10-01',
          })
        ).id,
      ),
    ).rejects.toThrow(/Add weight slabs/);
    expect((await service.activate(ORG, v1.id)).status).toBe('active');

    const v3 = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'v3',
      effectiveFrom: '2026-12-15',
    });
    await service.replaceSlabs(ORG, v3.id, grid(), undefined);
    await service.activate(ORG, v3.id);
    const active = cards.rows.filter((c) => c.status === 'active');
    expect(active.map((c) => c.id)).toEqual([v3.id]);
    expect(cards.rows.find((c) => c.id === v1.id)).toMatchObject({
      status: 'archived',
      effectiveTo: '2026-12-14',
    });
    await expect(service.update(ORG, v3.id, { name: 'edit' }, undefined)).rejects.toThrow(
      /active and cannot be changed/,
    );
    await expect(service.activate(ORG, v1.id)).rejects.toBeInstanceOf(ConflictException);
  });

  it('prices from the archived card until a future-dated card starts', async () => {
    const { service } = setup();
    const v1 = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'v1',
      effectiveFrom: '2026-10-01',
    });
    await service.replaceSlabs(ORG, v1.id, grid(), undefined);
    await service.activate(ORG, v1.id);
    const v2 = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'v2',
      effectiveFrom: '2027-01-01',
    });
    await service.replaceSlabs(ORG, v2.id, grid(), undefined);
    await service.activate(ORG, v2.id);
    expect((await service.findEffective(ORG, [ACCOUNT], '2026-12-20')).get(ACCOUNT)?.card.id).toBe(
      v1.id,
    );
    expect((await service.findEffective(ORG, [ACCOUNT], '2027-01-01')).get(ACCOUNT)?.card.id).toBe(
      v2.id,
    );
    expect((await service.findEffective(OTHER, [ACCOUNT], '2027-01-01')).size).toBe(0);
  });

  it('clones terms, slabs and zone rules into a new draft', async () => {
    const { service } = setup();
    const source = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'Custom',
      effectiveFrom: '2026-10-01',
      zoneScheme: 'custom',
      fuelSurchargePct: 12.5,
    });
    await service.replaceSlabs(ORG, source.id, grid(['LOCAL', 'ROI']), undefined);
    await service.replaceZones(
      ORG,
      source.id,
      [{ zone: 'LOCAL', kind: 'pincode_list', params: { pincodes: ['110'] } }],
      undefined,
    );
    await service.activate(ORG, source.id);
    const copy = await service.clone(ORG, source.id, { courierAccountId: ACCOUNT_2 });
    expect(copy).toMatchObject({
      status: 'draft',
      version: 1,
      courierAccountId: ACCOUNT_2,
      fuelSurchargePct: 12.5,
      zoneScheme: 'custom',
      effectiveTo: null,
    });
    expect(copy.id).not.toBe(source.id);
    expect(copy.slabs).toHaveLength(2);
    expect(copy.zoneRules).toEqual([
      { zone: 'LOCAL', kind: 'pincode_list', priority: 1, params: { pincodes: ['110'] } },
    ]);
  });

  it('refuses zone rules on standard cards and bad pincode lists', async () => {
    const { service } = setup();
    const card = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'S',
      effectiveFrom: '2026-10-01',
    });
    await expect(
      service.replaceZones(ORG, card.id, [{ zone: 'A', kind: 'same_city' }], undefined),
    ).rejects.toThrow(/standard zones/);
    await service.update(ORG, card.id, { zoneScheme: 'custom' }, undefined);
    await expect(
      service.replaceZones(
        ORG,
        card.id,
        [{ zone: 'L', kind: 'pincode_list', params: { pincodes: ['01'] } }],
        undefined,
      ),
    ).rejects.toThrow(/pincode list/);
  });

  it('imports a CSV, writing nothing when a row is wrong', async () => {
    const { service, slabs } = setup();
    const card = await service.create(ORG, {
      courierAccountId: ACCOUNT,
      name: 'S',
      effectiveFrom: '2026-10-01',
    });
    const file = (text: string) => ({ buffer: Buffer.from(text), size: text.length });
    const header =
      'mode,zone,slab_from_g,slab_to_g,charge,additional_per_g,additional_charge,tat_days\n';
    const bad = await service.importCsv(
      ORG,
      card.id,
      file(`${header}surface,A,0,500,abc,500,25,2\n`),
    );
    expect(bad.imported).toBe(0);
    expect(bad.errors).toEqual([expect.objectContaining({ row: 2, field: 'charge' })]);
    expect(slabs.rows).toHaveLength(0);
    const overlap = await service.importCsv(
      ORG,
      card.id,
      file(`${header}surface,A,0,500,30,500,25,2\nsurface,A,400,1000,40,500,25,2\n`),
    );
    expect(overlap.imported).toBe(0);
    expect(overlap.errors[0]).toMatchObject({ row: 0, field: null });
    const ok = await service.importCsv(
      ORG,
      card.id,
      file(`${header}surface,A,0,500,30.50,500,25,2\n`),
    );
    expect(ok).toEqual({ imported: 1, errors: [] });
    expect(slabs.rows[0]).toMatchObject({
      chargePaise: 3050,
      additionalChargePaise: 2500,
      organisationId: ORG,
    });
    await expect(service.importCsv(ORG, card.id, undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
