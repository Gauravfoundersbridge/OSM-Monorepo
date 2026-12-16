import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { findProvider } from '../couriers/providers';
import type { ChangeActor } from '../orders/status/order-status';
import { CreateLocationDto, UpdateLocationDto } from './dto/master-data.dto';
import { Location } from './entities/location.entity';
import { Pincode } from './entities/pincode.entity';
import { MasterDataService } from './master-data.service';
import { isUniqueViolation } from './unique-violation';

/** One location's status with one of the brand's courier accounts (§8.4 pickup registration). */
export interface LocationRegistration {
  courierAccountId: string;
  courierLabel: string;
  provider: string;
  providerName: string;
  status: 'registered' | 'pending' | 'failed' | 'not_registered';
  courierCode: string | null;
  registeredAt: string | null;
}

export type PickupLocationView = Location & { registrations: LocationRegistration[] };

/**
 * Pickup addresses per brand (client answer 11 Dec 2026). Each organisation keeps its own
 * locations; pincodes are checked against the India pincode master, and at most one location is
 * the default. Registration with a courier reuses `POST /v1/couriers/:id/register-location`.
 */
@Injectable()
export class PickupLocationsService {
  constructor(
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(Pincode) private readonly pincodes: Repository<Pincode>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    private readonly masterData: MasterDataService,
    private readonly dataSource: DataSource,
  ) {}

  async get(organisationId: string, id: string): Promise<PickupLocationView> {
    const location = await this.locations.findOne({ where: { id, organisationId } });
    if (!location) throw new NotFoundException('Location not found.');
    const [view] = await this.withRegistrations(organisationId, [location]);
    return view;
  }

  async create(
    organisationId: string,
    dto: CreateLocationDto,
    actor?: ChangeActor,
  ): Promise<PickupLocationView> {
    await this.assertPincode(dto.address.pincode);
    if (dto.isDefault) await this.clearDefault(this.dataSource.manager, organisationId);
    const created = await this.masterData.createLocation(organisationId, dto, actor);
    return this.get(organisationId, created.id);
  }

  async update(
    organisationId: string,
    id: string,
    dto: UpdateLocationDto,
    actor?: ChangeActor,
  ): Promise<PickupLocationView> {
    const location = await this.locations.findOne({ where: { id, organisationId } });
    if (!location) throw new NotFoundException('Location not found.');
    if (dto.version !== undefined && dto.version !== location.version)
      throw new ConflictException('The location changed meanwhile; reload and try again.');
    if (dto.address) await this.assertPincode(dto.address.pincode);

    const changes: Partial<Location> = {};
    if (dto.code !== undefined) changes.code = dto.code.trim();
    if (dto.name !== undefined) changes.name = dto.name.trim();
    if (dto.type !== undefined) changes.type = dto.type;
    if (dto.address) {
      changes.address = { ...dto.address, country: dto.address.country ?? 'IN' };
      changes.pincode = dto.address.pincode;
    }
    if (dto.gstin !== undefined) changes.gstin = dto.gstin;
    if (dto.isActive !== undefined) changes.isActive = dto.isActive;
    if (dto.contactName !== undefined) changes.contactName = dto.contactName?.trim() || null;
    if (dto.contactPhone !== undefined) changes.contactPhone = dto.contactPhone?.trim() || null;
    if (dto.contactEmail !== undefined) changes.contactEmail = dto.contactEmail?.trim() || null;
    if (dto.isDefault !== undefined) changes.isDefault = dto.isDefault;
    if (changes.isActive === false && (changes.isDefault ?? location.isDefault))
      throw new BadRequestException('The default pickup location cannot be deactivated.');

    try {
      await this.dataSource.transaction(async (manager) => {
        if (changes.isDefault) await this.clearDefault(manager, organisationId, id);
        await manager.update(
          Location,
          { id, organisationId },
          { ...changes, updatedBy: actor?.by ?? null, version: location.version + 1 },
        );
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`A location with code ${changes.code} already exists.`);
      throw error;
    }
    return this.get(organisationId, id);
  }

  /** Adds `registrations` to each location: every courier account of the brand, registered or not. */
  async withRegistrations(
    organisationId: string,
    locations: Location[],
  ): Promise<PickupLocationView[]> {
    if (!locations.length) return [];
    const accounts = await this.accounts.find({
      where: { organisationId, status: Not(In(['disabled'])) },
      order: { label: 'ASC' },
    });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return locations.map((location) => ({
      ...location,
      registrations: accounts.map((account) => {
        const find = (a: CourierAccount | undefined) =>
          (a?.registeredLocations ?? []).find((r) => r.locationId === location.id);
        // A courier under an aggregator picks up through the aggregator's registration.
        const entry =
          find(account) ??
          (account.parentAccountId ? find(byId.get(account.parentAccountId)) : undefined);
        return {
          courierAccountId: account.id,
          courierLabel: account.label,
          provider: account.provider,
          providerName: findProvider(account.provider)?.name ?? account.provider,
          status: entry?.status ?? 'not_registered',
          courierCode: entry?.courierCode ?? null,
          registeredAt: entry?.registeredAt ?? null,
        };
      }),
    }));
  }

  private async assertPincode(pincode: string): Promise<void> {
    const found = await this.pincodes.exists({ where: { pincode } });
    if (!found)
      throw new BadRequestException(`Pincode ${pincode} is not in the India pincode master.`);
  }

  private async clearDefault(
    manager: EntityManager,
    organisationId: string,
    exceptId?: string,
  ): Promise<void> {
    await manager.update(
      Location,
      exceptId
        ? { organisationId, isDefault: true, id: Not(exceptId) }
        : { organisationId, isDefault: true },
      { isDefault: false },
    );
  }
}
