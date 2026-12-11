import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, WhereExpressionBuilder } from 'typeorm';
import {
  ListResult,
  SortField,
  clampLimit,
  containsPattern,
  fetchCursorPage,
  parseSort,
} from '../common/list';
import type { ChangeActor } from '../orders/status/order-status';
import {
  CreateLocationDto,
  CreateSkuDto,
  ListLocationsQuery,
  ListMasterDataQuery,
} from './dto/master-data.dto';
import { Location } from './entities/location.entity';
import { Sku } from './entities/sku.entity';
import { isUniqueViolation } from './unique-violation';

const LOCATION_SORTS: Record<string, SortField<Location>> = {
  code: { expression: 'l.code', type: 'varchar', value: (row) => row.code },
  name: { expression: 'l.name', type: 'varchar', value: (row) => row.name },
  created_at: {
    expression: 'l.created_at',
    type: 'timestamptz',
    value: (row) => row.createdAt.toISOString(),
  },
};

const SKU_SORTS: Record<string, SortField<Sku>> = {
  code: { expression: 's.code', type: 'varchar', value: (row) => row.code },
  title: { expression: 's.title', type: 'varchar', value: (row) => row.title },
  created_at: {
    expression: 's.created_at',
    type: 'timestamptz',
    value: (row) => row.createdAt.toISOString(),
  },
};

/** Locations and SKUs (P1-09, Build Spec 1 §9). Every query is scoped to the organisation. */
@Injectable()
export class MasterDataService {
  constructor(
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(Sku) private readonly skus: Repository<Sku>,
  ) {}

  async listLocations(
    organisationId: string,
    query: ListLocationsQuery,
  ): Promise<ListResult<Location>> {
    const sort = parseSort(query.sort, LOCATION_SORTS, 'code');
    const builder = this.locations
      .createQueryBuilder('l')
      .where('l.organisation_id = :organisationId', { organisationId });
    if (query.type) builder.andWhere('l.type = :type', { type: query.type });
    this.applyCommonFilters(builder, 'l', 'name', query);
    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 'l.id',
    });
    return { ...page, total, facets: {} };
  }

  async createLocation(
    organisationId: string,
    dto: CreateLocationDto,
    actor?: ChangeActor,
  ): Promise<Location> {
    const location = this.locations.create({
      organisationId,
      code: dto.code.trim(),
      name: dto.name.trim(),
      type: dto.type,
      address: { ...dto.address, country: dto.address.country ?? 'IN' },
      pincode: dto.address.pincode,
      gstin: dto.gstin ?? null,
      isActive: dto.isActive ?? true,
      contactName: dto.contactName?.trim() || null,
      contactPhone: dto.contactPhone?.trim() || null,
      contactEmail: dto.contactEmail?.trim() || null,
      isDefault: dto.isDefault ?? false,
      createdBy: actor?.by ?? null,
      updatedBy: actor?.by ?? null,
    });
    try {
      return await this.locations.save(location);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`A location with code ${location.code} already exists.`);
      throw error;
    }
  }

  async listSkus(organisationId: string, query: ListMasterDataQuery): Promise<ListResult<Sku>> {
    const sort = parseSort(query.sort, SKU_SORTS, 'code');
    const builder = this.skus
      .createQueryBuilder('s')
      .where('s.organisation_id = :organisationId', { organisationId });
    this.applyCommonFilters(builder, 's', 'title', query);
    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 's.id',
    });
    return { ...page, total, facets: {} };
  }

  async createSku(organisationId: string, dto: CreateSkuDto, actor?: ChangeActor): Promise<Sku> {
    const sku = this.skus.create({
      organisationId,
      code: dto.code.trim(),
      title: dto.title.trim(),
      hsnCode: dto.hsnCode ?? null,
      weightG: dto.weightG ?? null,
      lengthMm: dto.lengthMm ?? null,
      breadthMm: dto.breadthMm ?? null,
      heightMm: dto.heightMm ?? null,
      mrpPaise: dto.mrpPaise ?? null,
      taxRate: String(dto.taxRate ?? 0),
      isActive: dto.isActive ?? true,
      createdBy: actor?.by ?? null,
      updatedBy: actor?.by ?? null,
    });
    try {
      return await this.skus.save(sku);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`A SKU with code ${sku.code} already exists.`);
      throw error;
    }
  }

  private applyCommonFilters(
    builder: WhereExpressionBuilder,
    alias: string,
    nameColumn: string,
    query: ListMasterDataQuery,
  ): void {
    if (query.isActive !== undefined)
      builder.andWhere(`${alias}.is_active = :isActive`, { isActive: query.isActive });
    const search = query.search?.trim();
    if (search)
      builder.andWhere(`(${alias}.code ILIKE :search OR ${alias}.${nameColumn} ILIKE :search)`, {
        search: containsPattern(search),
      });
  }
}
