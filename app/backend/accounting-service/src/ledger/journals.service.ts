import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode, pgMessage } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { escapeLike } from './accounts.service';
import {
  CreateJournalDto,
  JournalLineDto,
  ListJournalsQuery,
  ReverseJournalDto,
  UpdateJournalDto,
} from './dto/journal.dto';
import { Account } from './entities/account.entity';
import { Journal, JournalLine } from './entities/journal.entity';
import { JournalSource, JournalStatus, JournalType, PeriodStatus } from './entities/ledger.enums';
import { Period } from './entities/period.entity';
import { journalProblems, journalTotals, reversedLines, toBasePaise } from './journal-rules';
import { NumberingService } from './numbering.service';
import { PeriodsService } from './periods.service';

export type LineInput = JournalLineDto;

/** Everything needed to write a journal; documents and the posting engine build these. */
export interface JournalInput {
  entityId: string;
  journalDate: string;
  narration?: string | null;
  referenceNo?: string | null;
  notes?: string | null;
  type?: JournalType;
  sourceKind: JournalSource;
  sourceId?: string | null;
  eventId?: string | null;
  eventType?: string | null;
  postingRuleId?: string | null;
  ruleVersion?: number | null;
  currency?: string;
  exchangeRate?: string;
  reversalOfId?: string | null;
  reversalReason?: string | null;
  lines: LineInput[];
}

export interface PostOptions {
  /** Automatic postings may land in a soft-closed period, flagged late (Spec 3 §4). */
  automatic?: boolean;
}

export interface JournalPage {
  items: Journal[];
  total: number;
  page: number;
  pageSize: number;
}

export interface JournalLineView extends JournalLine {
  accountCode: string;
  accountName: string;
}

export interface BulkResult {
  id: string;
  ok: boolean;
  journalNo?: string | null;
  error?: string;
}

export interface JournalView extends Journal {
  lines: JournalLineView[];
}

@Injectable()
export class JournalsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly periods: PeriodsService,
    private readonly numbering: NumberingService,
  ) {}

  // ---------- manual journals (HTTP) ----------

  create(organisationId: string, dto: CreateJournalDto, actor: string): Promise<JournalView> {
    return this.run(organisationId, async (manager) => {
      const input = this.fromDto(dto);
      const journal = await this.writeDraft(manager, organisationId, input, actor);
      if (dto.post) await this.postDraft(manager, organisationId, journal, actor, {});
      return this.view(manager, organisationId, journal.id);
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateJournalDto,
    actor: string,
  ): Promise<JournalView> {
    return this.run(organisationId, async (manager) => {
      const existing = await this.lockJournal(manager, organisationId, id);
      this.assertDraft(existing);
      if (existing.version !== dto.version)
        throw new ConflictException(`Journal ${id} was changed by someone else; reload it`);
      if (existing.sourceKind !== JournalSource.Manual)
        throw new BusinessRuleException('journal.not_manual', 'Only manual drafts can be edited');
      const input = this.fromDto(dto);
      if (input.entityId !== existing.entityId)
        throw new BusinessRuleException('journal.entity_change', 'A journal cannot move entity');
      await this.validateLines(manager, organisationId, input.entityId, input.lines, {
        requireBalance: false,
      });
      const period = await this.requirePeriod(
        manager,
        organisationId,
        input.entityId,
        input.journalDate,
      );
      await manager.delete(JournalLine, { journalId: id, organisationId });
      Object.assign(existing, {
        journalDate: input.journalDate,
        periodId: period.id,
        narration: input.narration ?? null,
        referenceNo: input.referenceNo ?? null,
        notes: input.notes ?? null,
        type: input.type ?? JournalType.Journal,
        currency: input.currency ?? 'INR',
        exchangeRate: input.exchangeRate ?? '1',
        ...this.totals(input.lines),
      });
      const saved = await manager.save(existing);
      await this.insertLines(manager, organisationId, saved, input.lines);
      if (dto.post) await this.postDraft(manager, organisationId, saved, actor, {});
      return this.view(manager, organisationId, id);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const journal = await this.lockJournal(manager, organisationId, id);
      this.assertDraft(journal);
      await manager.delete(Journal, { id, organisationId });
    });
  }

  post(organisationId: string, id: string, actor: string): Promise<JournalView> {
    return this.run(organisationId, async (manager) => {
      const journal = await this.lockJournal(manager, organisationId, id);
      this.assertDraft(journal);
      await this.postDraft(manager, organisationId, journal, actor, {});
      return this.view(manager, organisationId, id);
    });
  }

  reverse(
    organisationId: string,
    id: string,
    dto: ReverseJournalDto,
    actor: string,
  ): Promise<JournalView> {
    return this.run(organisationId, async (manager) => {
      const reversal = await this.reverseIn(manager, organisationId, id, dto, actor);
      return this.view(manager, organisationId, reversal.id);
    });
  }

  /** Zoho "Clone": a new manual draft with the same lines (any source, any status). */
  clone(
    organisationId: string,
    id: string,
    journalDate: string | undefined,
    actor: string,
  ): Promise<JournalView> {
    return this.run(organisationId, async (manager) => {
      const original = await this.view(manager, organisationId, id);
      const draft = await this.writeDraft(
        manager,
        organisationId,
        {
          entityId: original.entityId,
          journalDate: journalDate ?? original.journalDate,
          narration: original.narration,
          referenceNo: original.referenceNo,
          notes: original.notes,
          type: original.type === JournalType.Automatic ? JournalType.Journal : original.type,
          sourceKind: JournalSource.Manual,
          currency: original.currency,
          exchangeRate: original.exchangeRate,
          lines: original.lines.map((l) => this.lineInput(l)),
        },
        actor,
      );
      return this.view(manager, organisationId, draft.id);
    });
  }

  /** Posts several drafts; each one succeeds or fails on its own. */
  async bulkPost(organisationId: string, ids: string[], actor: string): Promise<BulkResult[]> {
    const results: BulkResult[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        const posted = await this.post(organisationId, id, actor);
        results.push({ id, ok: true, journalNo: posted.journalNo });
      } catch (error) {
        results.push({ id, ok: false, error: describe(error) });
      }
    }
    return results;
  }

  async bulkDelete(organisationId: string, ids: string[]): Promise<BulkResult[]> {
    const results: BulkResult[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        await this.remove(organisationId, id);
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, error: describe(error) });
      }
    }
    return results;
  }

  get(organisationId: string, id: string): Promise<JournalView> {
    return this.orgContext.run(organisationId, (manager) => this.view(manager, organisationId, id));
  }

  list(organisationId: string, query: ListJournalsQuery): Promise<JournalPage> {
    return this.orgContext.run(organisationId, async (manager) => {
      const qb = manager
        .getRepository(Journal)
        .createQueryBuilder('j')
        .where('j.organisationId = :organisationId AND j.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        });
      if (query.status) qb.andWhere('j.status = :status', { status: query.status });
      if (query.sourceKind)
        qb.andWhere('j.sourceKind = :sourceKind', { sourceKind: query.sourceKind });
      if (query.from) qb.andWhere('j.journalDate >= :from', { from: query.from });
      if (query.to) qb.andWhere('j.journalDate <= :to', { to: query.to });
      if (query.search)
        qb.andWhere('(j.journalNo ILIKE :s OR j.referenceNo ILIKE :s OR j.narration ILIKE :s)', {
          s: `%${escapeLike(query.search)}%`,
        });
      if (query.accountId)
        qb.andWhere(
          'EXISTS (SELECT 1 FROM books.journal_lines l WHERE l.journal_id = j.id AND l.account_id = :accountId)',
          { accountId: query.accountId },
        );
      const [items, total] = await qb
        .orderBy('j.journalDate', 'DESC')
        .addOrderBy('j.createdAt', 'DESC')
        .skip((query.page - 1) * query.pageSize)
        .take(query.pageSize)
        .getManyAndCount();
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  // ---------- building blocks shared with the posting engine ----------

  /** Writes and posts a journal in the caller's transaction. */
  async postNew(
    manager: EntityManager,
    organisationId: string,
    input: JournalInput,
    actor: string,
    options: PostOptions,
  ): Promise<Journal> {
    const draft = await this.writeDraft(manager, organisationId, input, actor);
    return this.postDraft(manager, organisationId, draft, actor, options);
  }

  async reverseIn(
    manager: EntityManager,
    organisationId: string,
    id: string,
    dto: ReverseJournalDto,
    actor: string,
  ): Promise<Journal> {
    const original = await this.lockJournal(manager, organisationId, id);
    if (original.status !== JournalStatus.Posted)
      throw new BusinessRuleException(
        'journal.not_reversible',
        `Only posted journals can be reversed; this one is ${original.status}`,
      );
    if (!dto.reason?.trim())
      throw new BusinessRuleException('journal.reason_required', 'A reversal needs a reason');
    const lines = await manager.find(JournalLine, {
      where: { journalId: id, organisationId },
      order: { lineNo: 'ASC' },
    });
    const reversal = await this.postNew(
      manager,
      organisationId,
      {
        entityId: original.entityId,
        journalDate: dto.date ?? original.journalDate,
        narration: `Reversal of ${original.journalNo}: ${dto.reason.trim()}`,
        type: original.type,
        sourceKind: JournalSource.Reversal,
        sourceId: original.id,
        currency: original.currency,
        exchangeRate: original.exchangeRate,
        reversalOfId: original.id,
        reversalReason: dto.reason.trim(),
        lines: reversedLines(lines.map((l) => this.lineInput(l))),
      },
      actor,
      { automatic: original.sourceKind === JournalSource.Automatic },
    );
    original.status = JournalStatus.Reversed;
    original.reversedById = reversal.id;
    await manager.save(original);
    return reversal;
  }

  async view(manager: EntityManager, organisationId: string, id: string): Promise<JournalView> {
    const journal = await manager.findOne(Journal, { where: { id, organisationId } });
    if (!journal) throw new NotFoundException(`Journal ${id} not found`);
    const lines: JournalLineView[] = await manager
      .getRepository(JournalLine)
      .createQueryBuilder('l')
      .innerJoin(Account, 'a', 'a.id = l.accountId')
      .addSelect(['a.code', 'a.name'])
      .where('l.journalId = :id AND l.organisationId = :organisationId', { id, organisationId })
      .orderBy('l.lineNo', 'ASC')
      .getRawAndEntities()
      .then(({ entities, raw }) =>
        entities.map((line, i) => ({
          ...line,
          accountCode: raw[i].a_code as string,
          accountName: raw[i].a_name as string,
        })),
      );
    return { ...journal, lines };
  }

  // ---------- internals ----------

  /** Saves a draft journal in the caller's transaction (templates, recurring runs). */
  async writeDraft(
    manager: EntityManager,
    organisationId: string,
    input: JournalInput,
    actor: string,
  ): Promise<Journal> {
    await this.validateLines(manager, organisationId, input.entityId, input.lines, {
      requireBalance: false,
    });
    const period = await this.requirePeriod(
      manager,
      organisationId,
      input.entityId,
      input.journalDate,
    );
    const journal = await manager.save(
      manager.create(Journal, {
        organisationId,
        entityId: input.entityId,
        journalNo: null,
        journalDate: input.journalDate,
        periodId: period.id,
        type: input.type ?? JournalType.Journal,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId ?? null,
        eventId: input.eventId ?? null,
        eventType: input.eventType ?? null,
        postingRuleId: input.postingRuleId ?? null,
        ruleVersion: input.ruleVersion ?? null,
        narration: input.narration ?? null,
        referenceNo: input.referenceNo ?? null,
        notes: input.notes ?? null,
        currency: input.currency ?? 'INR',
        exchangeRate: input.exchangeRate ?? '1',
        status: JournalStatus.Draft,
        reversalOfId: input.reversalOfId ?? null,
        reversedById: null,
        reversalReason: input.reversalReason ?? null,
        isLatePosting: false,
        postedAt: null,
        postedBy: null,
        createdBy: actor,
        ...this.totals(input.lines),
      }),
    );
    await this.insertLines(manager, organisationId, journal, input.lines);
    return journal;
  }

  private async postDraft(
    manager: EntityManager,
    organisationId: string,
    journal: Journal,
    actor: string,
    options: PostOptions,
  ): Promise<Journal> {
    const lines = await manager.find(JournalLine, {
      where: { journalId: journal.id, organisationId },
    });
    await this.validateLines(
      manager,
      organisationId,
      journal.entityId,
      lines.map((l) => this.lineInput(l)),
      {
        requireBalance: true,
      },
    );
    const period = await this.requirePeriod(
      manager,
      organisationId,
      journal.entityId,
      journal.journalDate,
    );
    let late = false;
    if (period.status === PeriodStatus.Locked)
      throw new BusinessRuleException('period.locked', `Period ${period.name} is locked`);
    if (period.status === PeriodStatus.SoftClosed) {
      if (!options.automatic)
        throw new BusinessRuleException(
          'period.soft_closed',
          `Period ${period.name} is soft-closed; manual entries need the Finance head`,
        );
      late = true;
    }
    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: journal.entityId, organisationId },
    });
    journal.journalNo = await this.numbering.allocate(
      manager,
      organisationId,
      journal.entityId,
      'journal',
      journal.journalDate,
      entity.fyStartMonth,
    );
    journal.periodId = period.id;
    journal.status = JournalStatus.Posted;
    journal.isLatePosting = late;
    journal.postedAt = new Date();
    journal.postedBy = actor;
    Object.assign(journal, this.totals(lines));
    return manager.save(journal);
  }

  private async insertLines(
    manager: EntityManager,
    organisationId: string,
    journal: Journal,
    lines: LineInput[],
  ): Promise<void> {
    if (!lines.length) return;
    const rows = lines.map((line, i) =>
      manager.create(JournalLine, {
        organisationId,
        journalId: journal.id,
        entityId: journal.entityId,
        journalDate: journal.journalDate,
        lineNo: i + 1,
        accountId: line.accountId,
        debitPaise: line.debitPaise,
        creditPaise: line.creditPaise,
        debitBasePaise: toBasePaise(line.debitPaise, journal.exchangeRate),
        creditBasePaise: toBasePaise(line.creditPaise, journal.exchangeRate),
        partyId: line.partyId ?? null,
        taxCode: line.taxCode ?? null,
        gstRegistrationId: line.gstRegistrationId ?? null,
        locationId: line.locationId ?? null,
        costCentreId: line.costCentreId ?? null,
        subLedgerKind: line.subLedgerKind ?? null,
        subLedgerId: line.subLedgerId ?? null,
        dimensions: line.dimensions ?? null,
        description: line.description ?? null,
      }),
    );
    for (let i = 0; i < rows.length; i += 500)
      await manager.insert(JournalLine, rows.slice(i, i + 500));
  }

  async validateLines(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    lines: LineInput[],
    { requireBalance }: { requireBalance: boolean },
  ): Promise<void> {
    const problems = journalProblems(lines).filter(
      (p) => requireBalance || (p.code !== 'journal.unbalanced' && p.code !== 'journal.zero'),
    );
    if (problems.length) throw new BusinessRuleException(problems[0].code, problems[0].message);
    const ids = [...new Set(lines.map((l) => l.accountId))];
    const accounts = await manager
      .getRepository(Account)
      .createQueryBuilder('a')
      .where('a.organisationId = :organisationId AND a.id IN (:...ids)', { organisationId, ids })
      .getMany();
    for (const id of ids) {
      const account = accounts.find((a) => a.id === id);
      if (!account || account.entityId !== entityId)
        throw new BusinessRuleException('journal.account', `Account ${id} is not in this entity`);
      if (!account.isActive)
        throw new BusinessRuleException(
          'journal.account_inactive',
          `Account ${account.code} is inactive`,
        );
    }
  }

  private async requirePeriod(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    date: string,
  ): Promise<Period> {
    const period = await this.periods.periodFor(manager, organisationId, entityId, date);
    if (!period)
      throw new BusinessRuleException(
        'period.missing',
        `No accounting period covers ${date}; create the fiscal year first`,
      );
    return period;
  }

  private async lockJournal(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<Journal> {
    const journal = await manager
      .getRepository(Journal)
      .createQueryBuilder('j')
      .setLock('pessimistic_write')
      .where('j.id = :id AND j.organisationId = :organisationId', { id, organisationId })
      .getOne();
    if (!journal) throw new NotFoundException(`Journal ${id} not found`);
    return journal;
  }

  private assertDraft(journal: Journal): void {
    if (journal.status !== JournalStatus.Draft)
      throw new BusinessRuleException(
        'journal.immutable',
        `Journal ${journal.journalNo ?? journal.id} is ${journal.status}; reverse it instead`,
      );
  }

  private totals(lines: Array<Pick<LineInput, 'debitPaise' | 'creditPaise' | 'accountId'>>) {
    const t = journalTotals(lines);
    return { totalDebitPaise: t.debit, totalCreditPaise: t.credit };
  }

  private fromDto(dto: CreateJournalDto): JournalInput {
    return {
      entityId: dto.entityId,
      journalDate: dto.journalDate,
      narration: dto.narration ?? null,
      referenceNo: dto.referenceNo ?? null,
      notes: dto.notes ?? null,
      type: dto.type ?? JournalType.Journal,
      sourceKind: JournalSource.Manual,
      currency: dto.currency,
      exchangeRate: dto.exchangeRate,
      lines: dto.lines,
    };
  }

  private lineInput(line: JournalLine): LineInput {
    return {
      accountId: line.accountId,
      debitPaise: line.debitPaise,
      creditPaise: line.creditPaise,
      partyId: line.partyId ?? undefined,
      taxCode: line.taxCode ?? undefined,
      gstRegistrationId: line.gstRegistrationId ?? undefined,
      locationId: line.locationId ?? undefined,
      costCentreId: line.costCentreId ?? undefined,
      subLedgerKind: line.subLedgerKind ?? undefined,
      subLedgerId: line.subLedgerId ?? undefined,
      dimensions: line.dimensions ?? undefined,
      description: line.description ?? undefined,
    };
  }

  /** Runs in the organisation's transaction and turns ledger trigger errors into 422/409. */
  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/** Maps `books.*` trigger messages and unique violations to stable API errors. */
export function mapLedgerError(error: unknown): unknown {
  const code = pgCode(error);
  if (code === PG.raiseException) {
    const message = pgMessage(error);
    const match = /^books\.([a-z_]+):\s*(.*)$/.exec(message);
    if (match) return new BusinessRuleException(match[1].replace('_', '.'), match[2]);
  }
  if (code === PG.uniqueViolation) return new ConflictException(pgMessage(error));
  return error;
}
