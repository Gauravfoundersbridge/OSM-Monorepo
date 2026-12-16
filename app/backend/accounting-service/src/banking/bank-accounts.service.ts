import { createHash, randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { checkPattern, firstRule, statementToBank, Suggestion } from './banking-rules';
import { BankingSupport, shiftDate } from './banking-support.service';
import {
  BankAccount,
  BankClearing,
  BankingSettings,
  BankReconciliation,
  BankRule,
  BankStatementImport,
  BankTransaction,
  BankTxnStatus,
  RuleAction,
} from './banking.entities';
import {
  BankingSettingsDto,
  CreateBankAccountDto,
  CreateBankRuleDto,
  CreateTransferDto,
  ImportStatementDto,
  ListEntriesQuery,
  ListTransactionsQuery,
  ManualTransactionDto,
  UpdateBankAccountDto,
  UpdateBankRuleDto,
} from './banking.dto';
import { parseStatement } from './statement-parser';

export interface BankAccountView extends BankAccount {
  ledgerCode: string;
  ledgerName: string;
  /** As the statement shows it (for a card: amount owed). */
  booksBalancePaise: number;
  /** Balance after the latest imported line that carried one. */
  bankBalancePaise: number | null;
  bankBalanceDate: string | null;
  differencePaise: number | null;
  uncategorisedCount: number;
  feedSource: 'statement upload' | 'manual';
  lastReconciledOn: string | null;
}

export interface LinkedEntry {
  journalLineId: string;
  journalId: string;
  journalNo: string | null;
  label: string;
  amountPaise: number;
}

export interface BankTransactionView extends BankTransaction {
  suggestions: Suggestion[];
  linked: LinkedEntry[];
}

export interface TransactionPage {
  items: BankTransactionView[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<'all' | BankTxnStatus, number>;
}

export interface ImportResult {
  preview: boolean;
  headers: string[];
  headerRow: number;
  /** First lines as read (preview) — to check the columns were understood. */
  sample: Array<{
    rowNo: number;
    txnDate: string;
    narration: string;
    reference: string | null;
    debitPaise: number;
    creditPaise: number;
    balancePaise: number | null;
  }>;
  rowsRead: number;
  rowsNew: number;
  rowsDuplicate: number;
  rowsBeforeOpening: number;
  rowsSkipped: number;
  problems: string[];
  warnings: string[];
  from: string | null;
  to: string | null;
  closingBalancePaise: number | null;
  importId: string | null;
}

const PARENT_KEY: Record<string, { key: string; type: AccountType }> = {
  current: { key: 'bank', type: AccountType.Bank },
  savings: { key: 'bank', type: AccountType.Bank },
  od: { key: 'bank', type: AccountType.Bank },
  cash_credit: { key: 'bank', type: AccountType.Bank },
  wallet: { key: 'bank', type: AccountType.Bank },
  cash: { key: 'cash', type: AccountType.Cash },
  credit_card: { key: 'credit_cards', type: AccountType.CreditCard },
};
const LEDGER_TYPES = [AccountType.Bank, AccountType.Cash, AccountType.CreditCard] as string[];

/**
 * Bank and cash accounts (Spec 3 §7 "Bank and cash accounts", "Statement imports"), their
 * lines and suggestions, bank rules and banking settings.
 */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly support: BankingSupport,
    private readonly accounts: AccountsService,
    private readonly journals: JournalsService,
  ) {}

  // ---------------------------------------------------------------- accounts

  list(organisationId: string, entityId: string): Promise<BankAccountView[]> {
    return this.run(organisationId, async (manager) => {
      const rows = await manager.find(BankAccount, {
        where: { organisationId, entityId },
        order: { isActive: 'DESC', name: 'ASC' },
      });
      return this.views(manager, rows);
    });
  }

  get(organisationId: string, id: string): Promise<BankAccountView> {
    return this.run(organisationId, async (manager) => {
      const [view] = await this.views(manager, [
        await this.support.bankAccount(manager, organisationId, id),
      ]);
      return view;
    });
  }

  create(
    organisationId: string,
    dto: CreateBankAccountDto,
    actor: string,
  ): Promise<BankAccountView> {
    return this.run(organisationId, async (manager) => {
      const entity = await manager.findOne(LegalEntity, {
        where: { id: dto.entityId, organisationId },
      });
      if (!entity) throw new NotFoundException(`Legal entity ${dto.entityId} not found`);
      const problems: string[] = [];
      if (dto.openingBalancePaise && !dto.openingDate)
        problems.push('Give the date of the opening balance');
      if (dto.statementParser === 'generic' && !dto.csvMapping && dto.type !== 'cash')
        problems.push("Map the columns of this bank's statement, or choose HDFC or ICICI");
      let ledger: Account;
      if (dto.accountId) {
        ledger = await this.support.account(manager, organisationId, dto.accountId);
        if (ledger.entityId !== entity.id)
          problems.push('Ledger account not found in this company');
        else if (!LEDGER_TYPES.includes(ledger.accountType) && dto.type !== 'gateway_nodal')
          problems.push(`${ledger.code} ${ledger.name} is not a bank, cash or credit card account`);
        else if (
          await manager.findOne(BankAccount, { where: { organisationId, accountId: ledger.id } })
        )
          problems.push(`${ledger.code} ${ledger.name} already has a bank account`);
      } else if (dto.type === 'gateway_nodal') {
        problems.push(
          'Choose the gateway account (e.g. 1231 Razorpay) for a gateway nodal account',
        );
        ledger = undefined as unknown as Account;
      } else ledger = await this.newLedgerAccount(manager, organisationId, entity.id, dto, actor);
      if (problems.length) throw new BusinessRulesException('bank_account.invalid', problems);

      const account = await manager.save(
        manager.create(BankAccount, {
          organisationId,
          entityId: entity.id,
          accountId: ledger.id,
          name: dto.name.trim(),
          bankName: dto.bankName?.trim() || null,
          accountNoLast4: dto.accountNoLast4 ?? null,
          ifsc: dto.ifsc ?? null,
          type: dto.type,
          currency: 'INR',
          statementParser: dto.statementParser ?? 'generic',
          csvMapping: dto.csvMapping ?? null,
          openingBalancePaise: 0,
          openingDate: null,
          openingJournalId: null,
          lastImportAt: null,
          isActive: true,
          createdBy: actor,
        }),
      );
      if (dto.openingDate)
        await this.recordOpening(
          manager,
          account,
          dto.openingBalancePaise ?? 0,
          dto.openingDate,
          actor,
        );
      const [view] = await this.views(manager, [account]);
      return view;
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateBankAccountDto,
    actor: string,
  ): Promise<BankAccountView> {
    return this.run(organisationId, async (manager) => {
      const account = await this.support.bankAccount(manager, organisationId, id, true);
      if (account.version !== dto.version)
        throw new BusinessRuleException(
          'bank_account.version',
          'Changed by someone else; reload it',
        );
      if (dto.name !== undefined) account.name = dto.name.trim();
      if (dto.bankName !== undefined) account.bankName = dto.bankName?.trim() || null;
      if (dto.accountNoLast4 !== undefined) account.accountNoLast4 = dto.accountNoLast4;
      if (dto.ifsc !== undefined) account.ifsc = dto.ifsc;
      if (dto.statementParser !== undefined) account.statementParser = dto.statementParser;
      if (dto.csvMapping !== undefined) account.csvMapping = dto.csvMapping;
      if (dto.isActive !== undefined) account.isActive = dto.isActive;
      await manager.save(account);
      if (dto.openingDate !== undefined || dto.openingBalancePaise !== undefined) {
        if (account.openingJournalId || account.openingDate)
          throw new BusinessRuleException(
            'bank_account.opening_set',
            'The opening balance is already recorded; correct it with a journal',
          );
        if (!dto.openingDate)
          throw new BusinessRuleException(
            'bank_account.opening_date',
            'Give the date of the opening balance',
          );
        await this.recordOpening(
          manager,
          account,
          dto.openingBalancePaise ?? 0,
          dto.openingDate,
          actor,
        );
      }
      const [view] = await this.views(manager, [account]);
      return view;
    });
  }

  /**
   * Opening balance: a journal against "Opening balance adjustments", and the first
   * (opening) reconciliation, so later reconciliations start from it.
   */
  private async recordOpening(
    manager: EntityManager,
    account: BankAccount,
    statementPaise: number,
    date: string,
    actor: string,
  ): Promise<void> {
    const org = account.organisationId;
    const amount = statementToBank(account.type === 'credit_card', statementPaise);
    const recon = await manager.save(
      manager.create(BankReconciliation, {
        organisationId: org,
        entityId: account.entityId,
        bankAccountId: account.id,
        periodStart: date,
        periodEnd: date,
        statementClosingPaise: amount,
        clearedPaise: amount,
        booksClosingPaise: amount,
        status: 'completed',
        isOpening: true,
        ticked: [],
        completedBy: actor,
        completedAt: new Date(),
        createdBy: actor,
      }),
    );
    if (amount !== 0) {
      const offset = await this.accounts.resolve(
        manager,
        org,
        account.entityId,
        'opening_balance_offset',
      );
      if (!offset)
        throw new BusinessRuleException(
          'bank_account.offset',
          'Opening balance adjustments account is missing',
        );
      const journal = await this.journals.postNew(
        manager,
        org,
        {
          entityId: account.entityId,
          journalDate: date,
          narration: `Opening balance of ${account.name}`,
          type: JournalType.Opening,
          sourceKind: JournalSource.Opening,
          sourceId: account.id,
          lines: [
            {
              accountId: account.accountId,
              debitPaise: Math.max(amount, 0),
              creditPaise: Math.max(-amount, 0),
            },
            {
              accountId: offset.id,
              debitPaise: Math.max(-amount, 0),
              creditPaise: Math.max(amount, 0),
            },
          ],
        },
        actor,
        {},
      );
      const [line] = await manager.query(
        `SELECT id FROM books.journal_lines WHERE organisation_id = $1 AND journal_id = $2 AND account_id = $3`,
        [org, journal.id, account.accountId],
      );
      await manager.save(
        manager.create(BankClearing, {
          organisationId: org,
          entityId: account.entityId,
          bankAccountId: account.id,
          journalLineId: line.id,
          amountPaise: amount,
          bankTransactionId: null,
          reconciliationId: recon.id,
          createdBy: actor,
        }),
      );
      account.openingJournalId = journal.id;
    }
    account.openingBalancePaise = statementPaise;
    account.openingDate = date;
    await manager.save(account);
  }

  /** A new ledger account under Bank accounts, Petty cash or Credit cards. */
  private async newLedgerAccount(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    dto: CreateBankAccountDto,
    actor: string,
  ): Promise<Account> {
    const where = PARENT_KEY[dto.type];
    const parent = await this.accounts.resolve(manager, organisationId, entityId, where.key, {
      exact: true,
    });
    if (!parent)
      throw new BusinessRuleException(
        'bank_account.parent',
        `The ${where.key} parent account is missing`,
      );
    const codes: Array<{ code: string }> = await manager.query(
      `SELECT code FROM books.accounts WHERE organisation_id = $1 AND entity_id = $2 AND code LIKE $3`,
      [organisationId, entityId, `${parent.code}.%`],
    );
    const used = new Set(codes.map((c) => c.code));
    let n = 1;
    while (used.has(`${parent.code}.${String(n).padStart(2, '0')}`)) n++;
    return manager.save(
      manager.create(Account, {
        organisationId,
        entityId,
        code: `${parent.code}.${String(n).padStart(2, '0')}`,
        name: dto.name.trim().slice(0, 200),
        accountType: where.type,
        parentId: parent.id,
        schedule3Line: parent.schedule3Line,
        isControl: false,
        controlKind: null,
        currency: null,
        isBank: where.type === AccountType.Bank,
        isActive: true,
        isSystem: false,
        systemKey: null,
        description:
          [dto.bankName, dto.accountNoLast4 ? `A/c ••${dto.accountNoLast4}` : null]
            .filter(Boolean)
            .join(' ') || null,
        createdBy: actor,
      }),
    );
  }

  private async views(manager: EntityManager, rows: BankAccount[]): Promise<BankAccountView[]> {
    if (!rows.length) return [];
    const org = rows[0].organisationId;
    const ledgers = await manager.query(
      `SELECT id, code, name FROM books.accounts WHERE organisation_id = $1 AND id = ANY($2)`,
      [org, rows.map((r) => r.accountId)],
    );
    const ledger = new Map<string, { code: string; name: string }>(
      ledgers.map((l: { id: string; code: string; name: string }) => [l.id, l]),
    );
    const balances = await this.support.booksBalances(
      manager,
      org,
      rows.map((r) => r.accountId),
    );
    const counts: Array<{ bank_account_id: string; n: string }> = await manager.query(
      `SELECT bank_account_id, COUNT(*) AS n FROM books.bank_transactions
        WHERE organisation_id = $1 AND bank_account_id = ANY($2) AND status = 'uncategorised'
        GROUP BY bank_account_id`,
      [org, rows.map((r) => r.id)],
    );
    const latest: Array<{ bank_account_id: string; balance_paise: string; date: string }> =
      await manager.query(
        `SELECT DISTINCT ON (bank_account_id) bank_account_id, balance_paise,
                to_char(txn_date, 'YYYY-MM-DD') AS date
           FROM books.bank_transactions
          WHERE organisation_id = $1 AND bank_account_id = ANY($2) AND balance_paise IS NOT NULL
          ORDER BY bank_account_id, txn_date DESC, created_at DESC`,
        [org, rows.map((r) => r.id)],
      );
    const reconciled: Array<{ bank_account_id: string; date: string }> = await manager.query(
      `SELECT bank_account_id, to_char(MAX(period_end), 'YYYY-MM-DD') AS date
         FROM books.bank_reconciliations
        WHERE organisation_id = $1 AND bank_account_id = ANY($2) AND status = 'completed'
        GROUP BY bank_account_id`,
      [org, rows.map((r) => r.id)],
    );
    return rows.map((r) => {
      const card = r.type === 'credit_card';
      const books = statementToBank(card, balances.get(r.accountId) ?? 0);
      const last = latest.find((l) => l.bank_account_id === r.id);
      const bank = last ? Number(last.balance_paise) : null;
      return {
        ...r,
        ledgerCode: ledger.get(r.accountId)?.code ?? '',
        ledgerName: ledger.get(r.accountId)?.name ?? '',
        booksBalancePaise: books,
        bankBalancePaise: bank,
        bankBalanceDate: last?.date ?? null,
        differencePaise: bank === null ? null : bank - books,
        uncategorisedCount: Number(counts.find((c) => c.bank_account_id === r.id)?.n ?? 0),
        feedSource: r.type === 'cash' ? 'manual' : 'statement upload',
        lastReconciledOn: reconciled.find((x) => x.bank_account_id === r.id)?.date ?? null,
      };
    });
  }

  // ---------------------------------------------------------------- statements

  importStatement(
    organisationId: string,
    id: string,
    dto: ImportStatementDto,
    actor: string,
  ): Promise<ImportResult> {
    return this.run(organisationId, async (manager) => {
      const account = await this.support.bankAccount(manager, organisationId, id, !dto.preview);
      if (!account.isActive)
        throw new BusinessRuleException('bank_account.inactive', 'This bank account is inactive');
      const parser = dto.parser ?? account.statementParser;
      const mapping = dto.mapping ?? account.csvMapping;
      const parsed = parseStatement(dto.content, parser, mapping);
      const usable = parsed.lines.filter(
        (l) => !account.openingDate || l.txnDate > account.openingDate,
      );
      const beforeOpening = parsed.lines.length - usable.length;
      const existing: Array<{ fingerprint: string }> = usable.length
        ? await manager.query(
            `SELECT fingerprint FROM books.bank_transactions
              WHERE organisation_id = $1 AND bank_account_id = $2 AND fingerprint = ANY($3)`,
            [organisationId, account.id, usable.map((l) => l.fingerprint)],
          )
        : [];
      const known = new Set(existing.map((e) => e.fingerprint));
      const fresh = usable.filter((l) => !known.has(l.fingerprint));
      const warnings = [...parsed.warnings];
      if (beforeOpening)
        warnings.push(
          `${beforeOpening} line(s) dated on or before the opening balance date (${account.openingDate}) are already in the opening balance and were left out`,
        );
      const result: ImportResult = {
        preview: !!dto.preview,
        headers: parsed.headers,
        headerRow: parsed.headerRow,
        sample: parsed.lines.slice(0, 20).map((l) => ({
          rowNo: l.rowNo,
          txnDate: l.txnDate,
          narration: l.narration,
          reference: l.reference,
          debitPaise: l.debitPaise,
          creditPaise: l.creditPaise,
          balancePaise: l.balancePaise,
        })),
        rowsRead: parsed.lines.length,
        rowsNew: fresh.length,
        rowsDuplicate: usable.length - fresh.length,
        rowsBeforeOpening: beforeOpening,
        rowsSkipped: parsed.skipped,
        problems: parsed.problems,
        warnings,
        from: parsed.from,
        to: parsed.to,
        closingBalancePaise: parsed.closingBalancePaise,
        importId: null,
      };
      if (dto.preview) return result;
      if (!parsed.lines.length)
        throw new BusinessRulesException(
          'bank_import.empty',
          parsed.problems.length ? parsed.problems : ['No transactions found in this file'],
        );
      const log = await manager.save(
        manager.create(BankStatementImport, {
          organisationId,
          entityId: account.entityId,
          bankAccountId: account.id,
          fileName: dto.fileName,
          parser,
          rowsTotal: parsed.lines.length + parsed.problems.length,
          rowsImported: 0,
          rowsDuplicate: 0,
          rowsSkipped: parsed.skipped + beforeOpening,
          statementFrom: parsed.from,
          statementTo: parsed.to,
          closingBalancePaise: parsed.closingBalancePaise,
          problems: [...parsed.problems, ...warnings],
          createdBy: actor,
        }),
      );
      const rules = await manager.find(BankRule, {
        where: { organisationId, entityId: account.entityId, isActive: true },
      });
      let inserted = 0;
      for (const l of fresh) {
        const rule = firstRule(rules, { ...l, bankAccountId: account.id });
        const rows: unknown[] = await manager.query(
          `INSERT INTO books.bank_transactions
             (organisation_id, entity_id, bank_account_id, txn_date, value_date, narration, reference,
              debit_paise, credit_paise, balance_paise, source, import_id, fingerprint, status, rule_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'import',$11,$12,'uncategorised',$13,$14)
           ON CONFLICT ("bank_account_id", "fingerprint") DO NOTHING RETURNING id`,
          [
            organisationId,
            account.entityId,
            account.id,
            l.txnDate,
            l.valueDate,
            l.narration,
            l.reference,
            l.debitPaise,
            l.creditPaise,
            l.balancePaise,
            log.id,
            l.fingerprint,
            rule?.id ?? null,
            actor,
          ],
        );
        inserted += rows.length;
      }
      log.rowsImported = inserted;
      log.rowsDuplicate = usable.length - inserted;
      await manager.save(log);
      account.lastImportAt = new Date();
      if (dto.parser) account.statementParser = dto.parser;
      if (dto.mapping) account.csvMapping = dto.mapping;
      await manager.save(account);
      return {
        ...result,
        rowsNew: inserted,
        rowsDuplicate: usable.length - inserted,
        importId: log.id,
      };
    });
  }

  imports(organisationId: string, bankAccountId: string): Promise<BankStatementImport[]> {
    return this.run(organisationId, (manager) =>
      manager.find(BankStatementImport, {
        where: { organisationId, bankAccountId },
        order: { createdAt: 'DESC' },
        take: 200,
      }),
    );
  }

  addTransaction(
    organisationId: string,
    id: string,
    dto: ManualTransactionDto,
    actor: string,
  ): Promise<BankTransactionView> {
    return this.run(organisationId, async (manager) => {
      const account = await this.support.bankAccount(manager, organisationId, id);
      const problems: string[] = [];
      if (!dto.debitPaise === !dto.creditPaise)
        problems.push('Enter either the money out or the money in');
      if (account.openingDate && dto.txnDate <= account.openingDate)
        problems.push(`The line must be after the opening balance date (${account.openingDate})`);
      if (problems.length) throw new BusinessRulesException('bank_txn.invalid', problems);
      const txn = await manager.save(
        manager.create(BankTransaction, {
          organisationId,
          entityId: account.entityId,
          bankAccountId: account.id,
          txnDate: dto.txnDate,
          valueDate: null,
          narration: dto.narration.trim(),
          reference: dto.reference?.trim() || null,
          debitPaise: dto.debitPaise ?? 0,
          creditPaise: dto.creditPaise ?? 0,
          balancePaise: null,
          source: 'manual',
          importId: null,
          fingerprint: createHash('sha256').update(`manual|${randomUUID()}`).digest('hex'),
          status: 'uncategorised',
          action: null,
          createdJournalId: null,
          documentKind: null,
          documentId: null,
          ruleId: null,
          transferTxnId: null,
          excludeReason: null,
          notes: null,
          reconciliationId: null,
          reconciledAt: null,
          createdBy: actor,
        }),
      );
      return (await this.transactionViews(manager, account, [txn]))[0];
    });
  }

  // ---------------------------------------------------------------- lines

  transactions(
    organisationId: string,
    id: string,
    query: ListTransactionsQuery,
  ): Promise<TransactionPage> {
    return this.run(organisationId, async (manager) => {
      const account = await this.support.bankAccount(manager, organisationId, id);
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 100;
      const qb = manager
        .getRepository(BankTransaction)
        .createQueryBuilder('t')
        .where('t.organisationId = :org AND t.bankAccountId = :id', { org: organisationId, id });
      if (query.from) qb.andWhere('t.txnDate >= :from', { from: query.from });
      if (query.to) qb.andWhere('t.txnDate <= :to', { to: query.to });
      if (query.search)
        qb.andWhere('(t.narration ILIKE :s OR t.reference ILIKE :s)', {
          s: `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        });
      const countRows: Array<{ status: BankTxnStatus; n: string }> = await qb
        .clone()
        .select('t.status', 'status')
        .addSelect('COUNT(*)', 'n')
        .groupBy('t.status')
        .getRawMany();
      const counts = {
        all: 0,
        uncategorised: 0,
        matched: 0,
        categorised: 0,
        excluded: 0,
        transfer: 0,
      } as TransactionPage['counts'];
      for (const c of countRows) {
        counts[c.status] = Number(c.n);
        counts.all += Number(c.n);
      }
      if (query.status && query.status !== 'all')
        qb.andWhere('t.status = :status', { status: query.status });
      const [rows, total] = await qb
        .orderBy('t.txnDate', 'ASC')
        .addOrderBy('t.createdAt', 'ASC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      return {
        items: await this.transactionViews(manager, account, rows),
        total,
        page,
        pageSize,
        counts,
      };
    });
  }

  transaction(organisationId: string, id: string): Promise<BankTransactionView> {
    return this.run(organisationId, async (manager) => {
      const txn = await this.support.transaction(manager, organisationId, id);
      const account = await this.support.bankAccount(manager, organisationId, txn.bankAccountId);
      return (await this.transactionViews(manager, account, [txn]))[0];
    });
  }

  async transactionViews(
    manager: EntityManager,
    account: BankAccount,
    rows: BankTransaction[],
  ): Promise<BankTransactionView[]> {
    const suggestions = await this.support.suggestions(manager, account, rows);
    const linkedRows: Array<{
      bank_transaction_id: string;
      journal_line_id: string;
      journal_id: string;
      journal_no: string | null;
      narration: string | null;
      amount_paise: string;
    }> = rows.length
      ? await manager.query(
          `SELECT c.bank_transaction_id, c.journal_line_id, l.journal_id, j.journal_no, j.narration, c.amount_paise
             FROM books.bank_clearings c
             JOIN books.journal_lines l ON l.id = c.journal_line_id
             JOIN books.journals j ON j.id = l.journal_id
            WHERE c.organisation_id = $1 AND c.bank_transaction_id = ANY($2)`,
          [account.organisationId, rows.map((r) => r.id)],
        )
      : [];
    return rows.map((r) => ({
      ...r,
      suggestions: suggestions.get(r.id) ?? [],
      linked: linkedRows
        .filter((l) => l.bank_transaction_id === r.id)
        .map((l) => ({
          journalLineId: l.journal_line_id,
          journalId: l.journal_id,
          journalNo: l.journal_no,
          label: `${l.journal_no ?? ''}${l.narration ? ` — ${l.narration}` : ''}`.trim(),
          amountPaise: Number(l.amount_paise),
        })),
    }));
  }

  /** Book entries on this account not yet matched to a bank line (manual matching). */
  entries(organisationId: string, id: string, query: ListEntriesQuery) {
    return this.run(organisationId, async (manager) => {
      const account = await this.support.bankAccount(manager, organisationId, id);
      const to = query.to ?? '9999-12-31';
      const from = query.from ?? (query.to ? shiftDate(query.to, -180) : '1900-01-01');
      return this.support.entryCandidates(manager, account, from, to, query.search);
    });
  }

  // ---------------------------------------------------------------- transfers (manual)

  /** A transfer between own accounts entered by hand (Dr to, Cr from); bank lines match it later. */
  transfer(organisationId: string, dto: CreateTransferDto, actor: string) {
    return this.run(organisationId, async (manager) => {
      if (dto.fromBankAccountId === dto.toBankAccountId)
        throw new BusinessRuleException('bank_transfer.same', 'Choose two different accounts');
      const from = await this.support.bankAccount(manager, organisationId, dto.fromBankAccountId);
      const to = await this.support.bankAccount(manager, organisationId, dto.toBankAccountId);
      if (from.entityId !== dto.entityId || to.entityId !== dto.entityId)
        throw new BusinessRuleException(
          'bank_transfer.entity',
          'Both accounts must belong to this company',
        );
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId: dto.entityId,
          journalDate: dto.date,
          narration: `Transfer from ${from.name} to ${to.name}`,
          referenceNo: dto.referenceNo ?? null,
          notes: dto.notes ?? null,
          type: JournalType.Contra,
          sourceKind: JournalSource.Bank,
          sourceId: null,
          lines: [
            { accountId: to.accountId, debitPaise: dto.amountPaise, creditPaise: 0 },
            { accountId: from.accountId, debitPaise: 0, creditPaise: dto.amountPaise },
          ],
        },
        actor,
        {},
      );
      return this.journals.view(manager, organisationId, journal.id);
    });
  }

  transfers(organisationId: string, entityId: string) {
    return this.run(organisationId, async (manager) => {
      const rows: Array<{
        id: string;
        journal_no: string;
        date: string;
        narration: string;
        reference_no: string | null;
        amount: string;
        status: string;
      }> = await manager.query(
        `SELECT j.id, j.journal_no, to_char(j.journal_date, 'YYYY-MM-DD') AS date, j.narration,
                j.reference_no, j.total_debit_paise AS amount, j.status::text AS status
           FROM books.journals j
          WHERE j.organisation_id = $1 AND j.entity_id = $2 AND j.source_kind = 'bank' AND j.type = 'contra'
          ORDER BY j.journal_date DESC, j.journal_no DESC LIMIT 500`,
        [organisationId, entityId],
      );
      return rows.map((r) => ({
        journalId: r.id,
        journalNo: r.journal_no,
        date: r.date,
        narration: r.narration,
        referenceNo: r.reference_no,
        amountPaise: Number(r.amount),
        status: r.status,
      }));
    });
  }

  // ---------------------------------------------------------------- rules

  rules(organisationId: string, entityId: string): Promise<BankRule[]> {
    return this.run(organisationId, (manager) =>
      manager.find(BankRule, {
        where: { organisationId, entityId },
        order: { priority: 'ASC', name: 'ASC' },
      }),
    );
  }

  createRule(organisationId: string, dto: CreateBankRuleDto, actor: string): Promise<BankRule> {
    return this.run(organisationId, async (manager) => {
      await this.checkRule(manager, organisationId, dto.entityId, dto);
      return manager.save(
        manager.create(BankRule, {
          organisationId,
          entityId: dto.entityId,
          bankAccountId: dto.bankAccountId ?? null,
          name: dto.name.trim(),
          priority: dto.priority ?? 100,
          direction: dto.direction ?? 'any',
          conditions: dto.conditions,
          action: dto.action,
          isActive: dto.isActive ?? true,
          createdBy: actor,
        }),
      );
    });
  }

  updateRule(organisationId: string, id: string, dto: UpdateBankRuleDto): Promise<BankRule> {
    return this.run(organisationId, async (manager) => {
      const rule = await manager.findOne(BankRule, { where: { id, organisationId } });
      if (!rule) throw new NotFoundException(`Bank rule ${id} not found`);
      if (rule.version !== dto.version)
        throw new BusinessRuleException('bank_rule.version', 'Changed by someone else; reload it');
      const next = {
        name: dto.name?.trim() ?? rule.name,
        bankAccountId: dto.bankAccountId === undefined ? rule.bankAccountId : dto.bankAccountId,
        priority: dto.priority ?? rule.priority,
        direction: dto.direction ?? rule.direction,
        conditions: dto.conditions ?? rule.conditions,
        action: dto.action ?? rule.action,
        isActive: dto.isActive ?? rule.isActive,
      };
      await this.checkRule(manager, organisationId, rule.entityId, next);
      Object.assign(rule, next);
      return manager.save(rule);
    });
  }

  deleteRule(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const rule = await manager.findOne(BankRule, { where: { id, organisationId } });
      if (!rule) throw new NotFoundException(`Bank rule ${id} not found`);
      const used = await manager.count(BankTransaction, { where: { organisationId, ruleId: id } });
      if (used) {
        // Lines remember which rule suggested them; keep the rule, switched off.
        rule.isActive = false;
        await manager.save(rule);
        return;
      }
      await manager.delete(BankRule, { id, organisationId });
    });
  }

  private async checkRule(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    dto: {
      bankAccountId?: string | null;
      conditions: CreateBankRuleDto['conditions'];
      action: RuleAction;
    },
  ): Promise<void> {
    const problems: string[] = [];
    const c = dto.conditions;
    const pattern = checkPattern(c.narrationPattern);
    if (pattern) problems.push(pattern);
    if (
      !(c.narrationContains ?? []).some((w) => w.trim()) &&
      !c.narrationPattern &&
      c.minPaise === undefined &&
      c.maxPaise === undefined
    )
      problems.push(
        'Give at least one condition: words in the narration, a pattern or an amount range',
      );
    if (c.minPaise !== undefined && c.maxPaise !== undefined && c.minPaise > c.maxPaise)
      problems.push('The lowest amount is above the highest');
    if (dto.bankAccountId) {
      const ba = await manager.findOne(BankAccount, {
        where: { id: dto.bankAccountId, organisationId },
      });
      if (!ba || ba.entityId !== entityId) problems.push('Bank account not found in this company');
    }
    const a = dto.action as RuleAction | undefined;
    if (!a || !['categorise', 'transfer', 'match'].includes(a.kind))
      problems.push('Action must be categorise, transfer or match');
    else if (a.kind === 'categorise') {
      const acc = a.accountId
        ? await manager.findOne(Account, { where: { id: a.accountId, organisationId } })
        : null;
      if (!acc || acc.entityId !== entityId) problems.push('Choose the account to categorise to');
      else if (!acc.isActive) problems.push(`Account ${acc.code} is inactive`);
    } else if (a.kind === 'transfer') {
      const ba = a.toBankAccountId
        ? await manager.findOne(BankAccount, { where: { id: a.toBankAccountId, organisationId } })
        : null;
      if (!ba || ba.entityId !== entityId) problems.push('Choose the other bank account');
    } else if (!['invoice', 'bill', 'entry'].includes(a.documentType))
      problems.push('Match to invoice, bill or entry');
    if (problems.length) throw new BusinessRulesException('bank_rule.invalid', problems);
  }

  // ---------------------------------------------------------------- settings

  settings(organisationId: string, entityId: string) {
    return this.run(organisationId, (manager) =>
      this.support.settings(manager, organisationId, entityId),
    );
  }

  saveSettings(organisationId: string, dto: BankingSettingsDto, actor: string) {
    return this.run(organisationId, async (manager) => {
      let row = await manager.findOne(BankingSettings, {
        where: { organisationId, entityId: dto.entityId },
      });
      if (!row)
        row = manager.create(BankingSettings, {
          organisationId,
          entityId: dto.entityId,
          amountTolerancePaise: 200,
          dateWindowDays: 3,
          createdBy: actor,
        });
      if (dto.amountTolerancePaise !== undefined)
        row.amountTolerancePaise = dto.amountTolerancePaise;
      if (dto.dateWindowDays !== undefined) row.dateWindowDays = dto.dateWindowDays;
      await manager.save(row);
      return this.support.settings(manager, organisationId, dto.entityId);
    });
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
