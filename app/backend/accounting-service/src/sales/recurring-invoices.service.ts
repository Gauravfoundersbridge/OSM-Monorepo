import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { savepoint } from '../common/savepoint';
import { InvoicesService } from '../invoices/invoices.service';
import { mapLedgerError } from '../ledger/journals.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { nextRun } from '../recurring/recurrence';
import { todayInIndia } from '../tax/tax-rates.service';
import {
  CreateRecurringInvoiceDto,
  ListRecurringInvoicesQuery,
  RecurringInvoiceFieldsDto,
  UpdateRecurringInvoiceDto,
} from './recurring-invoices.dto';
import { RecurringInvoice } from './recurring-invoices.entities';
import { SalesBuilder } from './sales-builder';

/** Catch-up limit per scan, as for recurring journals. */
const MAX_CATCH_UP = 24;

export interface GeneratedInvoice {
  id: string;
  invoiceNo: string | null;
  invoiceDate: string;
  status: string;
  totalPaise: number;
}

export interface RecurringInvoiceView extends RecurringInvoice {
  customerName: string;
  invoices: GeneratedInvoice[];
}

export interface RecurringInvoiceRow extends RecurringInvoice {
  customerName: string;
}

export interface RunSummary {
  profiles: number;
  posted: number;
  drafts: number;
  failed: number;
}

/**
 * Recurring invoices (Spec 3 §5): a schedule that makes invoices through InvoicesService,
 * so every rule of a hand-made invoice applies. Runs daily (RecurringInvoicesScheduler);
 * one invoice per schedule and run date (unique index), safe with several replicas.
 */
@Injectable()
export class RecurringInvoicesService {
  private readonly logger = new Logger(RecurringInvoicesService.name);

  constructor(
    private readonly orgContext: OrgContext,
    private readonly dataSource: DataSource,
    private readonly sales: SalesBuilder,
    private readonly invoices: InvoicesService,
  ) {}

  list(organisationId: string, query: ListRecurringInvoicesQuery): Promise<RecurringInvoiceRow[]> {
    return this.run(organisationId, async (manager) => {
      const qb = manager
        .getRepository(RecurringInvoice)
        .createQueryBuilder('r')
        .where('r.organisationId = :org AND r.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.status && query.status !== 'all')
        qb.andWhere('r.status = :status', { status: query.status });
      if (query.customerId) qb.andWhere('r.customerId = :customerId', query);
      const rows = await qb.orderBy('r.name').getMany();
      const names = await this.names(
        manager,
        rows.map((r) => r.customerId),
      );
      return rows.map((r) => ({ ...r, customerName: names.get(r.customerId) ?? '' }));
    });
  }

  get(organisationId: string, id: string): Promise<RecurringInvoiceView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  create(
    organisationId: string,
    dto: CreateRecurringInvoiceDto,
    actor: string,
  ): Promise<RecurringInvoiceView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      if (!dto.name?.trim()) problems.push('Enter a name for the schedule');
      if (!dto.customerId) problems.push('Choose a customer');
      if (!dto.frequency) problems.push('Choose how often');
      if (!dto.startDate) problems.push('Enter the start date');
      if (!dto.lines?.length) problems.push('Add at least one line');
      if (problems.length) throw new BusinessRulesException('recurring_invoice.invalid', problems);
      const entity = await manager.findOne(LegalEntity, {
        where: { id: dto.entityId, organisationId },
      });
      if (!entity) throw new NotFoundException(`Legal entity ${dto.entityId} not found`);
      const profile = manager.create(RecurringInvoice, {
        organisationId,
        entityId: entity.id,
        every: 1,
        action: 'draft',
        status: 'active',
        runsCount: 0,
        overallDiscountPaise: 0,
        createdBy: actor,
      });
      await this.apply(manager, profile, dto, true);
      return this.view(manager, await this.save(manager, profile));
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateRecurringInvoiceDto,
  ): Promise<RecurringInvoiceView> {
    return this.run(organisationId, async (manager) => {
      const profile = await this.find(manager, organisationId, id, true);
      if (profile.version !== dto.version)
        throw new ConflictException(`Recurring invoice ${id} was changed; reload it`);
      if (profile.status === 'ended')
        throw new BusinessRuleException('recurring_invoice.ended', 'This schedule has ended');
      await this.apply(manager, profile, dto, false);
      return this.view(manager, await this.save(manager, profile));
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const profile = await this.find(manager, organisationId, id, true);
      const [{ n }] = await manager.query(
        `SELECT count(*) AS n FROM books.invoices WHERE recurring_profile_id = $1`,
        [id],
      );
      if (Number(n) > 0)
        throw new BusinessRuleException(
          'recurring_invoice.has_invoices',
          'Invoices were made from this schedule; stop it instead',
        );
      await manager.delete(RecurringInvoice, { id: profile.id, organisationId });
    });
  }

  pause(organisationId: string, id: string): Promise<RecurringInvoiceView> {
    return this.setStatus(organisationId, id, ['active'], (p) => {
      p.status = 'paused';
    });
  }

  /** Resuming skips the dates missed while paused, as Zoho does. */
  resume(organisationId: string, id: string): Promise<RecurringInvoiceView> {
    return this.setStatus(organisationId, id, ['paused'], (p) => {
      p.status = 'active';
      const today = todayInIndia();
      reschedule(p);
      while (p.nextRunDate && p.nextRunDate < today) {
        p.runsCount += 1;
        reschedule(p);
      }
    });
  }

  stop(organisationId: string, id: string): Promise<RecurringInvoiceView> {
    return this.setStatus(organisationId, id, ['active', 'paused'], (p) => {
      p.status = 'ended';
      p.nextRunDate = null;
    });
  }

  /** Makes the invoices due up to today for one schedule ("Run now" for a missed day). */
  runNow(organisationId: string, id: string): Promise<RecurringInvoiceView> {
    return this.run(organisationId, async (manager) => {
      await this.runProfile(manager, organisationId, id, todayInIndia());
      return this.view(manager, await this.find(manager, organisationId, id));
    });
  }

  /** Scheduler entry point: every organisation's due schedules. */
  async runDueAll(asOf = todayInIndia()): Promise<RunSummary> {
    const due: Array<{ organisation_id: string; id: string }> = await this.dataSource.transaction(
      async (m) => {
        await m.query(`SELECT set_config('app.scheduler_scan', 'on', true)`);
        return m.query(
          `SELECT organisation_id, id FROM books.recurring_invoices
            WHERE status = 'active' AND next_run_date <= $1 ORDER BY next_run_date`,
          [asOf],
        );
      },
    );
    const summary: RunSummary = { profiles: 0, posted: 0, drafts: 0, failed: 0 };
    for (const row of due) {
      try {
        const result = await this.orgContext.run(row.organisation_id, (manager) =>
          this.runProfile(manager, row.organisation_id, row.id, asOf),
        );
        if (!result) continue;
        summary.profiles += 1;
        summary.posted += result.posted;
        summary.drafts += result.drafts;
        summary.failed += result.failed;
      } catch (error) {
        summary.failed += 1;
        this.logger.error(`Recurring invoice ${row.id} failed: ${(error as Error).message}`);
      }
    }
    return summary;
  }

  // ---------- internals ----------

  private async runProfile(
    manager: EntityManager,
    organisationId: string,
    id: string,
    asOf: string,
  ): Promise<Omit<RunSummary, 'profiles'> | null> {
    const profile = await manager
      .getRepository(RecurringInvoice)
      .createQueryBuilder('p')
      .setLock('pessimistic_write')
      .setOnLocked('skip_locked')
      .where('p.id = :id AND p.organisationId = :organisationId', { id, organisationId })
      .getOne();
    if (!profile || profile.status !== 'active') return null;
    const result = { posted: 0, drafts: 0, failed: 0 };
    for (let i = 0; i < MAX_CATCH_UP && profile.nextRunDate && profile.nextRunDate <= asOf; i++) {
      const runDate = profile.nextRunDate;
      const outcome = await this.runOnce(manager, organisationId, profile, runDate);
      if (outcome.outcome === 'failed') {
        result.failed += 1;
        profile.lastError = outcome.message;
        break; // tried again on the next scan, e.g. once the customer is active again
      }
      if (outcome.outcome === 'posted') result.posted += 1;
      else if (outcome.outcome === 'draft') result.drafts += 1;
      profile.lastError = outcome.message;
      profile.lastRunDate = runDate;
      profile.runsCount += 1;
      reschedule(profile);
    }
    await manager.save(profile);
    return result;
  }

  /** One invoice for one run date: draft first, then posted when the schedule says so. */
  private async runOnce(
    manager: EntityManager,
    organisationId: string,
    profile: RecurringInvoice,
    runDate: string,
  ): Promise<{ outcome: 'posted' | 'draft' | 'exists' | 'failed'; message: string | null }> {
    const actor = `recurring-invoice:${profile.id}`;
    let invoiceId: string;
    try {
      invoiceId = await savepoint(manager, async (inner) => {
        const draft = await this.invoices.createIn(
          inner,
          organisationId,
          {
            entityId: profile.entityId,
            customerId: profile.customerId,
            gstRegistrationId: profile.gstRegistrationId ?? undefined,
            invoiceDate: runDate,
            paymentTermsDays: profile.paymentTermsDays ?? undefined,
            referenceNo: profile.referenceNo,
            placeOfSupply: profile.placeOfSupply ?? undefined,
            overallDiscountPaise: profile.overallDiscountPaise,
            customerNotes: profile.customerNotes,
            terms: profile.terms,
            lines: profile.lines,
          },
          actor,
          { source: 'recurring', recurringProfileId: profile.id },
        );
        return draft.id;
      });
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation) return { outcome: 'exists', message: null };
      const mapped = mapLedgerError(error);
      if (isRefusal(mapped)) return { outcome: 'failed', message: `${runDate}: ${mapped.message}` };
      throw error;
    }
    if (profile.action !== 'post') return { outcome: 'draft', message: null };
    try {
      await savepoint(manager, (inner) =>
        this.invoices.postDraftIn(inner, organisationId, invoiceId, actor),
      );
      return { outcome: 'posted', message: null };
    } catch (error) {
      const mapped = mapLedgerError(error);
      if (!isRefusal(mapped)) throw error;
      return { outcome: 'draft', message: `${runDate}: saved as draft: ${mapped.message}` };
    }
  }

  /** Applies the fields, checks the invoice it would make, and works out the next run. */
  private async apply(
    manager: EntityManager,
    profile: RecurringInvoice,
    dto: RecurringInvoiceFieldsDto,
    isNew: boolean,
  ): Promise<void> {
    const scheduleChanged =
      isNew ||
      (dto.frequency !== undefined && dto.frequency !== profile.frequency) ||
      (dto.every !== undefined && dto.every !== profile.every) ||
      (dto.startDate !== undefined && dto.startDate !== profile.startDate) ||
      (dto.endDate !== undefined && dto.endDate !== profile.endDate);
    Object.assign(profile, {
      name: dto.name?.trim() ?? profile.name,
      customerId: dto.customerId ?? profile.customerId,
      gstRegistrationId:
        dto.gstRegistrationId !== undefined
          ? dto.gstRegistrationId
          : (profile.gstRegistrationId ?? null),
      frequency: dto.frequency ?? profile.frequency,
      every: dto.every ?? profile.every,
      startDate: dto.startDate ?? profile.startDate,
      endDate: dto.endDate !== undefined ? dto.endDate : (profile.endDate ?? null),
      action: dto.action ?? profile.action,
      paymentTermsDays:
        dto.paymentTermsDays !== undefined
          ? dto.paymentTermsDays
          : (profile.paymentTermsDays ?? null),
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (profile.referenceNo ?? null),
      placeOfSupply:
        dto.placeOfSupply !== undefined ? dto.placeOfSupply : (profile.placeOfSupply ?? null),
      overallDiscountPaise: dto.overallDiscountPaise ?? profile.overallDiscountPaise,
      customerNotes:
        dto.customerNotes !== undefined ? dto.customerNotes : (profile.customerNotes ?? null),
      terms: dto.terms !== undefined ? dto.terms : (profile.terms ?? null),
      lines: dto.lines ?? profile.lines,
    });
    const problems: string[] = [];
    if (profile.endDate && profile.endDate < profile.startDate)
      problems.push('The end date is before the start date');
    // Same checks as the invoices it will make (customer, items, GST), dated on the start.
    const built = await this.sales.build(manager, {
      organisationId: profile.organisationId,
      entityId: profile.entityId,
      customerId: profile.customerId,
      gstRegistrationId: profile.gstRegistrationId,
      date: profile.startDate,
      customerChanged: true,
      current: { gstTreatment: null, placeOfSupply: null },
      placeOfSupply: profile.placeOfSupply ?? undefined,
      reverseCharge: false,
      overallDiscountPaise: profile.overallDiscountPaise,
      lines: profile.lines,
      defaultAccountKey: 'sales_revenue',
      useItemAccount: true,
      errorCode: 'recurring_invoice.invalid',
      docLabel: 'invoice',
      problems,
    });
    profile.totalPaise = built.gst.totals.totalPaise;
    if (scheduleChanged && profile.status !== 'ended') {
      reschedule(profile);
      if (!profile.nextRunDate) profile.status = 'ended';
    }
  }

  private setStatus(
    organisationId: string,
    id: string,
    from: RecurringInvoice['status'][],
    change: (profile: RecurringInvoice) => void,
  ): Promise<RecurringInvoiceView> {
    return this.run(organisationId, async (manager) => {
      const profile = await this.find(manager, organisationId, id, true);
      if (!from.includes(profile.status))
        throw new BusinessRuleException(
          'recurring_invoice.status',
          `This schedule is ${profile.status}`,
        );
      change(profile);
      return this.view(manager, await manager.save(profile));
    });
  }

  private save(manager: EntityManager, profile: RecurringInvoice): Promise<RecurringInvoice> {
    return manager.save(profile).catch((error) => {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(`A recurring invoice named "${profile.name}" already exists`);
      throw error;
    });
  }

  private async view(
    manager: EntityManager,
    profile: RecurringInvoice,
  ): Promise<RecurringInvoiceView> {
    const names = await this.names(manager, [profile.customerId]);
    const rows: Array<Record<string, string>> = await manager.query(
      `SELECT id, invoice_no, invoice_date::text AS invoice_date, status, total_paise FROM books.invoices
        WHERE organisation_id = $1 AND recurring_profile_id = $2
        ORDER BY invoice_date DESC LIMIT 50`,
      [profile.organisationId, profile.id],
    );
    return {
      ...profile,
      customerName: names.get(profile.customerId) ?? '',
      invoices: rows.map((r) => ({
        id: r.id,
        invoiceNo: r.invoice_no,
        invoiceDate: r.invoice_date,
        status: r.status,
        totalPaise: Number(r.total_paise),
      })),
    };
  }

  private async names(manager: EntityManager, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; display_name: string }> = await manager.query(
      `SELECT id, display_name FROM books.contacts WHERE id = ANY($1)`,
      [[...new Set(ids)]],
    );
    return new Map(rows.map((r) => [r.id, r.display_name]));
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<RecurringInvoice> {
    const qb = manager
      .getRepository(RecurringInvoice)
      .createQueryBuilder('r')
      .where('r.id = :id AND r.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const profile = await qb.getOne();
    if (!profile) throw new NotFoundException(`Recurring invoice ${id} not found`);
    return profile;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** A business refusal (one problem or several), as opposed to a failure to retry. */
function isRefusal(error: unknown): error is BusinessRuleException | BusinessRulesException {
  return error instanceof BusinessRuleException || error instanceof BusinessRulesException;
}

/** Next run from the schedule and the runs used up; null when it has ended. */
function reschedule(profile: RecurringInvoice): void {
  profile.nextRunDate = nextRun(
    profile.startDate,
    profile.frequency,
    profile.every,
    profile.runsCount,
    profile.endDate,
  );
  if (!profile.nextRunDate) profile.status = 'ended';
}
