import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { mapLedgerError } from '../ledger/journals.service';
import { reconSummary, ReconSummary, statementToBank } from './banking-rules';
import { BankingSupport, shiftDate } from './banking-support.service';
import { BankAccount, BankClearing, BankReconciliation } from './banking.entities';
import { StartReconciliationDto, UpdateReconciliationDto } from './banking.dto';

export interface ReconEntryView {
  journalLineId: string;
  journalId: string;
  journalNo: string | null;
  date: string;
  label: string;
  /** Signed as the bank sees it: money in positive. */
  amountPaise: number;
  ticked: boolean;
  /** The statement line it was matched to, when it was. */
  bankLine: { id: string; txnDate: string; narration: string } | null;
}

export interface ReconciliationView extends BankReconciliation {
  bankAccountName: string;
  isCard: boolean;
  /** Statement closing as the statement shows it (for a card: amount owed). */
  statementClosingAsShownPaise: number;
  summary: ReconSummary;
  entries: ReconEntryView[];
  /** Statement lines in the period still not matched or categorised. */
  uncategorisedLines: number;
}

/**
 * Bank reconciliation (Spec 3 §7 "Reconciliation"): for a statement period and its closing
 * balance, tick the book entries the bank shows; it completes only at a zero difference, and
 * then those entries are locked (they cannot be unmatched). The latest one can be undone.
 */
@Injectable()
export class BankReconciliationsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly support: BankingSupport,
  ) {}

  list(organisationId: string, bankAccountId: string): Promise<BankReconciliation[]> {
    return this.run(organisationId, (manager) =>
      manager.find(BankReconciliation, {
        where: { organisationId, bankAccountId },
        order: { periodEnd: 'DESC', createdAt: 'DESC' },
      }),
    );
  }

  get(organisationId: string, id: string): Promise<ReconciliationView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  start(
    organisationId: string,
    bankAccountId: string,
    dto: StartReconciliationDto,
    actor: string,
  ): Promise<ReconciliationView> {
    return this.run(organisationId, async (manager) => {
      const account = await this.support.bankAccount(manager, organisationId, bankAccountId, true);
      const draft = await manager.findOne(BankReconciliation, {
        where: { organisationId, bankAccountId, status: 'draft' },
      });
      if (draft)
        throw new BusinessRuleException(
          'bank_recon.draft',
          'A reconciliation of this account is already in progress; finish or delete it first',
        );
      const last = await this.lastCompleted(manager, account);
      const periodStart = last
        ? shiftDate(last.periodEnd, 1)
        : ((await this.firstEntryDate(manager, account)) ?? dto.periodEnd);
      if (dto.periodEnd < periodStart)
        throw new BusinessRuleException(
          'bank_recon.period',
          `The statement must end on or after ${periodStart} (the day after the last reconciliation)`,
        );
      const recon = manager.create(BankReconciliation, {
        organisationId,
        entityId: account.entityId,
        bankAccountId,
        periodStart,
        periodEnd: dto.periodEnd,
        statementClosingPaise: statementToBank(
          account.type === 'credit_card',
          dto.statementClosingPaise,
        ),
        clearedPaise: 0,
        booksClosingPaise: 0,
        status: 'draft',
        isOpening: false,
        ticked: [],
        createdBy: actor,
      });
      // Start with what the statement already shows: entries matched to its lines in the period,
      // and reversed pairs (they cancel out and never reach the bank).
      const entries = await this.entries(manager, account, recon);
      recon.ticked = entries.filter((e) => e.ticked).map((e) => e.journalLineId);
      return this.view(manager, await manager.save(recon));
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateReconciliationDto,
  ): Promise<ReconciliationView> {
    return this.run(organisationId, async (manager) => {
      const recon = await this.find(manager, organisationId, id, true);
      this.assertDraft(recon);
      const account = await this.support.bankAccount(manager, organisationId, recon.bankAccountId);
      if (dto.statementClosingPaise !== undefined)
        recon.statementClosingPaise = statementToBank(
          account.type === 'credit_card',
          dto.statementClosingPaise,
        );
      if (dto.ticked) {
        const allowed = new Set(
          (await this.entries(manager, account, recon)).map((e) => e.journalLineId),
        );
        const unknown = dto.ticked.filter((x) => !allowed.has(x));
        if (unknown.length)
          throw new BusinessRuleException(
            'bank_recon.entries',
            `${unknown.length} ticked entr${unknown.length === 1 ? 'y is' : 'ies are'} not in this reconciliation`,
          );
        recon.ticked = [...new Set(dto.ticked)];
      }
      return this.view(manager, await manager.save(recon));
    });
  }

  complete(organisationId: string, id: string, actor: string): Promise<ReconciliationView> {
    return this.run(organisationId, async (manager) => {
      const recon = await this.find(manager, organisationId, id, true);
      this.assertDraft(recon);
      const account = await this.support.bankAccount(
        manager,
        organisationId,
        recon.bankAccountId,
        true,
      );
      const view = await this.view(manager, recon);
      if (view.summary.differencePaise !== 0)
        throw new BusinessRulesException('bank_recon.difference', [
          `The difference is ₹${(view.summary.differencePaise / 100).toFixed(2)}; it must be zero to complete`,
          'Tick the entries the bank shows, add the missing ones (bank charges, interest) from the uncategorised lines, or check the closing balance',
        ]);
      for (const e of view.entries.filter((x) => x.ticked)) {
        const existing = await manager.findOne(BankClearing, {
          where: { organisationId, journalLineId: e.journalLineId },
        });
        if (existing) {
          existing.reconciliationId = recon.id;
          await manager.save(existing);
        } else
          await manager.save(
            manager.create(BankClearing, {
              organisationId,
              entityId: account.entityId,
              bankAccountId: account.id,
              journalLineId: e.journalLineId,
              amountPaise: e.amountPaise,
              bankTransactionId: null,
              reconciliationId: recon.id,
              createdBy: actor,
            }),
          );
      }
      await manager.query(
        `UPDATE books.bank_transactions t SET reconciliation_id = $3, reconciled_at = now()
          WHERE t.organisation_id = $1 AND t.bank_account_id = $2 AND t.reconciliation_id IS NULL
            AND EXISTS (SELECT 1 FROM books.bank_clearings c
                         WHERE c.bank_transaction_id = t.id AND c.reconciliation_id = $3)`,
        [organisationId, account.id, recon.id],
      );
      Object.assign(recon, {
        status: 'completed',
        clearedPaise: view.summary.clearedPaise,
        booksClosingPaise: view.summary.booksClosingPaise,
        completedBy: actor,
        completedAt: new Date(),
      });
      return this.view(manager, await manager.save(recon));
    });
  }

  /** Only the latest completed reconciliation of an account can be undone (not the opening one). */
  undo(
    organisationId: string,
    id: string,
    reason: string,
    actor: string,
  ): Promise<ReconciliationView> {
    return this.run(organisationId, async (manager) => {
      const recon = await this.find(manager, organisationId, id, true);
      if (recon.status !== 'completed' || recon.isOpening)
        throw new BusinessRuleException(
          'bank_recon.undo',
          'Only a completed reconciliation can be undone',
        );
      const account = await this.support.bankAccount(
        manager,
        organisationId,
        recon.bankAccountId,
        true,
      );
      const last = await this.lastCompleted(manager, account);
      if (last?.id !== recon.id)
        throw new BusinessRuleException(
          'bank_recon.not_latest',
          'Undo the later reconciliations first',
        );
      await manager.query(
        `DELETE FROM books.bank_clearings
          WHERE organisation_id = $1 AND reconciliation_id = $2 AND bank_transaction_id IS NULL`,
        [organisationId, recon.id],
      );
      await manager.query(
        `UPDATE books.bank_clearings SET reconciliation_id = NULL WHERE organisation_id = $1 AND reconciliation_id = $2`,
        [organisationId, recon.id],
      );
      await manager.query(
        `UPDATE books.bank_transactions SET reconciliation_id = NULL, reconciled_at = NULL
          WHERE organisation_id = $1 AND reconciliation_id = $2`,
        [organisationId, recon.id],
      );
      Object.assign(recon, {
        status: 'undone',
        undoneBy: actor,
        undoneAt: new Date(),
        undoReason: reason,
      });
      return this.view(manager, await manager.save(recon));
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const recon = await this.find(manager, organisationId, id, true);
      this.assertDraft(recon);
      await manager.delete(BankReconciliation, { id, organisationId });
    });
  }

  // ---------------------------------------------------------------- shared

  private async view(
    manager: EntityManager,
    recon: BankReconciliation,
  ): Promise<ReconciliationView> {
    const account = await this.support.bankAccount(
      manager,
      recon.organisationId,
      recon.bankAccountId,
    );
    const isCard = account.type === 'credit_card';
    const entries =
      recon.status === 'draft'
        ? await this.entries(manager, account, recon)
        : await this.reconciled(manager, recon);
    const opening = await this.openingCleared(manager, account, recon);
    const [{ n }] = await manager.query(
      `SELECT COUNT(*) AS n FROM books.bank_transactions
        WHERE organisation_id = $1 AND bank_account_id = $2 AND status = 'uncategorised'
          AND txn_date BETWEEN $3 AND $4`,
      [recon.organisationId, account.id, recon.periodStart, recon.periodEnd],
    );
    return {
      ...recon,
      bankAccountName: account.name,
      isCard,
      statementClosingAsShownPaise: statementToBank(isCard, recon.statementClosingPaise),
      summary: reconSummary(
        opening,
        entries.map((e) => ({ id: e.journalLineId, amountPaise: e.amountPaise, ticked: e.ticked })),
        recon.statementClosingPaise,
      ),
      entries,
      uncategorisedLines: Number(n),
    };
  }

  /**
   * Book entries on the bank's ledger account up to the period end not reconciled before, with
   * their tick: the draft's ticks once set; at the start, the ones matched to a statement line
   * in the period and reversed pairs.
   */
  private async entries(
    manager: EntityManager,
    account: BankAccount,
    recon: BankReconciliation,
  ): Promise<ReconEntryView[]> {
    const rows: Array<{
      id: string;
      journal_id: string;
      journal_no: string | null;
      date: string;
      narration: string | null;
      amount: string;
      txn_id: string | null;
      txn_date: string | null;
      txn_narration: string | null;
      journal_status: string;
      reversal_of_id: string | null;
      reversed_by_id: string | null;
      pair_date: string | null;
    }> = await manager.query(
      `SELECT l.id, l.journal_id, j.journal_no, to_char(l.journal_date, 'YYYY-MM-DD') AS date, j.narration,
              (l.debit_paise - l.credit_paise) AS amount, t.id AS txn_id,
              to_char(t.txn_date, 'YYYY-MM-DD') AS txn_date, t.narration AS txn_narration,
              j.status::text AS journal_status, j.reversal_of_id, j.reversed_by_id,
              to_char(p.journal_date, 'YYYY-MM-DD') AS pair_date
         FROM books.journal_lines l
         JOIN books.journals j ON j.id = l.journal_id
         LEFT JOIN books.bank_clearings c ON c.journal_line_id = l.id
         LEFT JOIN books.bank_transactions t ON t.id = c.bank_transaction_id
         LEFT JOIN books.journals p ON p.id = COALESCE(j.reversed_by_id, j.reversal_of_id)
        WHERE l.organisation_id = $1 AND l.account_id = $2 AND j.status <> 'draft'
          AND l.journal_date <= $3
          AND (c.id IS NULL OR c.reconciliation_id IS NULL OR c.reconciliation_id = $4)
        ORDER BY l.journal_date, j.journal_no`,
      [
        account.organisationId,
        account.accountId,
        recon.periodEnd,
        recon.id ?? '00000000-0000-0000-0000-000000000000',
      ],
    );
    const fresh = !recon.id || recon.status !== 'draft';
    const ticked = new Set(recon.ticked);
    return rows.map((r) => {
      const matchedInPeriod = !!r.txn_id && !!r.txn_date && r.txn_date <= recon.periodEnd;
      const reversedPair =
        (!!r.reversed_by_id || !!r.reversal_of_id) &&
        !!r.pair_date &&
        r.pair_date <= recon.periodEnd &&
        !r.txn_id;
      return {
        journalLineId: r.id,
        journalId: r.journal_id,
        journalNo: r.journal_no,
        date: r.date,
        label: `${r.journal_no ?? ''}${r.narration ? ` — ${r.narration}` : ''}`.trim(),
        amountPaise: Number(r.amount),
        ticked: fresh ? matchedInPeriod || reversedPair : ticked.has(r.id),
        bankLine: r.txn_id
          ? { id: r.txn_id, txnDate: r.txn_date!, narration: r.txn_narration ?? '' }
          : null,
      };
    });
  }

  /** A completed reconciliation shows what it reconciled. */
  private async reconciled(
    manager: EntityManager,
    recon: BankReconciliation,
  ): Promise<ReconEntryView[]> {
    if (recon.status !== 'completed') return [];
    const rows: Array<{
      id: string;
      journal_id: string;
      journal_no: string | null;
      date: string;
      narration: string | null;
      amount: string;
      txn_id: string | null;
      txn_date: string | null;
      txn_narration: string | null;
    }> = await manager.query(
      `SELECT l.id, l.journal_id, j.journal_no, to_char(l.journal_date, 'YYYY-MM-DD') AS date, j.narration,
              c.amount_paise AS amount, t.id AS txn_id, to_char(t.txn_date, 'YYYY-MM-DD') AS txn_date,
              t.narration AS txn_narration
         FROM books.bank_clearings c
         JOIN books.journal_lines l ON l.id = c.journal_line_id
         JOIN books.journals j ON j.id = l.journal_id
         LEFT JOIN books.bank_transactions t ON t.id = c.bank_transaction_id
        WHERE c.organisation_id = $1 AND c.reconciliation_id = $2
        ORDER BY l.journal_date, j.journal_no`,
      [recon.organisationId, recon.id],
    );
    return rows.map((r) => ({
      journalLineId: r.id,
      journalId: r.journal_id,
      journalNo: r.journal_no,
      date: r.date,
      label: `${r.journal_no ?? ''}${r.narration ? ` — ${r.narration}` : ''}`.trim(),
      amountPaise: Number(r.amount),
      ticked: true,
      bankLine: r.txn_id
        ? { id: r.txn_id, txnDate: r.txn_date!, narration: r.txn_narration ?? '' }
        : null,
    }));
  }

  /** Balance reconciled before this one: every entry in completed earlier reconciliations. */
  private async openingCleared(
    manager: EntityManager,
    account: BankAccount,
    recon: BankReconciliation,
  ): Promise<number> {
    const [{ total }] = await manager.query(
      `SELECT COALESCE(SUM(c.amount_paise), 0) AS total
         FROM books.bank_clearings c JOIN books.bank_reconciliations r ON r.id = c.reconciliation_id
        WHERE c.organisation_id = $1 AND c.bank_account_id = $2 AND r.status = 'completed'
          AND r.period_end < $3 AND r.id <> $4`,
      [
        account.organisationId,
        account.id,
        recon.periodStart,
        recon.id ?? '00000000-0000-0000-0000-000000000000',
      ],
    );
    // The opening balance reconciliation ends on the opening date, before any later period.
    return Number(total);
  }

  private async lastCompleted(manager: EntityManager, account: BankAccount) {
    return manager.findOne(BankReconciliation, {
      where: {
        organisationId: account.organisationId,
        bankAccountId: account.id,
        status: 'completed',
      },
      order: { periodEnd: 'DESC', createdAt: 'DESC' },
    });
  }

  private async firstEntryDate(
    manager: EntityManager,
    account: BankAccount,
  ): Promise<string | null> {
    const [row] = await manager.query(
      `SELECT to_char(MIN(l.journal_date), 'YYYY-MM-DD') AS d
         FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id
        WHERE l.organisation_id = $1 AND l.account_id = $2 AND j.status <> 'draft'`,
      [account.organisationId, account.accountId],
    );
    const [txn] = await manager.query(
      `SELECT to_char(MIN(txn_date), 'YYYY-MM-DD') AS d FROM books.bank_transactions
        WHERE organisation_id = $1 AND bank_account_id = $2`,
      [account.organisationId, account.id],
    );
    const dates = [row?.d, txn?.d].filter((d): d is string => !!d).sort();
    return dates[0] ?? null;
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<BankReconciliation> {
    const qb = manager
      .getRepository(BankReconciliation)
      .createQueryBuilder('r')
      .where('r.id = :id AND r.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const recon = await qb.getOne();
    if (!recon) throw new NotFoundException(`Reconciliation ${id} not found`);
    return recon;
  }

  private assertDraft(recon: BankReconciliation): void {
    if (recon.status !== 'draft')
      throw new BusinessRuleException(
        'bank_recon.not_draft',
        `This reconciliation is ${recon.status}`,
      );
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
