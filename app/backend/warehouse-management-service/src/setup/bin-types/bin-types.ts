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
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { assertVersion, Ctx, rethrowUnique } from '../../common/request-context';
import { BinType, CapacityMeasure } from '../entities/bin-type.entity';
import { omit } from '../../common/omit';

const KINDS = ['pallet', 'shelf', 'carton_flow', 'tote_slot', 'floor'] as const;
const MEASURES = ['units', 'volume', 'weight'] as const;

export class BinTypeFields {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) lengthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) widthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) heightMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) defaultCapacityUnits?: number;
  @IsOptional() @Matches(/^[1-9][0-9]*$/) defaultCapacityVolumeCm3?: string;
  @IsOptional() @Matches(/^[1-9][0-9]*$/) defaultCapacityWeightG?: string;
  @IsOptional() @IsIn(MEASURES) capacityMeasure?: CapacityMeasure;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateBinTypeDto extends BinTypeFields {
  @Matches(/^[A-Z0-9-]{1,32}$/) code!: string;
  @IsString() @Length(1, 80) declare name: string;
  @IsIn(KINDS) kind!: BinType['kind'];
}

export class UpdateBinTypeDto extends BinTypeFields {
  @IsInt() version!: number;
}

@Injectable()
export class BinTypesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  list(ctx: Ctx) {
    return this.dataSource
      .query(
        `SELECT t.*, (SELECT count(*)::int FROM wms.bins b WHERE b.bin_type_id = t.id) AS bin_count
         FROM wms.bin_types t WHERE t.organisation_id = $1 ORDER BY t.code`,
        [ctx.organisationId],
      )
      .then((rows: Record<string, unknown>[]) =>
        rows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          kind: r.kind,
          lengthMm: r.length_mm,
          widthMm: r.width_mm,
          heightMm: r.height_mm,
          defaultCapacityUnits: r.default_capacity_units,
          defaultCapacityVolumeCm3: r.default_capacity_volume_cm3,
          defaultCapacityWeightG: r.default_capacity_weight_g,
          capacityMeasure: r.capacity_measure,
          isActive: r.is_active,
          version: r.version,
          binCount: r.bin_count,
        })),
      );
  }

  async create(ctx: Ctx, dto: CreateBinTypeDto): Promise<BinType> {
    try {
      return await this.dataSource.transaction(async (m) => {
        const type = await m.getRepository(BinType).save(
          m.getRepository(BinType).create({
            ...dto,
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          action: 'bin_type.created',
          subjectKind: 'bin_type',
          subjectId: type.id,
          actorUserId: ctx.actor.userId,
          after: { ...type },
        });
        return type;
      });
    } catch (error) {
      rethrowUnique(error, `Bin type ${dto.code}`);
    }
  }

  async update(ctx: Ctx, id: string, dto: UpdateBinTypeDto): Promise<BinType> {
    return this.dataSource.transaction(async (m) => {
      const type = await m.getRepository(BinType).findOne({
        where: { id, organisationId: ctx.organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!type) throw new NotFoundException(`Bin type ${id} not found`);
      assertVersion(type.version, dto.version, `Bin type ${type.code}`);
      const before = { ...type };
      const changes = omit(dto, 'version');
      Object.assign(type, changes, { updatedBy: ctx.actor.userId });
      const saved = await m.getRepository(BinType).save(type);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: 'bin_type.updated',
        subjectKind: 'bin_type',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before,
        after: { ...saved },
      });
      return saved;
    });
  }
}

@Controller('wms/bin-types')
export class BinTypesController {
  constructor(private readonly types: BinTypesService) {}

  @Get()
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx) {
    return this.types.list(ctx);
  }

  @Post()
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateBinTypeDto) {
    return this.types.create(ctx, dto);
  }

  @Patch(':id')
  @RequirePermission('wms.setup.manage')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBinTypeDto,
  ) {
    return this.types.update(ctx, id, dto);
  }
}
