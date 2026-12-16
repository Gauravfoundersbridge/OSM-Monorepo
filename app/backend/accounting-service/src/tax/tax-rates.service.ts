import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { DEFAULT_TAX_RATES } from './rules/gst-rules';
import { CreateTaxRateDto, ListTaxRatesQuery, ReviseTaxRateDto, UpdateTaxRateDto } from './tax.dto';
import { TaxRate } from './tax.entities';

/** First day of GST; default rates apply from it so any document date finds them. */
const GST_START = '2017-07-01';

export function todayInIndia(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class TaxRatesService {
  constructor(private readonly orgContext: OrgContext) {}

  /** Gives an entity the standard GST rates once (new entities, and older ones on first use). */
  async seedDefaults(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    actor = 'system',
  ): Promise<number> {
    const existing = await manager.count(TaxRate, { where: { organisationId, entityId } });
    if (existing > 0) return 0;
    await manager
      .createQueryBuilder()
      .insert()
      .into(TaxRate)
      .values(
        DEFAULT_TAX_RATES.map((r) => ({
          organisationId,
          entityId,
          code: r.code,
          name: r.name,
          kind: r.kind,
          rateBp: r.rateBp,
          cessBp: 0,
          cessPerUnitPaise: 0,
          effectiveFrom: GST_START,
          effectiveTo: null,
          isActive: true,
          isSystem: true,
          createdBy: actor,
        })),
      )
      .orIgnore()
      .execute();
    return DEFAULT_TAX_RATES.length;
  }

  list(organisationId: string, query: ListTaxRatesQuery): Promise<TaxRate[]> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.assertEntity(manager, organisationId, query.entityId);
      await this.seedDefaults(manager, organisationId, query.entityId);
      const qb = manager
        .getRepository(TaxRate)
        .createQueryBuilder('r')
        .where('r.organisationId = :organisationId AND r.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        })
        .orderBy('r.rateBp', 'ASC')
        .addOrderBy('r.code', 'ASC')
        .addOrderBy('r.effectiveFrom', 'DESC');
      if (query.all !== 'true') {
        const asOf = query.asOf ?? todayInIndia();
        qb.andWhere(
          'r.effectiveFrom <= :asOf AND (r.effectiveTo IS NULL OR r.effectiveTo >= :asOf)',
          {
            asOf,
          },
        ).andWhere('r.isActive');
      }
      const rows = await qb.getMany();
      // GST rates first (by rate), then exempt, nil-rated and non-GST.
      return rows.sort((a, b) => Number(a.kind !== 'gst') - Number(b.kind !== 'gst'));
    });
  }

  create(organisationId: string, dto: CreateTaxRateDto, actor: string): Promise<TaxRate> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.assertEntity(manager, organisationId, dto.entityId);
      await this.seedDefaults(manager, organisationId, dto.entityId, actor);
      this.assertKindRate(dto.kind, dto.rateBp, dto.cessBp ?? 0, dto.cessPerUnitPaise ?? 0);
      return this.save(
        manager,
        manager.create(TaxRate, {
          organisationId,
          entityId: dto.entityId,
          code: dto.code,
          name: dto.name,
          kind: dto.kind,
          rateBp: dto.rateBp,
          cessBp: dto.cessBp ?? 0,
          cessPerUnitPaise: dto.cessPerUnitPaise ?? 0,
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: null,
          isActive: true,
          isSystem: false,
          createdBy: actor,
        }),
      );
    });
  }

  update(organisationId: string, id: string, dto: UpdateTaxRateDto): Promise<TaxRate> {
    return this.orgContext.run(organisationId, async (manager) => {
      const rate = await this.find(manager, organisationId, id);
      if (dto.name !== undefined) rate.name = dto.name;
      if (dto.isActive !== undefined) rate.isActive = dto.isActive;
      return this.save(manager, rate);
    });
  }

  /**
   * A rate change (e.g. the GST Council moves an item from 12% to 5%): the current version
   * ends the day before `effectiveFrom` and a new version starts, so documents dated
   * earlier keep computing with the old rate.
   */
  revise(
    organisationId: string,
    id: string,
    dto: ReviseTaxRateDto,
    actor: string,
  ): Promise<TaxRate> {
    return this.orgContext.run(organisationId, async (manager) => {
      const current = await this.find(manager, organisationId, id);
      if (current.effectiveTo)
        throw new BusinessRuleException(
          'tax_rate.not_current',
          'Only the current version can be revised',
        );
      if (dto.effectiveFrom <= current.effectiveFrom)
        throw new BusinessRuleException(
          'tax_rate.revise_date',
          `The new rate must start after ${current.effectiveFrom}`,
        );
      this.assertKindRate(current.kind, dto.rateBp, dto.cessBp ?? 0, dto.cessPerUnitPaise ?? 0);
      current.effectiveTo = dayBefore(dto.effectiveFrom);
      await this.save(manager, current);
      return this.save(
        manager,
        manager.create(TaxRate, {
          organisationId,
          entityId: current.entityId,
          code: current.code,
          name: dto.name ?? current.name,
          kind: current.kind,
          rateBp: dto.rateBp,
          cessBp: dto.cessBp ?? current.cessBp,
          cessPerUnitPaise: dto.cessPerUnitPaise ?? current.cessPerUnitPaise,
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: null,
          isActive: true,
          isSystem: current.isSystem,
          createdBy: actor,
        }),
      );
    });
  }

  /** The version of `code` in force on `date`; refuses unknown and inactive rates. */
  async rateOn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    code: string,
    date: string,
  ): Promise<TaxRate> {
    const rate = await manager
      .getRepository(TaxRate)
      .createQueryBuilder('r')
      .where('r.organisationId = :organisationId AND r.entityId = :entityId AND r.code = :code', {
        organisationId,
        entityId,
        code,
      })
      .andWhere('r.effectiveFrom <= :date AND (r.effectiveTo IS NULL OR r.effectiveTo >= :date)', {
        date,
      })
      .getOne();
    if (!rate)
      throw new BusinessRuleException('tax.rate_unknown', `No tax rate ${code} on ${date}`);
    if (!rate.isActive)
      throw new BusinessRuleException('tax.rate_inactive', `Tax rate ${code} is inactive`);
    return rate;
  }

  private assertKindRate(kind: string, rateBp: number, cessBp: number, cessPerUnit: number): void {
    if (kind !== 'gst' && (rateBp !== 0 || cessBp !== 0 || cessPerUnit !== 0))
      throw new BusinessRuleException(
        'tax_rate.non_gst_rate',
        'Exempt, nil-rated and non-GST rates are always 0% with no cess',
      );
  }

  private async find(manager: EntityManager, organisationId: string, id: string): Promise<TaxRate> {
    const rate = await manager.findOne(TaxRate, { where: { id, organisationId } });
    if (!rate) throw new NotFoundException(`Tax rate ${id} not found`);
    return rate;
  }

  private async save(manager: EntityManager, rate: TaxRate): Promise<TaxRate> {
    try {
      return await manager.save(rate);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(`Tax rate ${rate.code} already exists`);
      throw error;
    }
  }

  private async assertEntity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    return entity;
  }
}
