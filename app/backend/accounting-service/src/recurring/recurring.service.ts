import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { assertIsoDate } from '../ledger/fiscal-calendar';
import {
  JournalInput,
  JournalsService,
  JournalView,
  mapLedgerError,
} from '../ledger/journals.service';
import { indiaDate } from '../posting/template';
import { nextRun } from './recurrence';
import {
  CreateJournalTemplateDto,
  CreateRecurringJournalDto,
  JournalPayloadDto,
  ListRecurringQuery,
  ListTemplatesQuery,
  UpdateJournalTemplateDto,
  UpdateRecurringJournalDto,
  UseTemplateDto,
} from './recurring.dto';
import {
  JournalPayload,
  JournalTemplate,
  RecurringProfile,
  RecurringRun,
  RecurringStatus,
  TemplateLine,
} from './recurring.entities';

/** At most this many back-dated runs per profile per scan (a schedule started long ago). */
const MAX_CATCH_UP = 24;

export interface RunSummary {
  profiles: number;
  posted: number;
  drafts: number;
  failed: number;
}

export interface RecurringProfileView extends RecurringProfile {
  runs: RecurringRun[];
}

const todayInIndia = () => indiaDate(new Date().toISOString());

/**
 * Journal templates and recurring journals (Zoho Books parity; Spec 3 recurring_profiles).
 * A recurring run with auto-post saves and posts; when its period refuses manual entries
 * (soft-closed or locked) the run is kept as a draft for the accountant instead of failing.
 */
@Injectable()
export class RecurringService {
  private readonly logger = new Logger(RecurringService.name);

  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly dataSource: DataSource,
  ) {}

  // ---------------- templates ----------------

  listTemplates(organisationId: string, query: ListTemplatesQuery): Promise<JournalTemplate[]> {
    return this.orgContext.run(organisationId, (manager) =>
      manager.find(JournalTemplate, {
        where: {
          organisationId,
          entityId: query.entityId,
          ...(query.includeInactive === 'true' ? {} : { isActive: true }),
        },
        order: { name: 'ASC' },
      }),
    );
  }

  getTemplate(organisationId: string, id: string): Promise<JournalTemplate> {
    return this.orgContext.run(organisationId, (manager) =>
      this.findTemplate(manager, organisationId, id),
    );
  }

  createTemplate(
    organisationId: string,
    dto: CreateJournalTemplateDto,
    actor: string,
  ): Promise<JournalTemplate> {
    return this.orgContext
      .run(organisationId, async (manager) => {
        await this.validatePayload(manager, organisationId, dto.entityId, dto, false);
        return manager.save(
          manager.create(JournalTemplate, {
            organisationId,
            entityId: dto.entityId,
            name: dto.name.trim(),
            ...this.payload(dto),
            isActive: true,
            createdBy: actor,
          }),
        );
      })
      .catch(duplicateName('journal template', dto.name));
  }

  updateTemplate(
    organisationId: string,
    id: string,
    dto: UpdateJournalTemplateDto,
  ): Promise<JournalTemplate> {
    return this.orgContext
      .run(organisationId, async (manager) => {
        const template = await this.findTemplate(manager, organisationId, id);
        if (template.version !== dto.version)
          throw new ConflictException(`Template ${id} was changed by someone else; reload it`);
        await this.validatePayload(manager, organisationId, template.entityId, dto, false);
        Object.assign(template, {
          name: dto.name.trim(),
          ...this.payload(dto),
          isActive: dto.isActive ?? template.isActive,
        });
        return manager.save(template);
      })
      .catch(duplicateName('journal template', dto.name));
  }

  removeTemplate(organisationId: string, id: string): Promise<void> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.findTemplate(manager, organisationId, id);
      await manager.delete(JournalTemplate, { id, organisationId });
    });
  }

  /** Creates a manual journal (draft, or posted with `post`) from a template. */
  useTemplate(
    organisationId: string,
    id: string,
    dto: UseTemplateDto,
    actor: string,
  ): Promise<JournalView> {
    return this.orgContext
      .run(organisationId, async (manager) => {
        const template = await this.findTemplate(manager, organisationId, id);
        if (!template.isActive)
          throw new BusinessRuleException(
            'template.inactive',
            `Template "${template.name}" is inactive`,
          );
        let lines = template.lines;
        if (dto.amounts) {
          if (dto.amounts.length !== lines.length)
            throw new BusinessRuleException(
              'template.amounts',
              `Give ${lines.length} amounts, one per template line, in order`,
            );
          lines = lines.map((line, i) => ({ ...line, ...dto.amounts![i] }));
        }
        const input: JournalInput = {
          entityId: template.entityId,
          journalDate: dto.journalDate,
          narration: dto.narration ?? template.narration,
          referenceNo: dto.referenceNo ?? template.referenceNo,
          notes: template.notes,
          type: template.type,
          sourceKind: JournalSource.Manual,
          sourceId: template.id,
          lines,
        };
        const journal = dto.post
          ? await this.journals.postNew(manager, organisationId, input, actor, {})
          : await this.journals.writeDraft(manager, organisationId, input, actor);
        return this.journals.view(manager, organisationId, journal.id);
      })
      .catch((error) => {
        throw mapLedgerError(error);
      });
  }

  // ---------------- recurring journals ----------------

  listRecurring(organisationId: string, query: ListRecurringQuery): Promise<RecurringProfile[]> {
    return this.orgContext.run(organisationId, (manager) =>
      manager.find(RecurringProfile, {
        where: {
          organisationId,
          entityId: query.entityId,
          ...(query.status ? { status: query.status } : {}),
        },
        order: { name: 'ASC' },
      }),
    );
  }

  getRecurring(organisationId: string, id: string): Promise<RecurringProfileView> {
    return this.orgContext.run(organisationId, async (manager) => {
      const profile = await this.findProfile(manager, organisationId, id);
      const runs = await manager.find(RecurringRun, {
        where: { organisationId, profileId: id },
        order: { runDate: 'DESC', createdAt: 'DESC' },
        take: 50,
      });
      return { ...profile, runs };
    });
  }

  createRecurring(
    organisationId: string,
    dto: CreateRecurringJournalDto,
    actor: string,
  ): Promise<RecurringProfile> {
    if (dto.endDate && dto.endDate < dto.startDate)
      throw new BusinessRuleException('recurring.range', 'End date is before the start date');
    return this.orgContext
      .run(organisationId, async (manager) => {
        await this.validatePayload(manager, organisationId, dto.entityId, dto.journal, true);
        const every = dto.every ?? 1;
        return manager.save(
          manager.create(RecurringProfile, {
            organisationId,
            entityId: dto.entityId,
            kind: 'journal',
            name: dto.name.trim(),
            template: this.payload(dto.journal),
            frequency: dto.frequency,
            every,
            startDate: dto.startDate,
            endDate: dto.endDate ?? null,
            nextRunDate: nextRun(dto.startDate, dto.frequency, every, 0, dto.endDate ?? null),
            lastRunDate: null,
            runsCount: 0,
            autoPost: dto.autoPost ?? false,
            status: RecurringStatus.Active,
            lastError: null,
            createdBy: actor,
          }),
        );
      })
      .catch(duplicateName('recurring journal', dto.name));
  }

  updateRecurring(
    organisationId: string,
    id: string,
    dto: UpdateRecurringJournalDto,
  ): Promise<RecurringProfile> {
    return this.orgContext.run(organisationId, async (manager) => {
      const profile = await this.findProfile(manager, organisationId, id);
      if (profile.version !== dto.version)
        throw new ConflictException(
          `Recurring journal ${id} was changed by someone else; reload it`,
        );
      if (dto.journal) {
        await this.validatePayload(manager, organisationId, profile.entityId, dto.journal, true);
        profile.template = this.payload(dto.journal);
      }
      if (dto.name) profile.name = dto.name.trim();
      if (dto.autoPost !== undefined) profile.autoPost = dto.autoPost;
      if (dto.endDate !== undefined) {
        if (dto.endDate !== null && dto.endDate < profile.startDate)
          throw new BusinessRuleException('recurring.range', 'End date is before the start date');
        profile.endDate = dto.endDate;
        this.reschedule(profile);
      }
      return manager.save(profile);
    });
  }

  pause(organisationId: string, id: string): Promise<RecurringProfile> {
    return this.setStatus(organisationId, id, RecurringStatus.Paused, [RecurringStatus.Active]);
  }

  /** Resuming skips the dates missed while paused, as Zoho does. */
  resume(organisationId: string, id: string): Promise<RecurringProfile> {
    return this.orgContext.run(organisationId, async (manager) => {
      const profile = await this.findProfile(manager, organisationId, id);
      if (profile.status !== RecurringStatus.Paused)
        throw new BusinessRuleException(
          'recurring.status',
          `A ${profile.status} profile cannot be resumed`,
        );
      const today = todayInIndia();
      profile.status = RecurringStatus.Active;
      this.reschedule(profile);
      while (profile.nextRunDate && profile.nextRunDate < today) {
        profile.runsCount += 1;
        this.reschedule(profile);
      }
      return manager.save(profile);
    });
  }

  stop(organisationId: string, id: string): Promise<RecurringProfile> {
    return this.setStatus(organisationId, id, RecurringStatus.Stopped, [
      RecurringStatus.Active,
      RecurringStatus.Paused,
    ]);
  }

  /** Runs this organisation's due profiles (button on the screen; tests). */
  runDueFor(organisationId: string, asOf = todayInIndia()): Promise<RunSummary> {
    assertIsoDate(asOf, 'asOf');
    return this.orgContext
      .run(organisationId, (manager) =>
        manager.query(
          `SELECT id FROM books.recurring_profiles
            WHERE organisation_id = $1 AND status = 'active' AND next_run_date <= $2`,
          [organisationId, asOf],
        ),
      )
      .then((rows: Array<{ id: string }>) =>
        this.runProfiles(
          rows.map((r) => ({ organisationId, id: r.id })),
          asOf,
        ),
      );
  }

  /** Scheduler entry point: every organisation's due profiles. */
  async runDueAll(asOf = todayInIndia()): Promise<RunSummary> {
    const due: Array<{ organisation_id: string; id: string }> = await this.dataSource.transaction(
      async (m) => {
        await m.query(`SELECT set_config('app.scheduler_scan', 'on', true)`);
        return m.query(
          `SELECT organisation_id, id FROM books.recurring_profiles
          WHERE status = 'active' AND next_run_date <= $1 ORDER BY next_run_date`,
          [asOf],
        );
      },
    );
    return this.runProfiles(
      due.map((r) => ({ organisationId: r.organisation_id, id: r.id })),
      asOf,
    );
  }

  private async runProfiles(
    due: Array<{ organisationId: string; id: string }>,
    asOf: string,
  ): Promise<RunSummary> {
    const summary: RunSummary = { profiles: 0, posted: 0, drafts: 0, failed: 0 };
    for (const { organisationId, id } of due) {
      try {
        const result = await this.orgContext.run(organisationId, (manager) =>
          this.runProfile(manager, organisationId, id, asOf),
        );
        if (!result) continue;
        summary.profiles += 1;
        summary.posted += result.posted;
        summary.drafts += result.drafts;
        summary.failed += result.failed;
      } catch (error) {
        summary.failed += 1;
        this.logger.error(`Recurring profile ${id} failed: ${(error as Error).message}`);
      }
    }
    return summary;
  }

  /** Creates every occurrence due up to `asOf`; skips the profile if another run holds it. */
  private async runProfile(
    manager: EntityManager,
    organisationId: string,
    id: string,
    asOf: string,
  ): Promise<Omit<RunSummary, 'profiles'> | null> {
    const profile = await manager
      .getRepository(RecurringProfile)
      .createQueryBuilder('p')
      .setLock('pessimistic_write')
      .setOnLocked('skip_locked')
      .where('p.id = :id AND p.organisationId = :organisationId', { id, organisationId })
      .getOne();
    if (!profile || profile.status !== RecurringStatus.Active) return null;
    const result = { posted: 0, drafts: 0, failed: 0 };
    for (let i = 0; i < MAX_CATCH_UP && profile.nextRunDate && profile.nextRunDate <= asOf; i++) {
      const runDate = profile.nextRunDate;
      const outcome = await this.runOnce(manager, organisationId, profile, runDate);
      if (outcome.outcome === 'failed') {
        result.failed += 1;
        profile.lastError = outcome.message;
        break; // retried on the next scan, e.g. once the fiscal year exists
      }
      if (outcome.outcome === 'posted') result.posted += 1;
      else result.drafts += 1;
      profile.lastError = outcome.message;
      profile.lastRunDate = runDate;
      profile.runsCount += 1;
      this.reschedule(profile);
    }
    await manager.save(profile);
    return result;
  }

  private async runOnce(
    manager: EntityManager,
    organisationId: string,
    profile: RecurringProfile,
    runDate: string,
  ): Promise<{ outcome: RecurringRun['outcome']; message: string | null }> {
    const input: JournalInput = {
      entityId: profile.entityId,
      journalDate: runDate,
      narration: profile.template.narration ?? profile.name,
      referenceNo: profile.template.referenceNo ?? null,
      notes: profile.template.notes ?? null,
      type: profile.template.type ?? JournalType.Journal,
      sourceKind: JournalSource.Recurring,
      sourceId: profile.id,
      lines: profile.template.lines,
    };
    const actor = `recurring:${profile.id}`;
    let outcome: RecurringRun['outcome'] = 'failed';
    let message: string | null = null;
    let journalId: string | null = null;
    if (profile.autoPost) {
      try {
        journalId = await savepoint(manager, async (inner) => {
          const journal = await this.journals.postNew(inner, organisationId, input, actor, {});
          return journal.id;
        });
        outcome = 'posted';
      } catch (error) {
        const mapped = mapLedgerError(error);
        if (!(mapped instanceof BusinessRuleException) || !mapped.code.startsWith('period.'))
          throw error;
        message = `Saved as draft: ${mapped.message}`;
        if (mapped.code === 'period.missing') {
          return this.recordRun(
            manager,
            organisationId,
            profile.id,
            runDate,
            'failed',
            null,
            mapped.message,
          );
        }
      }
    }
    if (outcome !== 'posted') {
      try {
        journalId = await savepoint(manager, async (inner) => {
          const draft = await this.journals.writeDraft(inner, organisationId, input, actor);
          return draft.id;
        });
        outcome = 'draft';
      } catch (error) {
        const mapped = mapLedgerError(error);
        if (!(mapped instanceof BusinessRuleException)) throw error;
        return this.recordRun(
          manager,
          organisationId,
          profile.id,
          runDate,
          'failed',
          null,
          mapped.message,
        );
      }
    }
    return this.recordRun(
      manager,
      organisationId,
      profile.id,
      runDate,
      outcome,
      journalId,
      message,
    );
  }

  private async recordRun(
    manager: EntityManager,
    organisationId: string,
    profileId: string,
    runDate: string,
    outcome: RecurringRun['outcome'],
    journalId: string | null,
    message: string | null,
  ): Promise<{ outcome: RecurringRun['outcome']; message: string | null }> {
    await manager.insert(RecurringRun, {
      organisationId,
      profileId,
      runDate,
      outcome,
      journalId,
      message,
    });
    return { outcome, message };
  }

  private reschedule(profile: RecurringProfile): void {
    profile.nextRunDate = nextRun(
      profile.startDate,
      profile.frequency,
      profile.every,
      profile.runsCount,
      profile.endDate,
    );
    if (!profile.nextRunDate && profile.status === RecurringStatus.Active)
      profile.status = RecurringStatus.Completed;
    if (profile.nextRunDate && profile.status === RecurringStatus.Completed)
      profile.status = RecurringStatus.Active;
  }

  private setStatus(
    organisationId: string,
    id: string,
    to: RecurringStatus,
    from: RecurringStatus[],
  ): Promise<RecurringProfile> {
    return this.orgContext.run(organisationId, async (manager) => {
      const profile = await this.findProfile(manager, organisationId, id);
      if (!from.includes(profile.status))
        throw new BusinessRuleException(
          'recurring.status',
          `A ${profile.status} profile cannot become ${to}`,
        );
      profile.status = to;
      return manager.save(profile);
    });
  }

  // ---------------- shared ----------------

  /** Templates may leave amounts at 0; recurring journals must be complete and balanced. */
  private async validatePayload(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    payload: JournalPayloadDto,
    complete: boolean,
  ): Promise<void> {
    const [entity] = await manager.query(
      `SELECT 1 FROM books.legal_entities WHERE id = $1 AND organisation_id = $2`,
      [entityId, organisationId],
    );
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    const lines = complete ? payload.lines : payload.lines.map(fillForCheck);
    await this.journals.validateLines(manager, organisationId, entityId, lines, {
      requireBalance: complete,
    });
  }

  private payload(dto: JournalPayloadDto): JournalPayload & { narration: string | null } {
    return {
      narration: dto.narration ?? null,
      referenceNo: dto.referenceNo ?? null,
      notes: dto.notes ?? null,
      type: dto.type ?? JournalType.Journal,
      lines: dto.lines.map((l) => ({ ...l })),
    };
  }

  private async findTemplate(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<JournalTemplate> {
    const template = await manager.findOne(JournalTemplate, { where: { id, organisationId } });
    if (!template) throw new NotFoundException(`Journal template ${id} not found`);
    return template;
  }

  private async findProfile(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<RecurringProfile> {
    const profile = await manager.findOne(RecurringProfile, { where: { id, organisationId } });
    if (!profile) throw new NotFoundException(`Recurring journal ${id} not found`);
    return profile;
  }
}

/** A template line with no amount yet still has to name a valid account; check it as 1 paisa. */
function fillForCheck(line: TemplateLine): TemplateLine {
  return line.debitPaise === 0 && line.creditPaise === 0 ? { ...line, debitPaise: 1 } : line;
}

/** Runs `work` in a savepoint so a refused posting leaves the outer transaction usable. */
async function savepoint<T>(
  manager: EntityManager,
  work: (inner: EntityManager) => Promise<T>,
): Promise<T> {
  return manager.transaction(async (inner) => {
    const result = await work(inner);
    await inner.query('SET CONSTRAINTS ALL IMMEDIATE');
    await inner.query('SET CONSTRAINTS ALL DEFERRED');
    return result;
  });
}

function duplicateName(kind: string, name: string) {
  return (error: unknown): never => {
    if (pgCode(error) === PG.uniqueViolation)
      throw new ConflictException(`A ${kind} named "${name}" already exists`);
    throw error;
  };
}
