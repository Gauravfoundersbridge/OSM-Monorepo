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
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';
import { DataSource, EntityTarget, ObjectLiteral } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { assertVersion, Ctx, rethrowUnique } from '../../common/request-context';
import { StandardEntity } from '../../common/entity-columns';
import { LabelTemplate } from '../entities/label-template.entity';
import { QcChecklist } from '../entities/qc-checklist.entity';
import { REASON_KINDS, ReasonCode, ReasonKind } from '../entities/reason-code.entity';
import { omit } from '../../common/omit';

// ---------- DTOs ----------
export class ListReasonsQuery {
  @IsOptional() @IsIn(REASON_KINDS) kind?: ReasonKind;
}

export class CreateReasonDto {
  @IsIn(REASON_KINDS) kind!: ReasonKind;
  @Matches(/^[a-z0-9_]{1,40}$/, { message: 'code must be 1-40 of a-z, 0-9, _' }) code!: string;
  @IsString() @Length(1, 120) label!: string;
  @IsOptional() @IsBoolean() requiresPhoto?: boolean;
  @IsOptional() @IsBoolean() requiresApproval?: boolean;
}

export class UpdateReasonDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 120) label?: string;
  @IsOptional() @IsBoolean() requiresPhoto?: boolean;
  @IsOptional() @IsBoolean() requiresApproval?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class QcStepDto {
  @IsString() @Length(1, 120) step!: string;
  @IsIn(['pass_fail', 'measure']) type!: 'pass_fail' | 'measure';
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @Type(() => Number) min?: number;
  @IsOptional() @Type(() => Number) max?: number;
}

export class CreateQcChecklistDto {
  @IsString() @Length(1, 40) itemClass!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => QcStepDto) steps!: QcStepDto[];
}

export class UpdateQcChecklistDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QcStepDto)
  steps?: QcStepDto[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// ---------- service ----------
/** Reason codes, QC checklists, label templates (P2-BE-11): tenant-wide reference data. */
@Injectable()
export class ReferenceDataService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  listReasons(ctx: Ctx, kind?: ReasonKind): Promise<ReasonCode[]> {
    return this.dataSource.getRepository(ReasonCode).find({
      where: { organisationId: ctx.organisationId, ...(kind ? { kind } : {}) },
      order: { kind: 'ASC', code: 'ASC' },
    });
  }

  listQcChecklists(ctx: Ctx): Promise<QcChecklist[]> {
    return this.dataSource.getRepository(QcChecklist).find({
      where: { organisationId: ctx.organisationId },
      order: { itemClass: 'ASC', name: 'ASC' },
    });
  }

  listLabelTemplates(ctx: Ctx): Promise<LabelTemplate[]> {
    return this.dataSource.getRepository(LabelTemplate).find({
      where: { organisationId: ctx.organisationId },
      order: { kind: 'ASC', name: 'ASC' },
    });
  }

  async create<T extends StandardEntity>(
    ctx: Ctx,
    target: EntityTarget<T>,
    kind: string,
    values: Partial<T>,
  ): Promise<T> {
    try {
      return await this.dataSource.transaction(async (m) => {
        const repo = m.getRepository(target);
        const row = await repo.save(
          repo.create({
            ...values,
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          } as T),
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          action: `${kind}.created`,
          subjectKind: kind,
          subjectId: row.id,
          actorUserId: ctx.actor.userId,
          after: { ...row } as ObjectLiteral,
        });
        return row;
      });
    } catch (error) {
      rethrowUnique(error, kind.replace('_', ' '));
    }
  }

  async update<T extends StandardEntity>(
    ctx: Ctx,
    target: EntityTarget<T>,
    kind: string,
    id: string,
    dto: { version: number } & Partial<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(target);
      const row = await repo.findOne({
        where: { id, organisationId: ctx.organisationId } as never,
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException(`${kind} ${id} not found`);
      assertVersion(row.version, dto.version, kind);
      const before = { ...row };
      const changes = omit(dto, 'version');
      Object.assign(row, changes, { updatedBy: ctx.actor.userId });
      const saved = await repo.save(row);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: `${kind}.updated`,
        subjectKind: kind,
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: before as ObjectLiteral,
        after: { ...saved } as ObjectLiteral,
      });
      return saved;
    });
  }
}

// ---------- controller ----------
@Controller('wms')
export class ReferenceDataController {
  constructor(private readonly refs: ReferenceDataService) {}

  @Get('reason-codes')
  @RequirePermission('wms.read')
  reasons(@RequestCtx() ctx: Ctx, @Query() query: ListReasonsQuery) {
    return this.refs.listReasons(ctx, query.kind);
  }

  @Post('reason-codes')
  @RequirePermission('wms.setup.manage')
  createReason(@RequestCtx() ctx: Ctx, @Body() dto: CreateReasonDto) {
    return this.refs.create(ctx, ReasonCode, 'reason_code', dto);
  }

  @Patch('reason-codes/:id')
  @RequirePermission('wms.setup.manage')
  updateReason(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReasonDto,
  ) {
    return this.refs.update(ctx, ReasonCode, 'reason_code', id, dto);
  }

  @Get('qc-checklists')
  @RequirePermission('wms.read')
  qcChecklists(@RequestCtx() ctx: Ctx) {
    return this.refs.listQcChecklists(ctx);
  }

  @Post('qc-checklists')
  @RequirePermission('wms.setup.manage')
  createQc(@RequestCtx() ctx: Ctx, @Body() dto: CreateQcChecklistDto) {
    return this.refs.create(ctx, QcChecklist, 'qc_checklist', dto);
  }

  @Patch('qc-checklists/:id')
  @RequirePermission('wms.setup.manage')
  updateQc(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateQcChecklistDto,
  ) {
    return this.refs.update(ctx, QcChecklist, 'qc_checklist', id, dto);
  }

  @Get('label-templates')
  @RequirePermission('wms.read')
  labelTemplates(@RequestCtx() ctx: Ctx) {
    return this.refs.listLabelTemplates(ctx);
  }
}
