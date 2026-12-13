import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { Account } from '../ledger/entities/account.entity';
import { PeriodStatus } from '../ledger/entities/ledger.enums';
import { PeriodsService } from '../ledger/periods.service';
import {
  Candidate,
  DEFAULT_MATCH_SETTINGS,
  firstRule,
  MatchSettings,
  signedAmount,
  suggest,
  Suggestion,
} from './banking-rules';
import {
  BankAccount,
  BankActionLog,
  BankClearing,
  BankingSettings,
  BankRule,
  BankTransaction,
} from './banking.entities';

const SOURCE_LABEL: Record<string, string> = {
  receipt: 'Payment received',
  payment: 'Payment made',
  expense: 'Expense',
  manual: 'Journal',
  bank: 'Bank entry',
  opening: 'Opening balance',
  reversal: 'Reversal',
  automatic: 'Automatic entry',
  invoice: 'Invoice',
  bill: 'Bill',
  credit_note: 'Credit note',
  vendor_credit: 'Vendor credit',
  recurring: 'Recurring journal',
  purchase_receive: 'Goods received',
};

/** Pieces every banking service uses: lookups, clearing, suggestions, the action log. */
@Injectable()
export class BankingSupport {
  constructor(private readonly periods: PeriodsService) {}

  async bankAccount(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<BankAccount> {
    const qb = manager
      .getRepository(BankAccount)
      .createQueryBuilder('b')
      .where('b.id = :id AND b.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const account = await qb.getOne();
    if (!account) throw new NotFoundException(`Bank account ${id} not found`);
    return account;
  }

  async transaction(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<BankTransaction> {
    const qb = manager
      .getRepository(BankTransaction)
      .createQueryBuilder('t')
      .where('t.id = :id AND t.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const txn = await qb.getOne();
    if (!txn) throw new NotFoundException(`Bank line ${id} not found`);
    return txn;
  }

  async settings(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<MatchSettings> {
    const row = await manager.findOne(BankingSettings, { where: { organisationId, entityId } });
    return row
      ? { amountTolerancePaise: row.amountTolerancePaise, dateWindowDays: row.dateWindowDays }
      : DEFAULT_MATCH_SETTINGS;
  }

  async account(manager: EntityManager, organisationId: string, id: string): Promise<Account> {
    const account = await manager.findOne(Account, { where: { id, organisationId } });
    if (!account) throw new NotFoundException(`Account ${id} not found`);
    return account;
  }

  /** Books balance per ledger account, signed as the bank sees it (debit − credit). */
  async booksBalances(
    manager: EntityManager,
    organisationId: string,
    accountIds: string[],
  ): Promise<Map<string, number>> {
    if (!accountIds.length) return new Map();
    const rows: Array<{ account_id: string; balance: string }> = await manager.query(
      `SELECT l.account_id, COALESCE(SUM(l.debit_paise - l.credit_paise), 0) AS balance
         FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id
        WHERE l.organisation_id = $1 AND l.account_id = ANY($2) AND j.status <> 'draft'
        GROUP BY l.account_id`,
      [organisationId, accountIds],
    );
    return new Map(rows.map((r) => [r.account_id, Number(r.balance)]));
  }

  async periodOpen(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    date: string,
  ): Promise<boolean> {
    const period = await this.periods.periodFor(manager, organisationId, entityId, date);
    return period?.status === PeriodStatus.Open;
  }

  /**
   * Marks the journal's lines on the bank's ledger account as cleared by this bank line and
   * returns their total (signed as the bank sees it).
   */
  async clearJournal(
    manager: EntityManager,
    account: BankAccount,
    journalId: string,
    txnId: string,
    actor: string,
  ): Promise<number> {
    const lines: Array<{ id: string; amount: string }> = await manager.query(
      `SELECT id, (debit_paise - credit_paise) AS amount FROM books.journal_lines
        WHERE organisation_id = $1 AND journal_id = $2 AND account_id = $3`,
      [account.organisationId, journalId, account.accountId],
    );
    let total = 0;
    for (const l of lines) {
      total += Number(l.amount);
      await manager.save(
        manager.create(BankClearing, {
          organisationId: account.organisationId,
          entityId: account.entityId,
          bankAccountId: account.id,
          journalLineId: l.id,
          amountPaise: Number(l.amount),
          bankTransactionId: txnId,
          reconciliationId: null,
          createdBy: actor,
        }),
      );
    }
    return total;
  }

  async log(
    manager: EntityManager,
    txn: BankTransaction,
    action: string,
    suggestions: Suggestion[],
    chosen: Record<string, unknown>,
    actor: string,
  ): Promise<void> {
    await manager.save(
      manager.create(BankActionLog, {
        organisationId: txn.organisationId,
        entityId: txn.entityId,
        bankTransactionId: txn.id,
        action,
        suggestions: suggestions.map((s) => ({
          kind: s.kind,
          confidence: s.confidence,
          label: s.label,
          ruleId: s.ruleId,
        })),
        chosen,
        actor,
      }),
    );
  }

  // ---------------------------------------------------------------- suggestions

  /** Suggestions for uncategorised lines of one bank account, best first per line. */
  async suggestions(
    manager: EntityManager,
    account: BankAccount,
    txns: BankTransaction[],
  ): Promise<Map<string, Suggestion[]>> {
    const out = new Map<string, Suggestion[]>();
    const open = txns.filter((t) => t.status === 'uncategorised');
    if (!open.length) return out;
    const org = account.organisationId;
    const settings = await this.settings(manager, org, account.entityId);
    const dates = open.map((t) => t.txnDate).sort();
    const from = shiftDate(dates[0], -45);
    const to = shiftDate(dates[dates.length - 1], 45);
    const maxCredit = Math.max(0, ...open.map((t) => t.creditPaise));
    const maxDebit = Math.max(0, ...open.map((t) => t.debitPaise));
    const room = settings.amountTolerancePaise;

    const candidates: Candidate[] = [
      ...(await this.entryCandidates(manager, account, from, to)),
      ...(maxCredit
        ? await this.documentCandidates(manager, account, 'invoice', maxCredit + room)
        : []),
      ...(maxDebit ? await this.documentCandidates(manager, account, 'bill', maxDebit + room) : []),
      ...(await this.transferCandidates(manager, account, from, to)),
      ...(maxDebit ? await this.emiCandidates(manager, account, from, to) : []),
    ];
    const rules = await manager.find(BankRule, {
      where: { organisationId: org, entityId: account.entityId, isActive: true },
    });
    const names = await this.ruleTargetNames(manager, org, rules);
    for (const t of open) {
      const list = suggest(t, candidates, settings);
      const rule = firstRule(rules, t);
      if (rule && rule.action.kind !== 'match') {
        const target =
          rule.action.kind === 'categorise' ? rule.action.accountId : rule.action.toBankAccountId;
        const name = names.get(target) ?? 'the account';
        list.unshift({
          kind: 'rule',
          confidence: 0.9,
          label:
            rule.action.kind === 'categorise'
              ? `Rule "${rule.name}": ${name}`
              : `Rule "${rule.name}": transfer with ${name}`,
          targets: [{ id: target, amountPaise: Math.abs(signedAmount(t)), label: name }],
          ruleId: rule.id,
        });
      }
      out.set(t.id, list.slice(0, 5));
    }
    return out;
  }

  /** Book entries on the bank's ledger account not yet cleared by a bank line. */
  async entryCandidates(
    manager: EntityManager,
    account: BankAccount,
    from: string,
    to: string,
    search?: string,
  ): Promise<Extract<Candidate, { kind: 'entry' }>[]> {
    const rows: Array<{
      id: string;
      journal_id: string;
      journal_no: string | null;
      date: string;
      amount: string;
      reference_no: string | null;
      narration: string | null;
      source_kind: string;
    }> = await manager.query(
      `SELECT l.id, l.journal_id, j.journal_no, to_char(l.journal_date, 'YYYY-MM-DD') AS date,
              (l.debit_paise - l.credit_paise) AS amount, j.reference_no, j.narration,
              j.source_kind::text AS source_kind
         FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id
        WHERE l.organisation_id = $1 AND l.account_id = $2 AND j.status <> 'draft'
          AND l.journal_date BETWEEN $3 AND $4
          AND NOT EXISTS (SELECT 1 FROM books.bank_clearings c WHERE c.journal_line_id = l.id)
          -- A reversed entry and its reversal cancel out unless one side already reached the bank.
          AND NOT (j.status = 'reversed' AND NOT EXISTS (
                SELECT 1 FROM books.bank_clearings c JOIN books.journal_lines x ON x.id = c.journal_line_id
                 WHERE x.journal_id = j.id))
          AND NOT (j.reversal_of_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM books.bank_clearings c JOIN books.journal_lines x ON x.id = c.journal_line_id
                 WHERE x.journal_id = j.reversal_of_id))
          AND ($5::text IS NULL OR j.narration ILIKE $5 OR j.journal_no ILIKE $5 OR j.reference_no ILIKE $5)
        ORDER BY l.journal_date, j.journal_no
        LIMIT 2000`,
      [
        account.organisationId,
        account.accountId,
        from,
        to,
        search ? `%${search.replace(/[%_\\]/g, '\\$&')}%` : null,
      ],
    );
    return rows.map((r) => ({
      kind: 'entry' as const,
      journalLineId: r.id,
      journalId: r.journal_id,
      journalNo: r.journal_no,
      date: r.date,
      amountPaise: Number(r.amount),
      reference: r.reference_no,
      label:
        `${SOURCE_LABEL[r.source_kind] ?? 'Entry'} ${r.journal_no ?? ''}${r.narration ? ` — ${r.narration}` : ''}`
          .trim()
          .slice(0, 160),
    }));
  }

  private async documentCandidates(
    manager: EntityManager,
    account: BankAccount,
    kind: 'invoice' | 'bill',
    maxPaise: number,
  ): Promise<Candidate[]> {
    const sql =
      kind === 'invoice'
        ? `SELECT d.id, d.invoice_no AS number, d.customer_id AS contact_id, c.display_name,
                  to_char(d.invoice_date, 'YYYY-MM-DD') AS date, d.balance_paise
             FROM books.invoices d JOIN books.contacts c ON c.id = d.customer_id
            WHERE d.organisation_id = $1 AND d.entity_id = $2 AND d.status = 'posted'
              AND d.balance_paise > 0 AND d.balance_paise <= $3
            ORDER BY d.invoice_date LIMIT 2000`
        : `SELECT d.id, d.bill_no AS number, d.vendor_id AS contact_id, c.display_name,
                  to_char(d.bill_date, 'YYYY-MM-DD') AS date, d.balance_paise
             FROM books.bills d JOIN books.contacts c ON c.id = d.vendor_id
            WHERE d.organisation_id = $1 AND d.entity_id = $2 AND d.status = 'posted'
              AND d.balance_paise > 0 AND d.balance_paise <= $3
            ORDER BY d.bill_date LIMIT 2000`;
    const rows: Array<{
      id: string;
      number: string;
      contact_id: string;
      display_name: string;
      date: string;
      balance_paise: string;
    }> = await manager.query(sql, [account.organisationId, account.entityId, maxPaise]);
    return rows.map((r) => ({
      kind,
      id: r.id,
      number: r.number,
      contactId: r.contact_id,
      contactName: r.display_name,
      date: r.date,
      balancePaise: Number(r.balance_paise),
    }));
  }

  private async transferCandidates(
    manager: EntityManager,
    account: BankAccount,
    from: string,
    to: string,
  ): Promise<Candidate[]> {
    const rows: Array<{
      id: string;
      bank_account_id: string;
      name: string;
      date: string;
      amount: string;
      reference: string | null;
    }> = await manager.query(
      `SELECT t.id, t.bank_account_id, a.name, to_char(t.txn_date, 'YYYY-MM-DD') AS date,
              (t.credit_paise - t.debit_paise) AS amount, t.reference
         FROM books.bank_transactions t JOIN books.bank_accounts a ON a.id = t.bank_account_id
        WHERE t.organisation_id = $1 AND t.entity_id = $2 AND t.bank_account_id <> $3
          AND t.status = 'uncategorised' AND t.txn_date BETWEEN $4 AND $5
        LIMIT 2000`,
      [account.organisationId, account.entityId, account.id, from, to],
    );
    return rows.map((r) => ({
      kind: 'transfer' as const,
      bankTransactionId: r.id,
      bankAccountId: r.bank_account_id,
      bankAccountName: r.name,
      date: r.date,
      amountPaise: Number(r.amount),
      reference: r.reference,
    }));
  }

  private async emiCandidates(
    manager: EntityManager,
    account: BankAccount,
    from: string,
    to: string,
  ): Promise<Candidate[]> {
    const rows: Array<{
      loan_id: string;
      name: string;
      installment_no: number;
      date: string;
      emi_paise: string;
    }> = await manager.query(
      `SELECT i.loan_id, l.name, i.installment_no, to_char(i.due_date, 'YYYY-MM-DD') AS date, i.emi_paise
         FROM books.loan_installments i JOIN books.loans l ON l.id = i.loan_id
        WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.status = 'active' AND i.status = 'due'
          AND (l.bank_account_id IS NULL OR l.bank_account_id = $3)
          AND i.due_date BETWEEN $4 AND $5
        ORDER BY i.due_date`,
      [account.organisationId, account.entityId, account.id, from, to],
    );
    return rows.map((r) => ({
      kind: 'loan_emi' as const,
      loanId: r.loan_id,
      loanName: r.name,
      installmentNo: Number(r.installment_no),
      dueDate: r.date,
      emiPaise: Number(r.emi_paise),
    }));
  }

  private async ruleTargetNames(
    manager: EntityManager,
    organisationId: string,
    rules: BankRule[],
  ): Promise<Map<string, string>> {
    const accountIds = rules
      .map((r) => (r.action.kind === 'categorise' ? r.action.accountId : null))
      .filter((x): x is string => !!x);
    const bankIds = rules
      .map((r) => (r.action.kind === 'transfer' ? r.action.toBankAccountId : null))
      .filter((x): x is string => !!x);
    const names = new Map<string, string>();
    if (accountIds.length) {
      const rows: Array<{ id: string; code: string; name: string }> = await manager.query(
        `SELECT id, code, name FROM books.accounts WHERE organisation_id = $1 AND id = ANY($2)`,
        [organisationId, accountIds],
      );
      for (const r of rows) names.set(r.id, `${r.code} ${r.name}`);
    }
    if (bankIds.length) {
      const rows: Array<{ id: string; name: string }> = await manager.query(
        `SELECT id, name FROM books.bank_accounts WHERE organisation_id = $1 AND id = ANY($2)`,
        [organisationId, bankIds],
      );
      for (const r of rows) names.set(r.id, r.name);
    }
    return names;
  }

  assertUncategorised(txn: BankTransaction): void {
    if (txn.status !== 'uncategorised')
      throw new BusinessRuleException(
        'bank.not_uncategorised',
        `This bank line is already ${txn.status}; undo that first`,
      );
  }
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
