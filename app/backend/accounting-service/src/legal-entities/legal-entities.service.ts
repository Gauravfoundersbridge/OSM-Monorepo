import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountsService } from '../ledger/accounts.service';
import { NumberingService } from '../ledger/numbering.service';
import { PeriodsService } from '../ledger/periods.service';
import { TaxRatesService } from '../tax/tax-rates.service';
import { CreateLegalEntityDto } from './legal-entities.dto';
import { LegalEntity } from './legal-entity.entity';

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
    private readonly taxRates: TaxRatesService,
  ) {}

  /** Creates the entity with its chart, first fiscal year, numbering series and GST rates in one go. */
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
        await this.taxRates.seedDefaults(manager, organisationId, entity.id, actor);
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
