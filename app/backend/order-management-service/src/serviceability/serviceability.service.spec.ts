import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Pincode } from '../master-data/entities/pincode.entity';
import { ServiceabilityOverride } from './entities/serviceability-override.entity';
import { Serviceability } from './entities/serviceability.entity';
import { ServiceabilityService } from './serviceability.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const ACC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const accountRows = [
  {
    id: ACC_A,
    label: 'Bluedart Air',
    provider: 'bluedart',
    status: 'active',
    modes: ['air'],
    max_weight_g: null,
    max_cod_paise: '5000000',
  },
  {
    id: ACC_B,
    label: 'Delhivery Surface',
    provider: 'delhivery',
    status: 'active',
    modes: ['surface'],
    max_weight_g: 20000,
    max_cod_paise: null,
  },
];

function setup(
  options: {
    coverage?: Partial<Serviceability>[];
    overrides?: Partial<ServiceabilityOverride>[];
  } = {},
) {
  const sql: { text: string; params: unknown[] }[] = [];
  const queryImpl = jest.fn(async (text: string, params: unknown[]) => {
    sql.push({ text: text.replace(/\s+/g, ' ').trim(), params });
    if (text.includes('WITH known')) return [{ known: 169, zero: 20, one: 49, many: 100 }];
    if (text.includes('LEFT JOIN "serviceability"'))
      return [{ id: ACC_A, label: 'Bluedart Air', pincodes: '120', cod: 100 }];
    if (text.includes('"id" = $2')) return params[1] === ACC_A ? [accountRows[0]] : [];
    return accountRows;
  });
  const overrideWheres: [string, Record<string, unknown> | undefined][] = [];
  const overrideBuilder: Record<string, jest.Mock> = {
    where: jest.fn(
      (w: string, p?: Record<string, unknown>) => (overrideWheres.push([w, p]), overrideBuilder),
    ),
    andWhere: jest.fn(
      (w: string, p?: Record<string, unknown>) => (overrideWheres.push([w, p]), overrideBuilder),
    ),
    getMany: jest.fn(async () => options.overrides ?? []),
  };
  const managerQuery = jest.fn(async (_text: string, params: unknown[]) =>
    (params[2] as string[]).map((_, i) => ({ inserted: i % 2 === 0 })),
  );
  const rows = {
    query: queryImpl,
    find: jest.fn(async () => options.coverage ?? []),
    manager: {
      transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn({ query: managerQuery })),
    },
  } as unknown as Repository<Serviceability>;
  const overrides = {
    createQueryBuilder: jest.fn(() => overrideBuilder),
    delete: jest.fn(async () => ({ affected: 0 })),
  } as unknown as Repository<ServiceabilityOverride>;
  const pincodes = {
    findOne: jest.fn(async () => ({
      pincode: '781001',
      city: 'Guwahati',
      state: 'Assam',
      zone: 'north_east',
    })),
  } as unknown as Repository<Pincode>;
  const service = new ServiceabilityService(rows, overrides, pincodes);
  return { service, sql, rows, overrides, overrideWheres, managerQuery };
}

describe('ServiceabilityService.check', () => {
  it('answers every account of the tenant, scoped by organisation and pincode', async () => {
    const { service, sql, rows, overrideWheres } = setup({
      coverage: [
        {
          courierAccountId: ACC_A,
          mode: 'air',
          cod: true,
          prepaid: true,
          reverse: false,
          tatDays: 2,
        },
      ],
    });
    const result = await service.check(ORG, {
      pincode: '781 001',
      paymentMode: 'cod',
      codAmountPaise: 100_000,
    });
    expect(rows.find).toHaveBeenCalledWith({ where: { organisationId: ORG, pincode: '781001' } });
    expect(sql[0].params).toEqual([ORG]);
    expect(sql[0].text).toContain('WHERE "organisation_id" = $1');
    expect(overrideWheres[0]).toEqual([
      'o.organisation_id = :organisationId',
      { organisationId: ORG },
    ]);
    expect(result.get(ACC_A)).toMatchObject({ serviceable: true, tatDays: 2 });
    expect(result.get(ACC_B)).toMatchObject({
      serviceable: false,
      reason: 'No coverage data for this pincode',
    });
  });

  it('applies overrides and account limits loaded from courier_accounts', async () => {
    const { service } = setup({
      coverage: [
        {
          courierAccountId: ACC_A,
          mode: 'air',
          cod: true,
          prepaid: true,
          reverse: false,
          tatDays: 2,
        },
        {
          courierAccountId: ACC_B,
          mode: 'surface',
          cod: true,
          prepaid: true,
          reverse: false,
          tatDays: 5,
        },
      ],
      overrides: [{ courierAccountId: ACC_B, action: 'block', reason: 'Repeated RTO' }],
    });
    const result = await service.check(ORG, {
      pincode: '781001',
      paymentMode: 'cod',
      codAmountPaise: 6_000_000,
    });
    expect(result.get(ACC_A)?.reason).toBe("COD amount is above this account's limit of ₹50,000");
    expect(result.get(ACC_B)?.reason).toBe('Blocked for this pincode: Repeated RTO');
  });

  it('rejects a malformed pincode', async () => {
    await expect(
      setup().service.check(ORG, { pincode: '0110', paymentMode: 'prepaid' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ServiceabilityService.lookup', () => {
  it('lists serviceable couriers first with the pincode place', async () => {
    const { service } = setup({
      coverage: [
        {
          courierAccountId: ACC_B,
          mode: 'surface',
          cod: false,
          prepaid: true,
          reverse: false,
          tatDays: 6,
        },
      ],
    });
    const result = await service.lookup(ORG, { pincode: '781001', cod: false });
    expect(result.location).toEqual({ city: 'Guwahati', state: 'Assam', zone: 'north_east' });
    expect(result.couriers.map((c) => [c.label, c.serviceable])).toEqual([
      ['Delhivery Surface', true],
      ['Bluedart Air', false],
    ]);
  });
});

describe('ServiceabilityService.coverage', () => {
  it('reports zero / one / many and per-account counts for the tenant only', async () => {
    const { service, sql } = setup();
    expect(await service.coverage(ORG)).toEqual({
      pincodesKnown: 169,
      servedByZero: 20,
      servedByOne: 49,
      servedByMany: 100,
      byAccount: [{ courierAccountId: ACC_A, label: 'Bluedart Air', pincodes: 120, cod: 100 }],
    });
    for (const statement of sql) expect(statement.params).toEqual([ORG]);
    expect(sql[0].text).toContain(
      'SELECT "pincode" FROM "pincodes" UNION SELECT "pincode" FROM "serviceability" WHERE "organisation_id" = $1',
    );
    expect(sql[1].text).toContain('WHERE a."organisation_id" = $1');
  });
});

describe('ServiceabilityService.importCsv', () => {
  const file = (text: string) => ({
    originalname: 'x.csv',
    size: text.length,
    buffer: Buffer.from(text),
  });

  it('upserts valid rows for the tenant account and counts inserts vs updates', async () => {
    const { service, managerQuery } = setup();
    const result = await service.importCsv(
      ORG,
      ACC_A,
      file(
        'pincode,mode,cod,prepaid,reverse,tat_days\n110001,air,y,y,n,2\n400001,air,n,y,n,3\n560001,air,y,y,y,2\nbad,air,y,y,n,2',
      ),
    );
    expect(result).toMatchObject({ imported: 2, updated: 1, failed: 1 });
    expect(result.errors[0]).toMatchObject({ row: 5, field: 'pincode' });
    const params = managerQuery.mock.calls[0][1] as unknown[];
    expect(params.slice(0, 3)).toEqual([ORG, ACC_A, ['110001', '400001', '560001']]);
    expect(params[8]).toBe('file');
  });

  it("refuses another tenant's account", async () => {
    await expect(
      setup().service.importCsv(ORG, ACC_B, file('pincode,mode,cod,prepaid\n110001,surface,y,y')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('needs a file', async () => {
    await expect(setup().service.importCsv(ORG, ACC_A, undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('ServiceabilityService overrides and sync', () => {
  it('deletes only within the tenant', async () => {
    const { service, overrides } = setup();
    await expect(service.deleteOverride(ORG, ACC_A)).rejects.toBeInstanceOf(NotFoundException);
    expect(overrides.delete).toHaveBeenCalledWith({ id: ACC_A, organisationId: ORG });
  });

  it('answers sync with not_available until connectors exist', async () => {
    expect(await setup().service.syncServiceability(ORG, ACC_A)).toEqual({
      status: 'not_available',
      message:
        "Automatic sync is not available yet for Bluedart Air. Upload the courier's serviceability file instead.",
    });
  });
});
