import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { fiscalYearFor } from './fiscal-calendar';
import { FiscalYear, Period, PeriodEvent } from './entities/period.entity';
import { PeriodStatus } from './entities/ledger.enums';

/** Allowed period moves (Spec 3 §4, §8.3). Reopening always needs a reason. */
const TRANSITIONS: Record<PeriodStatus, readonly PeriodStatus[]> = {
  [PeriodStatus.Open]: [PeriodStatus.SoftClosed, PeriodStatus.Locked],
  [PeriodStatus.SoftClosed]: [PeriodStatus.Locked, PeriodStatus.Open],
  [PeriodStatus.Locked]: [PeriodStatus.SoftClosed, PeriodStatus.Open],
};

export interface FiscalYearWithPeriods extends FiscalYear {
  periods: Period[];
}

@Injectable()
export class PeriodsService {
  constructor(private readonly orgContext: OrgContext) {}

  list(organisationId: string, entityId: string, fiscalYearId?: string): Promise<Period[]> {
    return this.orgContext.run(organisationId, (manager) =>
      manager.find(Period, {
        where: { organisationId, entityId, ...(fiscalYearId ? { fiscalYearId } : {}) },
        order: { periodStart: 'ASC' },
      }),
    );
  }

  listFiscalYears(organisationId: string, entityId: string): Promise<FiscalYear[]> {
    return this.orgContext.run(organisationId, (manager) =>
      manager.find(FiscalYear, {
        where: { organisationId, entityId },
        order: { startDate: 'ASC' },
      }),
    );
  }

  createFiscalYear(
    organisationId: string,
    entityId: string,
    containing: string,
  ): Promise<FiscalYearWithPeriods> {
    return this.orgContext.run(organisationId, async (manager) => {
      const entity = await manager.findOne(LegalEntity, {
        where: { id: entityId, organisationId },
      });
      if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
      return this.createFiscalYearIn(manager, organisationId, entity, containing);
    });
  }

  async createFiscalYearIn(
    manager: EntityManager,
    organisationId: string,
    entity: LegalEntity,
    containing: string,
  ): Promise<FiscalYearWithPeriods> {
    const plan = fiscalYearFor(containing, entity.fyStartMonth);
    try {
      const year = await manager.save(
        manager.create(FiscalYear, {
          organisationId,
          entityId: entity.id,
          name: plan.name,
          startDate: plan.start,
          endDate: plan.end,
        }),
      );
      const periods = await manager.save(
        plan.periods.map((p) =>
          manager.create(Period, {
            organisationId,
            entityId: entity.id,
            fiscalYearId: year.id,
            name: p.name,
            periodStart: p.start,
            periodEnd: p.end,
            status: PeriodStatus.Open,
          }),
        ),
      );
      return { ...year, periods };
    } catch (error) {
      if (pgCode(error) === '23P01')
        throw new ConflictException(`${plan.name} already exists for this entity`);
      throw error;
    }
  }

  softClose(organisationId: string, id: string, actor: string, reason?: string): Promise<Period> {
    return this.move(organisationId, id, PeriodStatus.SoftClosed, actor, reason);
  }

  lock(organisationId: string, id: string, actor: string, reason?: string): Promise<Period> {
    return this.move(organisationId, id, PeriodStatus.Locked, actor, reason);
  }

  reopen(organisationId: string, id: string, actor: string, reason: string): Promise<Period> {
    return this.move(organisationId, id, PeriodStatus.Open, actor, reason);
  }

  /** The period that contains `date`, or null when none was created yet. */
  async periodFor(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    date: string,
  ): Promise<Period | null> {
    return manager
      .getRepository(Period)
      .createQueryBuilder('p')
      .where('p.organisationId = :organisationId AND p.entityId = :entityId', {
        organisationId,
        entityId,
      })
      .andWhere(':date BETWEEN p.periodStart AND p.periodEnd', { date })
      .getOne();
  }

  /** First open period on or after `date` (where a late posting lands, Spec 3 §11). */
  async firstOpenFrom(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    date: string,
  ): Promise<Period | null> {
    return manager
      .getRepository(Period)
      .createQueryBuilder('p')
      .where('p.organisationId = :organisationId AND p.entityId = :entityId', {
        organisationId,
        entityId,
      })
      .andWhere('p.periodEnd >= :date AND p.status = :open', { date, open: PeriodStatus.Open })
      .orderBy('p.periodStart', 'ASC')
      .getOne();
  }

  private move(
    organisationId: string,
    id: string,
    to: PeriodStatus,
    actor: string,
    reason?: string,
  ): Promise<Period> {
    return this.orgContext
      .run(organisationId, async (manager) => {
        const period = await manager
          .getRepository(Period)
          .createQueryBuilder('p')
          .setLock('pessimistic_write')
          .where('p.id = :id AND p.organisationId = :organisationId', { id, organisationId })
          .getOne();
        if (!period) throw new NotFoundException(`Period ${id} not found`);
        const from = period.status;
        if (from === to) return period;
        if (!TRANSITIONS[from].includes(to))
          throw new BusinessRuleException(
            'period.transition',
            `Cannot move a ${from} period to ${to}`,
          );
        const reopening = rank(to) < rank(from);
        if (reopening && !reason?.trim())
          throw new BusinessRuleException(
            'period.reason_required',
            'Reopening a period needs a reason',
          );
        period.status = to;
        period.statusChangedBy = actor;
        period.statusChangedAt = new Date();
        const saved = await manager.save(period);
        await manager.insert(PeriodEvent, {
          organisationId,
          periodId: id,
          fromStatus: from,
          toStatus: to,
          reason: reason?.trim() || null,
          actor,
        });
        return saved;
      })
      .catch((error) => {
        if (pgCode(error) === PG.raiseException)
          throw new ConflictException((error as Error).message);
        throw error;
      });
  }
}

function rank(status: PeriodStatus): number {
  return status === PeriodStatus.Open ? 0 : status === PeriodStatus.SoftClosed ? 1 : 2;
}
