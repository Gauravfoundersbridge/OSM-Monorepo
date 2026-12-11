import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { UpdateLocationDto } from './dto/master-data.dto';
import { Location } from './entities/location.entity';
import { Pincode } from './entities/pincode.entity';
import { MasterDataService } from './master-data.service';
import { PickupLocationsService } from './pickup-locations.service';

const ORG = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000001';

const location = (over: Partial<Location> = {}): Location =>
  ({
    id: 'loc-1',
    organisationId: ORG,
    code: 'WH-SUR-01',
    name: 'Surat fulfilment centre',
    type: 'warehouse',
    address: {
      line1: 'Sachin GIDC',
      city: 'Surat',
      state: 'Gujarat',
      pincode: '394230',
      country: 'IN',
    },
    pincode: '394230',
    gstin: null,
    isActive: true,
    isDefault: false,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    version: 3,
    ...over,
  }) as Location;

function setup(opts: {
  rows?: Location[];
  pincodes?: string[];
  accounts?: Partial<CourierAccount>[];
}) {
  const rows = opts.rows ?? [location()];
  const updates: { where: unknown; values: unknown }[] = [];
  const locations = {
    findOne: jest.fn(
      async ({ where }: { where: { id: string; organisationId: string } }) =>
        rows.find((r) => r.id === where.id && r.organisationId === where.organisationId) ?? null,
    ),
  } as unknown as Repository<Location>;
  const pincodes = {
    exists: jest.fn(async ({ where }: { where: { pincode: string } }) =>
      (opts.pincodes ?? ['394230', '302001']).includes(where.pincode),
    ),
  } as unknown as Repository<Pincode>;
  const accounts = {
    find: jest.fn(async () => opts.accounts ?? []),
  } as unknown as Repository<CourierAccount>;
  const manager = {
    update: jest.fn(async (_entity: unknown, where: unknown, values: unknown) => {
      updates.push({ where, values });
      return { affected: 1 };
    }),
  };
  const dataSource = {
    manager,
    transaction: jest.fn(async (work: (m: typeof manager) => Promise<void>) => work(manager)),
  } as unknown as DataSource;
  const service = new PickupLocationsService(
    locations,
    pincodes,
    accounts,
    {} as MasterDataService,
    dataSource,
  );
  return { service, updates };
}

describe('PickupLocationsService', () => {
  it('updates contact and default, clearing the brand’s previous default in one transaction', async () => {
    const { service, updates } = setup({});
    await service.update(ORG, 'loc-1', {
      isDefault: true,
      contactName: ' Hetal Shah ',
      contactPhone: '+91 98250 44110',
      version: 3,
    });
    expect(updates[0].values).toEqual({ isDefault: false });
    expect(updates[0].where).toMatchObject({ organisationId: ORG, isDefault: true });
    expect(updates[1].where).toEqual({ id: 'loc-1', organisationId: ORG });
    expect(updates[1].values).toMatchObject({
      isDefault: true,
      contactName: 'Hetal Shah',
      contactPhone: '+91 98250 44110',
      version: 4,
    });
  });

  it('refuses a pincode that is not in the India pincode master', async () => {
    const { service, updates } = setup({});
    await expect(
      service.update(ORG, 'loc-1', {
        address: { line1: 'x', city: 'x', state: 'x', pincode: '999999' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(updates).toHaveLength(0);
  });

  it('answers 404 for another brand’s location (tenant isolation) and 409 on a stale version', async () => {
    const { service } = setup({});
    await expect(service.update(OTHER, 'loc-1', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.get(OTHER, 'loc-1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(ORG, 'loc-1', { name: 'x', version: 1 })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('will not deactivate the default pickup location', async () => {
    const { service } = setup({ rows: [location({ isDefault: true })] });
    await expect(service.update(ORG, 'loc-1', { isActive: false })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('lists registration per courier account; a courier under an aggregator inherits it', async () => {
    const { service } = setup({
      accounts: [
        {
          id: 'a-del',
          label: 'Delhivery',
          provider: 'delhivery',
          parentAccountId: null,
          registeredLocations: [
            { locationId: 'loc-1', courierCode: 'DEL-WH', status: 'registered', registeredAt: 'x' },
          ],
        },
        {
          id: 'a-sr',
          label: 'Shiprocket',
          provider: 'shiprocket',
          parentAccountId: null,
          registeredLocations: [
            { locationId: 'loc-1', courierCode: 'SR-WH', status: 'pending', registeredAt: null },
          ],
        },
        {
          id: 'a-ek',
          label: 'Ekart (via Shiprocket)',
          provider: 'ekart',
          parentAccountId: 'a-sr',
          registeredLocations: [],
        },
        { id: 'a-bd', label: 'Bluedart', provider: 'bluedart', registeredLocations: [] },
      ],
    });
    const [view] = await service.withRegistrations(ORG, [location()]);
    expect(view.registrations.map((r) => [r.courierLabel, r.status])).toEqual([
      ['Delhivery', 'registered'],
      ['Shiprocket', 'pending'],
      ['Ekart (via Shiprocket)', 'pending'],
      ['Bluedart', 'not_registered'],
    ]);
    expect(view.registrations[0].providerName).toBe('Delhivery');
  });
});

describe('UpdateLocationDto', () => {
  const errors = (body: object) =>
    validateSync(plainToInstance(UpdateLocationDto, body)).flatMap((e) =>
      Object.values(e.constraints ?? {}),
    );

  it('checks GSTIN, phone and email formats; null clears optional fields', () => {
    expect(errors({ gstin: 'ABC' })).toEqual(['gstin must be a valid 15-character GSTIN']);
    expect(errors({ contactPhone: '12' })).toEqual(['contactPhone must be a valid phone number']);
    expect(errors({ contactEmail: 'nope' })).toHaveLength(1);
    expect(
      errors({
        gstin: '24AAACU1234F1Z6',
        contactPhone: '+91 98250 44110',
        contactEmail: 'wh@brand.in',
      }),
    ).toEqual([]);
    expect(errors({ gstin: null, contactName: null, contactPhone: null })).toEqual([]);
  });
});
