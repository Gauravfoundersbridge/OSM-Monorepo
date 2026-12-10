import {
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Min,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { WMS_ZONE_KINDS, WmsZoneKind } from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
} from '../../common/request-context';
import { TemperatureClass, Zone } from '../entities/zone.entity';
import { WarehousesService } from '../warehouses/warehouses.service';
import { omit } from '../../common/omit';

const TEMPS = ['ambient', 'cool', 'cold', 'frozen'] as const;

export class ListZonesQuery {
  @IsUUID() location_id!: string;
}

export class CreateZoneDto {
  @IsUUID() locationId!: string;
  @Matches(/^[A-Z0-9-]{1,16}$/, { message: 'code must be 1-16 of A-Z, 0-9, -' }) code!: string;
  @IsString() @Length(1, 80) name!: string;
  @IsIn(WMS_ZONE_KINDS) kind!: WmsZoneKind;
  @IsOptional() @IsIn(TEMPS) temperatureClass?: TemperatureClass;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickSequenceStart?: number;
  @IsOptional() @IsBoolean() isSellableZone?: boolean;
}

export class UpdateZoneDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsIn(TEMPS) temperatureClass?: TemperatureClass;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickSequenceStart?: number;
  @IsOptional() @IsBoolean() isSellableZone?: boolean;
  @IsOptional() @IsIn(['active', 'inactive']) status?: 'active' | 'inactive';
}

/** Zones that never hold sellable stock (task.md §5.4: sellable zones only). */
const NON_SELLABLE: WmsZoneKind[] = [
  'receiving',
  'qc',
  'returns',
  'quarantine',
  'damaged',
  'packing',
  'staging',
];

@Injectable()
export class ZonesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly warehouses: WarehousesService,
  ) {}

  async list(ctx: Ctx, locationId: string) {
    assertLocationInScope(ctx, locationId);
    return this.dataSource.query(
      `SELECT z.id, z.location_id AS "locationId", z.code, z.name, z.kind, z.temperature_class AS "temperatureClass",
              z.pick_sequence_start AS "pickSequenceStart", z.is_sellable_zone AS "isSellableZone", z.status, z.version,
              count(b.id)::int AS "binCount",
              count(b.id) FILTER (WHERE b.status = 'blocked')::int AS "blockedBinCount",
              coalesce(sum(b.used_units), 0)::float AS "usedUnits",
              coalesce(sum(b.capacity_units), 0)::float AS "capacityUnits"
         FROM wms.zones z LEFT JOIN wms.bins b ON b.zone_id = z.id
        WHERE z.organisation_id = $1 AND z.location_id = $2
        GROUP BY z.id ORDER BY z.code`,
      [ctx.organisationId, locationId],
    );
  }

  async create(ctx: Ctx, dto: CreateZoneDto): Promise<Zone> {
    const location = await this.warehouses.requireLocation(ctx, dto.locationId);
    if (location.kind !== 'warehouse')
      throw new UnprocessableEntityException('Zones belong to warehouse locations only');
    try {
      return await this.dataSource.transaction(async (m) => {
        const zone = await m.getRepository(Zone).save(
          m.getRepository(Zone).create({
            ...dto,
            isSellableZone: dto.isSellableZone ?? !NON_SELLABLE.includes(dto.kind),
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: zone.locationId,
          action: 'zone.created',
          subjectKind: 'zone',
          subjectId: zone.id,
          actorUserId: ctx.actor.userId,
          after: { ...zone },
        });
        return zone;
      });
    } catch (error) {
      rethrowUnique(error, `Zone ${dto.code}`);
    }
  }

  async update(ctx: Ctx, id: string, dto: UpdateZoneDto): Promise<Zone> {
    return this.dataSource.transaction(async (m) => {
      const zone = await m.getRepository(Zone).findOne({
        where: { id, organisationId: ctx.organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!zone) throw new NotFoundException(`Zone ${id} not found`);
      assertLocationInScope(ctx, zone.locationId);
      assertVersion(zone.version, dto.version, `Zone ${zone.code}`);
      if (dto.status === 'inactive' && zone.status === 'active') {
        const [{ stocked }] = await m.query(
          `SELECT count(*)::int AS stocked FROM wms.bins WHERE zone_id = $1 AND used_units > 0`,
          [id],
        );
        if (stocked > 0)
          throw new UnprocessableEntityException(
            `Zone ${zone.code} has ${stocked} bins with stock; empty them first`,
          );
      }
      const before = { ...zone };
      const changes = omit(dto, 'version');
      Object.assign(zone, changes, { updatedBy: ctx.actor.userId });
      const saved = await m.getRepository(Zone).save(zone);
      // Zone sellability/status changes sellable stock; recompute affected summaries.
      await m.query(
        `SELECT wms.refresh_stock_summary($1, $2, x.sku_id)
           FROM (SELECT DISTINCT i.sku_id FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
                  WHERE b.zone_id = $3 AND i.qty > 0) x`,
        [ctx.organisationId, zone.locationId, id],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: zone.locationId,
        action: 'zone.updated',
        subjectKind: 'zone',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before,
        after: { ...saved },
      });
      return saved;
    });
  }
}

@Controller('wms/zones')
export class ZonesController {
  constructor(private readonly zones: ZonesService) {}

  @Get()
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() query: ListZonesQuery) {
    return this.zones.list(ctx, query.location_id);
  }

  @Post()
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateZoneDto) {
    return this.zones.create(ctx, dto);
  }

  @Patch(':id')
  @RequirePermission('wms.setup.manage')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateZoneDto,
  ) {
    return this.zones.update(ctx, id, dto);
  }
}
