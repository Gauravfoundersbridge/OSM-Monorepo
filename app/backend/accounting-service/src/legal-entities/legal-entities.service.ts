import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountsService } from '../ledger/accounts.service';
import { NumberingService } from '../ledger/numbering.service';
import { PeriodsService } from '../ledger/periods.service';
import { LegalEntity } from './legal-entity.entity';

export const ENTITY_TYPES = [
  'pvt_ltd',
  'public_ltd',
  'llp',
  'partnership',
  'proprietorship',
  'opc',
] as const;

export class CreateLegalEntityDto {
  @IsString() @Length(1, 200) name!: string;
  @IsString() @Length(1, 200) legalName!: string;
  @IsOptional() @IsIn(ENTITY_TYPES) entityType?: (typeof ENTITY_TYPES)[number];
  @IsOptional()
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'pan must look like ABCDE1234F' })
  pan?: string;
  @IsOptional()
  @Matches(/^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/, { message: 'cin is invalid' })
  cin?: string;
  /** GST state code of the registered office, two digits ("27" Maharashtra). */
  @Matches(/^(0[1-9]|[1-3][0-9]|97|99)$/, { message: 'stateCode must be a GST state code' })
  stateCode!: string;
  /** First day of the books; its fiscal year is created with 12 open periods. */
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) booksBeginDate!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) fyStartMonth?: number;
  /** Seed the D2C chart of accounts (default true). */
  @IsOptional() @IsBoolean() seedChart?: boolean;
}

export interface CreatedLegalEntity extends LegalEntity {
  accountsSeeded: number;
  fiscalYear: { id: string; name: string; periods: number };
}

@Injectable()
export class LegalEntitiesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly accounts: AccountsService,
    private readonly periods: PeriodsService,
    private readonly numbering: NumberingService,
  ) {}

  /** Creates the entity with its chart, first fiscal year and numbering series in one go. */
  create(
    organisationId: string,
    dto: CreateLegalEntityDto,
    actor: string,
  ): Promise<CreatedLegalEntity> {
    return this.orgContext
      .run(organisationId, async (manager) => {
        const entity = await manager.save(
          manager.create(LegalEntity, {
            organisationId,
            name: dto.name,
            legalName: dto.legalName,
            entityType: dto.entityType ?? 'pvt_ltd',
            pan: dto.pan ?? null,
            cin: dto.cin ?? null,
            stateCode: dto.stateCode,
            baseCurrency: 'INR',
            fyStartMonth: dto.fyStartMonth ?? 4,
            booksBeginDate: dto.booksBeginDate,
            isActive: true,
            createdBy: actor,
          }),
        );
        const accountsSeeded =
          dto.seedChart === false
            ? 0
            : await this.accounts.seedTemplate(manager, organisationId, entity.id, actor);
        const year = await this.periods.createFiscalYearIn(
          manager,
          organisationId,
          entity,
          dto.booksBeginDate,
        );
        await this.numbering.seedDefaults(manager, organisationId, entity.id);
        return {
          ...entity,
          accountsSeeded,
          fiscalYear: { id: year.id, name: year.name, periods: year.periods.length },
        };
      })
      .catch((error) => {
        if (pgCode(error) === PG.uniqueViolation)
          throw new ConflictException(`A legal entity named "${dto.name}" already exists`);
        throw error;
      });
  }

  list(organisationId: string): Promise<LegalEntity[]> {
    return this.orgContext.run(organisationId, (manager) =>
      manager.find(LegalEntity, { where: { organisationId }, order: { name: 'ASC' } }),
    );
  }

  get(organisationId: string, id: string): Promise<LegalEntity> {
    return this.orgContext.run(organisationId, async (manager) => {
      const entity = await manager.findOne(LegalEntity, { where: { id, organisationId } });
      if (!entity) throw new NotFoundException(`Legal entity ${id} not found`);
      return entity;
    });
  }
}
