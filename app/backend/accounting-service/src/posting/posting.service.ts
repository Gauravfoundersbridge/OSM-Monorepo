import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { sumPaise } from '../common/money';
import { OrgContext } from '../common/org-context.service';
import { AccountsService } from '../ledger/accounts.service';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType, PeriodStatus } from '../ledger/entities/ledger.enums';
import { dayBefore } from '../ledger/fiscal-calendar';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { PeriodsService } from '../ledger/periods.service';
import {
  EventEnvelopeDto,
  InstallRuleInput,
  ListExceptionsQuery,
  ListRulesQuery,
  SimulateDto,
} from './posting.dto';
import {
  ExceptionReason,
  ExceptionStatus,
  InboxEvent,
  InboxStatus,
  PostingException,
  PostingRule,
} from './posting.entities';
import {
  Conditions,
  EvaluatedLine,
  evaluate,
  EventEnvelope,
  matches,
  PostingTemplate,
  TemplateError,
  templateProblems,
} from './template';

/**
 * Code that runs with the posting engine (B7): built-in handlers for events whose Books
 * document owns its journal (a warehouse GRN is a Goods Received note), and writers that
 * record the document a posted event stands for (an OMS order becomes a Books invoice).
 * Both run inside the event's savepoint, so a failure leaves neither journal nor document.
 */
export interface EventDocumentsPort {
  handles(eventType: string): boolean;
  handle(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
    actor: string,
  ): Promise<Journal>;
  afterPost(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
    journal: Journal,
    actor: string,
  ): Promise<void>;
}
export const EVENT_DOCUMENTS = Symbol('EVENT_DOCUMENTS');

export interface IngestResult {
  eventId: string;
  outcome: 'posted' | 'exception' | 'duplicate' | 'ignored' | 'skipped';
  journalId: string | null;
  exceptionId: string | null;
  reason?: ExceptionReason;
}

export interface SimulatedLine extends EvaluatedLine {
  accountId: string | null;
  accountCode: string | null;
  accountName: string | null;
}

export interface SimulationResult {
  eventId: string;
  ok: boolean;
  journalDate?: string;
  narration?: string | null;
  lines?: SimulatedLine[];
  totals?: { debit: number; credit: number };
  problem?: { reason: ExceptionReason; detail: string };
}

export interface ExceptionPage {
  items: PostingException[];
  total: number;
  page: number;
  pageSize: number;
}

/** Raised inside processing; becomes a posting exception row, never a plug. */
class PostingProblem extends Error {
  constructor(
    readonly reason: ExceptionReason,
    message: string,
    readonly rule?: PostingRule,
  ) {
    super(message);
  }
}

/** Defaults for `settings.*` in rule conditions; a company changes them in Posting settings. */
export const DEFAULT_POSTING_SETTINGS = {
  /** Website prepaid and COD revenue: at dispatch (invoice) or at delivery. */
  revenue_recognition: 'dispatch',
  /** Recon recoveries: as recovery income, or as a reduction of the original expense. */
  recovery_posting: 'income',
} as const;

/**
 * A document writer's refusal (unknown GST registration, missing invoice for a return)
 * becomes an invalid_payload exception with the writer's message; a period or journal
 * refusal keeps its usual mapping in `toProblem`.
 */
function documentProblem(error: unknown, rule?: PostingRule): unknown {
  const mapped = mapLedgerError(error);
  if (mapped instanceof BusinessRuleException && /^(period|journal)\./.test(mapped.code))
    return mapped;
  if (
    mapped instanceof BusinessRuleException ||
    mapped instanceof BusinessRulesException ||
    mapped instanceof NotFoundException
  )
    return new PostingProblem(ExceptionReason.InvalidPayload, mapped.message, rule);
  return error;
}

/** Suffix of events that undo an earlier one (Spec 3 §9: a reversed event reverses its journal). */
const REVERSAL_SUFFIX = '.reversed';

@Injectable()
export class PostingService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly accounts: AccountsService,
    private readonly periods: PeriodsService,
    private readonly journals: JournalsService,
    @Optional() @Inject(EVENT_DOCUMENTS) private readonly documents?: EventDocumentsPort,
  ) {}

  /** Company posting settings, visible to rule conditions as `settings.*` (B7). */
  async settingsOf(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<Record<string, unknown>> {
    const [row] = await manager.query(
      `SELECT posting_settings FROM books.legal_entities WHERE id = $1 AND organisation_id = $2`,
      [entityId, organisationId],
    );
    return { ...DEFAULT_POSTING_SETTINGS, ...(row?.posting_settings ?? {}) };
  }

  // ---------------- rules ----------------

  listRules(organisationId: string, query: ListRulesQuery): Promise<PostingRule[]> {
    return this.orgContext.run(organisationId, (manager) => {
      const qb = manager
        .getRepository(PostingRule)
        .createQueryBuilder('r')
        .where('r.organisationId = :organisationId AND r.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        });
      if (query.eventType) qb.andWhere('r.eventType = :eventType', { eventType: query.eventType });
      if (query.includeInactive !== 'true') qb.andWhere('r.isActive');
      return qb
        .orderBy('r.eventType')
        .addOrderBy('r.priority')
        .addOrderBy('r.version', 'DESC')
        .getMany();
    });
  }

  /**
   * Saves a rule. A rule whose event type and name already exist becomes the next version:
   * the open-ended previous version is closed the day before the new one starts, so the
   * history keeps computing with the rule of its day.
   */
  createRule(organisationId: string, dto: InstallRuleInput, actor: string): Promise<PostingRule> {
    const problems = templateProblems(dto.template, dto.conditions);
    if (problems.length)
      throw new BusinessRuleException('posting_rule.invalid', problems.join('; '));
    return this.orgContext.run(organisationId, async (manager) => {
      const [entity] = await manager.query(
        `SELECT 1 FROM books.legal_entities WHERE id = $1 AND organisation_id = $2`,
        [dto.entityId, organisationId],
      );
      if (!entity) throw new NotFoundException(`Legal entity ${dto.entityId} not found`);
      const previous = await manager
        .getRepository(PostingRule)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where(
          'r.organisationId = :organisationId AND r.entityId = :entityId AND r.eventType = :eventType AND r.name = :name',
          { organisationId, entityId: dto.entityId, eventType: dto.eventType, name: dto.name },
        )
        .orderBy('r.version', 'DESC')
        .getMany();
      const latest = previous[0];
      if (latest && latest.isActive && latest.effectiveFrom >= dto.effectiveFrom)
        throw new BusinessRuleException(
          'posting_rule.effective_from',
          `Version ${latest.version} starts ${latest.effectiveFrom}; a new version must start later`,
        );
      for (const rule of previous)
        if (rule.isActive && (rule.effectiveTo === null || rule.effectiveTo >= dto.effectiveFrom)) {
          rule.effectiveTo = dayBefore(dto.effectiveFrom);
          await manager.save(rule);
        }
      return manager.save(
        manager.create(PostingRule, {
          organisationId,
          entityId: dto.entityId,
          eventType: dto.eventType,
          name: dto.name,
          priority: dto.priority ?? latest?.priority ?? 100,
          conditions: dto.conditions ?? {},
          template: dto.template,
          version: (latest?.version ?? 0) + 1,
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: null,
          isActive: true,
          defaultKey: dto.defaultKey ?? latest?.defaultKey ?? null,
          createdBy: actor,
        }),
      );
    });
  }

  deactivateRule(organisationId: string, id: string): Promise<PostingRule> {
    return this.orgContext.run(organisationId, async (manager) => {
      const rule = await manager.findOne(PostingRule, { where: { id, organisationId } });
      if (!rule) throw new NotFoundException(`Posting rule ${id} not found`);
      rule.isActive = false;
      return manager.save(rule);
    });
  }

  /** The last journals a rule produced (Spec 3 §9: shown on the mapping screen). */
  ruleJournals(organisationId: string, id: string, limit = 20): Promise<Journal[]> {
    return this.orgContext.run(organisationId, (manager) =>
      manager.find(Journal, {
        where: { organisationId, postingRuleId: id },
        order: { postedAt: 'DESC' },
        take: limit,
      }),
    );
  }

  /** Runs a rule (saved or candidate) against events without writing anything. */
  simulate(organisationId: string, dto: SimulateDto): Promise<SimulationResult[]> {
    return this.orgContext.run(organisationId, async (manager) => {
      let template: PostingTemplate | undefined = dto.template;
      let conditions: Conditions | undefined = dto.conditions;
      let eventType: string | undefined;
      if (dto.ruleId) {
        const rule = await manager.findOne(PostingRule, {
          where: { id: dto.ruleId, organisationId },
        });
        if (!rule) throw new NotFoundException(`Posting rule ${dto.ruleId} not found`);
        template ??= rule.template;
        conditions ??= rule.conditions;
        eventType = rule.eventType;
      }
      if (!template) throw new BadRequestException('Give ruleId or template');
      const problems = templateProblems(template, conditions);
      if (problems.length)
        throw new BusinessRuleException('posting_rule.invalid', problems.join('; '));
      let events: EventEnvelope[] = (dto.events as EventEnvelope[] | undefined) ?? [];
      if (!dto.events) {
        if (!eventType) throw new BadRequestException('Give events when simulating a template');
        const rows = await manager.find(InboxEvent, {
          where: { organisationId, eventType, entityId: dto.entityId },
          order: { occurredAt: 'DESC' },
          take: dto.limit ?? 50,
        });
        events = rows.map((r) => r.payload as unknown as EventEnvelope);
      }
      const results: SimulationResult[] = [];
      const settings = await this.settingsOf(manager, organisationId, dto.entityId);
      for (const event of events) {
        if (!matches(conditions, { ...event, settings })) {
          results.push({
            eventId: event.id,
            ok: false,
            problem: {
              reason: ExceptionReason.NoRule,
              detail: 'Conditions do not match this event',
            },
          });
          continue;
        }
        if (template.noJournal) {
          results.push({
            eventId: event.id,
            ok: true,
            narration: 'Posts nothing',
            lines: [],
            totals: { debit: 0, credit: 0 },
          });
          continue;
        }
        try {
          const evaluation = evaluate(template, event);
          const lines: SimulatedLine[] = [];
          for (const line of evaluation.lines) {
            const account = await this.accounts.resolve(
              manager,
              organisationId,
              dto.entityId,
              line.accountRef,
            );
            lines.push({
              ...line,
              accountId: account?.id ?? null,
              accountCode: account?.code ?? null,
              accountName: account?.name ?? null,
            });
          }
          const totals = {
            debit: sumPaise(lines.map((l) => l.debitPaise)),
            credit: sumPaise(lines.map((l) => l.creditPaise)),
          };
          const missing = lines.find((l) => !l.accountId);
          const problem = missing
            ? {
                reason: ExceptionReason.MissingAccount,
                detail: `No account for "${missing.accountRef}"`,
              }
            : totals.debit !== totals.credit
              ? {
                  reason: ExceptionReason.Unbalanced,
                  detail: `Debits ${totals.debit} credits ${totals.credit}`,
                }
              : undefined;
          results.push({
            eventId: event.id,
            ok: !problem,
            journalDate: evaluation.journalDate,
            narration: evaluation.narration,
            lines,
            totals,
            problem,
          });
        } catch (error) {
          if (!(error instanceof TemplateError)) throw error;
          results.push({
            eventId: event.id,
            ok: false,
            problem: { reason: ExceptionReason.InvalidPayload, detail: error.message },
          });
        }
      }
      return results;
    });
  }

  // ---------------- events ----------------

  /**
   * Receives one event. Idempotent on the event id: a repeat returns what happened the
   * first time. The event is stored before posting, so a failure becomes an exception
   * row that can be replayed after the mapping is fixed.
   */
  ingest(
    organisationId: string,
    envelope: EventEnvelopeDto,
    actor = 'system',
  ): Promise<IngestResult> {
    if (envelope.organisation_id && envelope.organisation_id.toLowerCase() !== organisationId)
      throw new BadRequestException('Event organisation_id does not match x-organisation-id');
    return this.orgContext.run(organisationId, async (manager) => {
      const inserted = await manager.query(
        `INSERT INTO books.event_inbox (organisation_id, event_id, event_type, entity_id, occurred_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (organisation_id, event_id) DO NOTHING
         RETURNING event_id`,
        [
          organisationId,
          envelope.id,
          envelope.type,
          envelope.entity_id,
          envelope.occurred_at,
          JSON.stringify(envelope),
        ],
      );
      if (!inserted.length) return this.previousOutcome(manager, organisationId, envelope.id);
      const inbox = await manager.findOneOrFail(InboxEvent, {
        where: { organisationId, eventId: envelope.id },
      });
      return this.process(manager, organisationId, inbox, actor);
    });
  }

  replay(
    organisationId: string,
    exceptionId: string,
    actor: string,
    postingDate?: string,
  ): Promise<IngestResult> {
    return this.orgContext.run(organisationId, async (manager) => {
      const exception = await manager
        .getRepository(PostingException)
        .createQueryBuilder('e')
        .setLock('pessimistic_write')
        .where('e.id = :id AND e.organisationId = :organisationId', {
          id: exceptionId,
          organisationId,
        })
        .getOne();
      if (!exception) throw new NotFoundException(`Posting exception ${exceptionId} not found`);
      if (exception.status !== ExceptionStatus.Open)
        throw new BusinessRuleException(
          'posting_exception.closed',
          `Exception is ${exception.status}`,
        );
      const inbox = await manager.findOneOrFail(InboxEvent, {
        where: { organisationId, eventId: exception.eventId },
      });
      return this.process(manager, organisationId, inbox, actor, postingDate);
    });
  }

  ignore(
    organisationId: string,
    exceptionId: string,
    actor: string,
    reason: string,
  ): Promise<PostingException> {
    return this.orgContext.run(organisationId, async (manager) => {
      const exception = await manager.findOne(PostingException, {
        where: { id: exceptionId, organisationId },
      });
      if (!exception) throw new NotFoundException(`Posting exception ${exceptionId} not found`);
      if (exception.status !== ExceptionStatus.Open)
        throw new BusinessRuleException(
          'posting_exception.closed',
          `Exception is ${exception.status}`,
        );
      Object.assign(exception, {
        status: ExceptionStatus.Ignored,
        resolvedBy: actor,
        resolvedAt: new Date(),
        resolution: reason,
      });
      await manager.update(
        InboxEvent,
        { organisationId, eventId: exception.eventId },
        { status: InboxStatus.Ignored, processedAt: new Date() },
      );
      return manager.save(exception);
    });
  }

  listExceptions(organisationId: string, query: ListExceptionsQuery): Promise<ExceptionPage> {
    return this.orgContext.run(organisationId, async (manager) => {
      const qb = manager
        .getRepository(PostingException)
        .createQueryBuilder('e')
        .where('e.organisationId = :organisationId', { organisationId });
      if (query.status) qb.andWhere('e.status = :status', { status: query.status });
      if (query.entityId) qb.andWhere('e.entityId = :entityId', { entityId: query.entityId });
      if (query.eventType) qb.andWhere('e.eventType = :eventType', { eventType: query.eventType });
      const [items, total] = await qb
        .orderBy('e.createdAt', 'DESC')
        .skip((query.page - 1) * query.pageSize)
        .take(query.pageSize)
        .getManyAndCount();
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  // ---------------- engine ----------------

  private async process(
    manager: EntityManager,
    organisationId: string,
    inbox: InboxEvent,
    actor: string,
    postingDate?: string,
  ): Promise<IngestResult> {
    const event = inbox.payload as unknown as EventEnvelope;
    try {
      // Savepoint: a failure inside posting rolls back the journal but keeps the inbox row.
      const journal = await manager.transaction(async (inner) => {
        const posted = await this.post(inner, organisationId, event, actor, postingDate);
        await inner.query('SET CONSTRAINTS ALL IMMEDIATE');
        await inner.query('SET CONSTRAINTS ALL DEFERRED');
        return posted;
      });
      if (!journal) {
        await manager.update(
          InboxEvent,
          { organisationId, eventId: event.id },
          { status: InboxStatus.Skipped, processedAt: new Date() },
        );
        await this.resolveOpen(
          manager,
          organisationId,
          event.id,
          null,
          actor,
          'Rule posts nothing',
        );
        return { eventId: event.id, outcome: 'skipped', journalId: null, exceptionId: null };
      }
      await manager.update(
        InboxEvent,
        { organisationId, eventId: event.id },
        { status: InboxStatus.Posted, journalId: journal.id, processedAt: new Date() },
      );
      await this.resolveOpen(
        manager,
        organisationId,
        event.id,
        journal.id,
        actor,
        postingDate ? `Posted on ${postingDate}` : 'Posted on replay',
      );
      return { eventId: event.id, outcome: 'posted', journalId: journal.id, exceptionId: null };
    } catch (raw) {
      const problem = this.toProblem(raw);
      if (!problem) throw raw;
      const exception = await this.recordException(manager, organisationId, inbox, problem);
      return {
        eventId: event.id,
        outcome: 'exception',
        journalId: null,
        exceptionId: exception.id,
        reason: problem.reason,
      };
    }
  }

  private async resolveOpen(
    manager: EntityManager,
    organisationId: string,
    eventId: string,
    journalId: string | null,
    actor: string,
    resolution: string,
  ): Promise<void> {
    const open = await manager.findOne(PostingException, { where: { organisationId, eventId } });
    if (!open) return;
    Object.assign(open, {
      status: ExceptionStatus.Resolved,
      journalId,
      resolvedBy: actor,
      resolvedAt: new Date(),
      resolution,
      attempts: open.attempts + 1,
    });
    await manager.save(open);
  }

  private async post(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
    actor: string,
    postingDate?: string,
  ): Promise<Journal | null> {
    const rule = await this.findRule(manager, organisationId, event);
    if (!rule && this.documents?.handles(event.type)) {
      try {
        return await this.documents.handle(manager, organisationId, event, actor);
      } catch (error) {
        throw documentProblem(error);
      }
    }
    if (rule?.template.noJournal) return null;
    if (!rule) {
      if (event.type.endsWith(REVERSAL_SUFFIX))
        return this.reverseEvent(manager, organisationId, event, actor, postingDate);
      throw new PostingProblem(
        ExceptionReason.NoRule,
        `No active posting rule for ${event.type} matches this event`,
      );
    }
    let evaluation;
    try {
      evaluation = evaluate(rule.template, event, postingDate);
    } catch (error) {
      if (error instanceof TemplateError)
        throw new PostingProblem(ExceptionReason.InvalidPayload, error.message, rule);
      throw error;
    }
    const lines = [];
    for (const line of evaluation.lines) {
      const account = await this.accounts.resolve(
        manager,
        organisationId,
        event.entity_id,
        line.accountRef,
      );
      if (!account)
        throw new PostingProblem(
          ExceptionReason.MissingAccount,
          `No active account for "${line.accountRef}"`,
          rule,
        );
      lines.push({
        accountId: account.id,
        debitPaise: line.debitPaise,
        creditPaise: line.creditPaise,
        partyId: line.partyId,
        locationId: line.locationId,
        taxCode: line.taxCode,
        subLedgerKind: line.subLedgerKind,
        subLedgerId: line.subLedgerId,
        description: line.description,
        dimensions: line.dimensions,
      });
    }
    const debit = sumPaise(lines.map((l) => l.debitPaise));
    const credit = sumPaise(lines.map((l) => l.creditPaise));
    if (debit !== credit || lines.length < 2 || debit === 0)
      throw new PostingProblem(
        ExceptionReason.Unbalanced,
        `Rule "${rule.name}" v${rule.version} gives debits ${debit} and credits ${credit} paise over ${lines.length} line(s)`,
        rule,
      );
    await this.assertPeriod(manager, organisationId, event.entity_id, evaluation.journalDate, rule);
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: event.entity_id,
        journalDate: evaluation.journalDate,
        narration: evaluation.narration ?? `${event.type} ${event.aggregate?.id ?? event.id}`,
        type: JournalType.Automatic,
        sourceKind: JournalSource.Automatic,
        sourceId: evaluation.sourceId ?? event.aggregate?.id ?? null,
        eventId: event.id,
        eventType: event.type,
        postingRuleId: rule.id,
        ruleVersion: rule.version,
        lines,
      },
      actor,
      { automatic: true },
    );
    // Documents come with the §9 defaults (and the accountant's later versions of them);
    // a rule made by hand posts its journal only.
    if (this.documents && rule.defaultKey) {
      try {
        await this.documents.afterPost(manager, organisationId, event, journal, actor);
      } catch (error) {
        throw documentProblem(error, rule);
      }
    }
    return journal;
  }

  /** `*.reversed` with `data.reverses_event_id`: reverse the journal that event produced. */
  private async reverseEvent(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
    actor: string,
    postingDate?: string,
  ): Promise<Journal> {
    const original = event.data?.reverses_event_id;
    if (typeof original !== 'string')
      throw new PostingProblem(
        ExceptionReason.NoRule,
        `${event.type} has no rule and no data.reverses_event_id`,
      );
    const journal = await manager.findOne(Journal, {
      where: { organisationId, eventId: original },
    });
    if (!journal)
      throw new PostingProblem(
        ExceptionReason.InvalidPayload,
        `Event ${original} has no posted journal to reverse`,
      );
    // A locked original period surfaces as period.locked and becomes a locked_period exception.
    return this.journals.reverseIn(
      manager,
      organisationId,
      journal.id,
      { reason: `${event.type} ${event.id}`, date: postingDate },
      actor,
    );
  }

  private async assertPeriod(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    date: string,
    rule: PostingRule,
  ): Promise<void> {
    const period = await this.periods.periodFor(manager, organisationId, entityId, date);
    if (!period)
      throw new PostingProblem(
        ExceptionReason.NoPeriod,
        `No accounting period covers ${date}`,
        rule,
      );
    if (period.status === PeriodStatus.Locked) {
      const next = await this.periods.firstOpenFrom(manager, organisationId, entityId, date);
      throw new PostingProblem(
        ExceptionReason.LockedPeriod,
        `Period ${period.name} is locked.` +
          (next
            ? ` Replay with postingDate ${next.periodStart} to post in ${next.name}, or reopen ${period.name}.`
            : ''),
        rule,
      );
    }
  }

  private async findRule(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
  ): Promise<PostingRule | null> {
    let date: string;
    try {
      date = evaluate({ lines: [] }, event).journalDate;
    } catch {
      throw new PostingProblem(
        ExceptionReason.InvalidPayload,
        `occurred_at ${event.occurred_at} is not a date`,
      );
    }
    const candidates = await manager
      .getRepository(PostingRule)
      .createQueryBuilder('r')
      .where(
        'r.organisationId = :organisationId AND r.entityId = :entityId AND r.eventType = :type',
        {
          organisationId,
          entityId: event.entity_id,
          type: event.type,
        },
      )
      .andWhere(
        'r.isActive AND r.effectiveFrom <= :date AND (r.effectiveTo IS NULL OR r.effectiveTo >= :date)',
        {
          date,
        },
      )
      .orderBy('r.priority', 'ASC')
      .addOrderBy('r.version', 'DESC')
      .getMany();
    if (!candidates.length) return null;
    const scope = {
      ...event,
      settings: await this.settingsOf(manager, organisationId, event.entity_id),
    };
    return candidates.find((rule) => matches(rule.conditions, scope)) ?? null;
  }

  private toProblem(error: unknown): PostingProblem | null {
    if (error instanceof PostingProblem) return error;
    const mapped = mapLedgerError(error);
    if (mapped instanceof BusinessRuleException) {
      const reason = mapped.code.startsWith('period.locked')
        ? ExceptionReason.LockedPeriod
        : mapped.code.startsWith('period.')
          ? ExceptionReason.NoPeriod
          : mapped.code === 'journal.unbalanced' || mapped.code === 'journal.zero'
            ? ExceptionReason.Unbalanced
            : mapped.code.startsWith('journal.account')
              ? ExceptionReason.MissingAccount
              : ExceptionReason.InvalidPayload;
      return new PostingProblem(reason, mapped.message);
    }
    return null;
  }

  private async recordException(
    manager: EntityManager,
    organisationId: string,
    inbox: InboxEvent,
    problem: PostingProblem,
  ): Promise<PostingException> {
    await manager.update(
      InboxEvent,
      { organisationId, eventId: inbox.eventId },
      { status: InboxStatus.Exception, processedAt: new Date() },
    );
    const existing = await manager.findOne(PostingException, {
      where: { organisationId, eventId: inbox.eventId },
    });
    const fields = {
      reason: problem.reason,
      detail: problem.message.slice(0, 4000),
      attemptedRuleId: problem.rule?.id ?? null,
      attemptedRuleVersion: problem.rule?.version ?? null,
      status: ExceptionStatus.Open,
    };
    if (existing) {
      Object.assign(existing, fields, { attempts: existing.attempts + 1 });
      return manager.save(existing);
    }
    return manager.save(
      manager.create(PostingException, {
        organisationId,
        entityId: inbox.entityId,
        eventId: inbox.eventId,
        eventType: inbox.eventType,
        attempts: 1,
        journalId: null,
        resolvedBy: null,
        resolvedAt: null,
        resolution: null,
        ...fields,
      }),
    );
  }

  private async previousOutcome(
    manager: EntityManager,
    organisationId: string,
    eventId: string,
  ): Promise<IngestResult> {
    const inbox = await manager.findOneOrFail(InboxEvent, { where: { organisationId, eventId } });
    const exception = await manager.findOne(PostingException, {
      where: { organisationId, eventId },
    });
    return {
      eventId,
      outcome:
        inbox.status === InboxStatus.Ignored
          ? 'ignored'
          : inbox.status === InboxStatus.Skipped
            ? 'skipped'
            : 'duplicate',
      journalId: inbox.journalId,
      exceptionId: exception?.id ?? null,
      reason: exception?.status === ExceptionStatus.Open ? exception.reason : undefined,
    };
  }
}
