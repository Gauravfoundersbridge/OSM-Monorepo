import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Period } from '../ledger/entities/period.entity';
import { PeriodStatus } from '../ledger/entities/ledger.enums';
import { PeriodsService } from '../ledger/periods.service';
import { CloseChecklist, CloseItem } from './close.entities';
import {
  CLOSE_ITEMS,
  CloseItemDefinition,
  Evaluation,
  ItemProgress,
  ItemStatus,
  itemDone,
  softCloseProblems,
} from './close-rules';
import { TieOutsService } from './tie-outs.service';

export interface ChecklistItemView extends CloseItemDefinition {
  status: ItemStatus;
  evaluation: Evaluation;
  done: boolean;
  owner: string | null;
  note: string | null;
  doneBy: string | null;
  doneAt: Date | null;
}

export interface ChecklistView {
  period: Pick<Period, 'id' | 'name' | 'periodStart' | 'periodEnd' | 'status'>;
  items: ChecklistItemView[];
  doneCount: number;
  total: number;
  /** Why it cannot be soft-closed yet; empty when it can. */
  blockers: string[];
  notes: string | null;
}

/**
 * The month-end close checklist (Spec 3 §8.3): automatic checks computed live from the books,
 * manual items with an owner, status and note. Soft close when everything is done; the lock
 * follows; reopening needs a reason (B1 periods).
 */
@Injectable()
export class CloseService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly periods: PeriodsService,
    private readonly tieOuts: TieOutsService,
  ) {}

  /** Periods of the company with how far each checklist got. */
  overview(organisationId: string, entityId: string) {
    return this.orgContext.run(organisationId, async (manager) => {
      const rows = await manager.query(
        `SELECT p.id, p.name, p.period_start::text AS period_start, p.period_end::text AS period_end, p.status,
                (SELECT count(*) FROM books.close_items i JOIN books.close_checklists c ON c.id = i.checklist_id
                  WHERE c.period_id = p.id AND i.status <> 'open')::int AS ticked
           FROM books.periods p
          WHERE p.organisation_id = $1 AND p.entity_id = $2 AND p.period_start <= (now() AT TIME ZONE 'Asia/Kolkata')::date
          ORDER BY p.period_start DESC LIMIT 24`,
        [organisationId, entityId],
      );
      return rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        name: r.name,
        periodStart: dateText(r.period_start as string | Date),
        periodEnd: dateText(r.period_end as string | Date),
        status: r.status,
        ticked: r.ticked,
      }));
    });
  }

  checklist(organisationId: string, periodId: string): Promise<ChecklistView> {
    return this.orgContext.run(organisationId, (manager) =>
      this.checklistIn(manager, organisationId, periodId),
    );
  }

  updateItem(
    organisationId: string,
    periodId: string,
    key: string,
    input: { status?: ItemStatus; owner?: string | null; note?: string | null },
    actor: string,
  ): Promise<ChecklistView> {
    return this.orgContext.run(organisationId, async (manager) => {
      const def = CLOSE_ITEMS.find((d) => d.key === key);
      if (!def) throw new NotFoundException(`No checklist item ${key}`);
      const period = await this.period(manager, organisationId, periodId);
      if (period.status === PeriodStatus.Locked)
        throw new BusinessRuleException(
          'close.locked',
          `${period.name} is locked; reopen it to change the checklist`,
        );
      const checklist = await this.ensure(manager, organisationId, period, actor);
      const item = await this.item(manager, organisationId, checklist, key, actor);
      if (input.status !== undefined) {
        if (def.blocking && input.status !== 'open')
          throw new BusinessRuleException(
            'close.blocking',
            `${def.title} is checked by Books: fix it and it ticks itself`,
          );
        item.status = input.status;
        item.doneBy = input.status === 'open' ? null : actor;
        item.doneAt = input.status === 'open' ? null : new Date();
      }
      if (input.owner !== undefined) item.owner = input.owner?.trim() || null;
      if (input.note !== undefined) item.note = input.note?.trim() || null;
      await manager.save(item);
      return this.checklistIn(manager, organisationId, periodId);
    });
  }

  saveNotes(organisationId: string, periodId: string, notes: string | null, actor: string) {
    return this.orgContext.run(organisationId, async (manager) => {
      const period = await this.period(manager, organisationId, periodId);
      const checklist = await this.ensure(manager, organisationId, period, actor);
      checklist.notes = notes?.trim() || null;
      await manager.save(checklist);
      return this.checklistIn(manager, organisationId, periodId);
    });
  }

  /** Soft close: only when every item is done (manual entries are then refused, B1). */
  async softClose(organisationId: string, periodId: string, actor: string): Promise<ChecklistView> {
    const view = await this.checklist(organisationId, periodId);
    if (view.period.status !== PeriodStatus.Open)
      throw new BusinessRuleException(
        'close.not_open',
        `${view.period.name} is ${view.period.status.replace('_', ' ')}`,
      );
    if (view.blockers.length) throw new BusinessRulesException('close.not_ready', view.blockers);
    await this.periods.softClose(organisationId, periodId, actor, 'Close checklist complete');
    return this.checklist(organisationId, periodId);
  }

  /** Hard lock after the soft close: nothing posts into the month any more. */
  async lock(
    organisationId: string,
    periodId: string,
    actor: string,
    reason?: string,
  ): Promise<ChecklistView> {
    const view = await this.checklist(organisationId, periodId);
    if (view.period.status !== PeriodStatus.SoftClosed)
      throw new BusinessRuleException(
        'close.not_soft_closed',
        'Soft-close the month before locking it',
      );
    await this.periods.lock(organisationId, periodId, actor, reason ?? 'Locked after close');
    return this.checklist(organisationId, periodId);
  }

  async reopen(
    organisationId: string,
    periodId: string,
    actor: string,
    reason: string,
  ): Promise<ChecklistView> {
    if (!reason?.trim())
      throw new BusinessRuleException('close.reason', 'Give the reason for reopening');
    await this.periods.reopen(organisationId, periodId, actor, reason);
    return this.checklist(organisationId, periodId);
  }

  private async checklistIn(
    manager: EntityManager,
    organisationId: string,
    periodId: string,
  ): Promise<ChecklistView> {
    const period = await this.period(manager, organisationId, periodId);
    const checklist = await manager.findOne(CloseChecklist, {
      where: { organisationId, entityId: period.entityId, periodId },
    });
    const stored = checklist
      ? await manager.find(CloseItem, { where: { organisationId, checklistId: checklist.id } })
      : [];
    const evaluations = await this.evaluate(manager, organisationId, period);
    const items: ChecklistItemView[] = CLOSE_ITEMS.map((def) => {
      const row = stored.find((s) => s.key === def.key);
      const progress: ItemProgress = {
        key: def.key,
        status: row?.status ?? 'open',
        evaluation: evaluations[def.key],
        note: row?.note ?? null,
      };
      return {
        ...def,
        status: progress.status,
        evaluation: progress.evaluation,
        done: itemDone(def, progress),
        owner: row?.owner ?? null,
        note: row?.note ?? null,
        doneBy: row?.doneBy ?? null,
        doneAt: row?.doneAt ?? null,
      };
    });
    return {
      period: {
        id: period.id,
        name: period.name,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        status: period.status,
      },
      items,
      doneCount: items.filter((i) => i.done).length,
      total: items.length,
      blockers: softCloseProblems(items),
      notes: checklist?.notes ?? null,
    };
  }

  /** Live checks of the books for the period (Spec 3 §8.3). */
  private async evaluate(
    manager: EntityManager,
    org: string,
    period: Period,
  ): Promise<Record<string, Evaluation>> {
    const entity = period.entityId;
    const end = period.periodEnd;
    const start = period.periodStart;
    const one = async (sql: string, params: unknown[]) =>
      (await manager.query(sql, params))[0] ?? {};
    const result: Record<string, Evaluation> = {};
    const manual: Evaluation = { state: 'manual', count: 0, detail: 'Tick when done' };
    for (const def of CLOSE_ITEMS) if (def.kind === 'manual') result[def.key] = manual;

    const banks = await one(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE NOT EXISTS (
                SELECT 1 FROM books.bank_reconciliations r WHERE r.bank_account_id = b.id
                   AND r.status = 'completed' AND r.period_end >= $3))::int AS missing
         FROM books.bank_accounts b
        WHERE b.organisation_id = $1 AND b.entity_id = $2 AND b.is_active
          AND (b.opening_date IS NULL OR b.opening_date <= $3)`,
      [org, entity, end],
    );
    result.banks_reconciled =
      banks.missing > 0
        ? {
            state: 'attention',
            count: banks.missing,
            detail: `${banks.missing} of ${banks.total} bank accounts not reconciled to ${end}`,
          }
        : {
            state: 'ok',
            count: 0,
            detail: banks.total ? `All ${banks.total} reconciled to ${end}` : 'No bank accounts',
          };

    const uncategorised = await one(
      `SELECT count(*)::int AS n FROM books.bank_transactions
        WHERE organisation_id = $1 AND entity_id = $2 AND status = 'uncategorised' AND txn_date <= $3`,
      [org, entity, end],
    );
    result.uncategorised_zero =
      uncategorised.n > 0
        ? {
            state: 'attention',
            count: uncategorised.n,
            detail: `${uncategorised.n} bank lines uncategorised`,
          }
        : { state: 'ok', count: 0, detail: 'None' };

    const exceptions = await one(
      `SELECT count(*)::int AS n FROM books.posting_exceptions e
         JOIN books.event_inbox i ON i.organisation_id = e.organisation_id AND i.event_id = e.event_id
        WHERE e.organisation_id = $1 AND e.entity_id = $2 AND e.status = 'open'
          AND (i.occurred_at AT TIME ZONE 'Asia/Kolkata')::date <= $3`,
      [org, entity, end],
    );
    result.exceptions_zero =
      exceptions.n > 0
        ? {
            state: 'attention',
            count: exceptions.n,
            detail: `${exceptions.n} events could not post`,
          }
        : { state: 'ok', count: 0, detail: 'None' };

    const ties = await this.tieOuts.reportIn(manager, org, entity, end);
    result.controls_tied =
      ties.notTied > 0
        ? {
            state: 'attention',
            count: ties.notTied,
            detail: `${ties.notTied} control account${ties.notTied === 1 ? '' : 's'} not tied (${ties.rows
              .filter((r) => r.status === 'not_tied')
              .map((r) => r.name)
              .slice(0, 3)
              .join(', ')})`,
          }
        : {
            state: 'ok',
            count: 0,
            detail: ties.rows.length ? `${ties.tied} tied` : 'No control balances',
          };

    const grni = ties.rows.filter((r) => r.systemKey === 'grni' || r.controlKind === 'grn');
    const grniItems = grni.reduce((t, r) => t + r.openItems, 0);
    const grniPaise = -grni.reduce((t, r) => t + r.balancePaise, 0);
    result.unbilled_grn =
      grniItems > 0
        ? {
            state: 'attention',
            count: grniItems,
            amountPaise: grniPaise,
            detail: `${grniItems} goods receipts not billed yet`,
          }
        : { state: 'ok', count: 0, detail: 'Every goods receipt is billed' };

    const accrualIds = ties.rows
      .filter((r) => (r.systemKey ?? '').startsWith('freight_accrual'))
      .map((r) => r.accountId);
    let staleAwbs = 0;
    let stalePaise = 0;
    for (const id of accrualIds)
      for (const item of await this.tieOuts.itemsIn(manager, org, entity, id, end))
        if (item.kind === 'awb' && item.ageDays > 30) {
          staleAwbs += 1;
          stalePaise -= item.netPaise;
        }
    result.courier_accrued =
      staleAwbs > 0
        ? {
            state: 'attention',
            count: staleAwbs,
            amountPaise: stalePaise,
            detail: `${staleAwbs} shipments accrued over 30 days without a courier invoice`,
          }
        : { state: 'ok', count: 0, detail: 'No old accruals' };

    const recurring = await one(
      `SELECT count(*)::int AS n FROM books.recurring_profiles
        WHERE organisation_id = $1 AND entity_id = $2 AND status = 'active' AND next_run_date <= $3`,
      [org, entity, end],
    );
    result.recurring_posted =
      recurring.n > 0
        ? {
            state: 'attention',
            count: recurring.n,
            detail: `${recurring.n} recurring journals due by ${end} not run`,
          }
        : { state: 'ok', count: 0, detail: 'Nothing due' };

    const foreign = await one(
      `SELECT count(*)::int AS n FROM (
         SELECT id FROM books.invoices WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted'
            AND currency <> 'INR' AND fc_balance_paise > 0 AND invoice_date <= $3
         UNION ALL
         SELECT id FROM books.bills WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted'
            AND currency <> 'INR' AND fc_balance_paise > 0 AND bill_date <= $3) d`,
      [org, entity, end],
    );
    const revalued = await one(
      `SELECT count(*)::int AS n FROM books.fx_revaluations
        WHERE organisation_id = $1 AND entity_id = $2 AND as_of = $3 AND status = 'posted'`,
      [org, entity, end],
    );
    result.fx_revalued =
      foreign.n === 0
        ? { state: 'ok', count: 0, detail: 'No open foreign balances' }
        : revalued.n > 0
          ? { state: 'ok', count: 0, detail: `Revalued on ${end}` }
          : {
              state: 'attention',
              count: foreign.n,
              detail: `${foreign.n} foreign documents open, not revalued on ${end}`,
            };

    const month = end.slice(0, 7);
    const gst = await one(
      `SELECT count(*)::int AS registrations,
              count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM books.gst_returns r WHERE r.gst_registration_id = g.id
                 AND r.return_type = 'gstr1' AND r.period = $3)
                 OR NOT EXISTS (SELECT 1 FROM books.gst_returns r WHERE r.gst_registration_id = g.id
                 AND r.return_type = 'gstr3b' AND r.period = $3))::int AS missing
         FROM books.gst_registrations g
        WHERE g.organisation_id = $1 AND g.entity_id = $2 AND g.is_active AND g.effective_from <= $4`,
      [org, entity, month, end],
    );
    result.gst_reviewed =
      gst.missing > 0
        ? {
            state: 'attention',
            count: gst.missing,
            detail: `GSTR-1 or GSTR-3B for ${month} not prepared for ${gst.missing} registration${gst.missing === 1 ? '' : 's'}`,
          }
        : { state: 'ok', count: 0, detail: gst.registrations ? 'Prepared' : 'No GST registration' };

    const tds = await one(
      `SELECT count(*)::int AS n, COALESCE(sum(tds_paise), 0)::bigint AS paise FROM books.tds_deductions
        WHERE organisation_id = $1 AND entity_id = $2 AND status = 'active' AND challan_id IS NULL
          AND tds_paise > 0 AND txn_date BETWEEN $3 AND $4`,
      [org, entity, start, end],
    );
    result.tds_paid =
      tds.n > 0
        ? {
            state: 'attention',
            count: tds.n,
            amountPaise: Number(tds.paise),
            detail: `${tds.n} deductions not covered by a challan`,
          }
        : { state: 'ok', count: 0, detail: 'All paid' };

    const msme = await one(
      `SELECT count(*)::int AS n, COALESCE(sum(balance_paise), 0)::bigint AS paise FROM books.bills
        WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted' AND balance_paise > 0
          AND msme_due_date IS NOT NULL AND msme_due_date < $3`,
      [org, entity, end],
    );
    result.msme_overdue =
      msme.n > 0
        ? {
            state: 'attention',
            count: msme.n,
            amountPaise: Number(msme.paise),
            detail: `${msme.n} MSME bills past the 45-day limit`,
          }
        : { state: 'ok', count: 0, detail: 'None overdue' };
    return result;
  }

  private async period(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<Period> {
    const period = await manager.findOne(Period, { where: { id, organisationId } });
    if (!period) throw new NotFoundException(`Period ${id} not found`);
    return period;
  }

  private async ensure(
    manager: EntityManager,
    organisationId: string,
    period: Period,
    actor: string,
  ): Promise<CloseChecklist> {
    const found = await manager.findOne(CloseChecklist, {
      where: { organisationId, entityId: period.entityId, periodId: period.id },
    });
    if (found) return found;
    return manager.save(
      manager.create(CloseChecklist, {
        organisationId,
        entityId: period.entityId,
        periodId: period.id,
        notes: null,
        createdBy: actor,
      }),
    );
  }

  private async item(
    manager: EntityManager,
    organisationId: string,
    checklist: CloseChecklist,
    key: string,
    actor: string,
  ): Promise<CloseItem> {
    return (
      (await manager.findOne(CloseItem, {
        where: { organisationId, checklistId: checklist.id, key },
      })) ??
      manager.create(CloseItem, {
        organisationId,
        checklistId: checklist.id,
        key,
        owner: null,
        status: 'open',
        note: null,
        doneBy: null,
        doneAt: null,
        createdBy: actor,
      })
    );
  }
}

function dateText(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}
