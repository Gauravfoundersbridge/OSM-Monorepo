import { Injectable, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { EntityManager } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { toPaise } from '../common/money';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { Account } from '../ledger/entities/account.entity';
import { ACCOUNT_GROUP, AccountGroup, AccountType } from '../ledger/entities/ledger.enums';
import { fiscalYearFor } from '../ledger/fiscal-calendar';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class TrialBalanceQuery {
  @IsUUID() entityId!: string;
  @IsDateString({ strict: true }) @Matches(DATE) from!: string;
  @IsDateString({ strict: true }) @Matches(DATE) to!: string;
  @IsOptional() @IsIn(['true', 'false']) includeZero?: 'true' | 'false';
}

export class GeneralLedgerQuery {
  @IsUUID() entityId!: string;
  @IsUUID() accountId!: string;
  @IsDateString({ strict: true }) @Matches(DATE) from!: string;
  @IsDateString({ strict: true }) @Matches(DATE) to!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) pageSize = 500;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  accountType: AccountType;
  group: AccountGroup;
  parentId: string | null;
  openingDebitPaise: number;
  openingCreditPaise: number;
  debitPaise: number;
  creditPaise: number;
  closingDebitPaise: number;
  closingCreditPaise: number;
}

export interface TrialBalance {
  entityId: string;
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totals: Omit<
    TrialBalanceRow,
    'accountId' | 'code' | 'name' | 'accountType' | 'group' | 'parentId'
  >;
  balanced: boolean;
}

export interface LedgerRow {
  journalId: string;
  journalNo: string;
  journalDate: string;
  sourceKind: string;
  narration: string | null;
  description: string | null;
  partyId: string | null;
  subLedgerKind: string | null;
  subLedgerId: string | null;
  debitPaise: number;
  creditPaise: number;
  /** Debit-positive running balance. */
  balancePaise: number;
}

export interface GeneralLedger {
  account: Pick<Account, 'id' | 'code' | 'name' | 'accountType'>;
  from: string;
  to: string;
  openingPaise: number;
  closingPaise: number;
  totalDebitPaise: number;
  totalCreditPaise: number;
  rows: LedgerRow[];
  total: number;
  page: number;
  pageSize: number;
}

const split = (net: number) => ({ debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 });
const isPandL = (type: AccountType) => {
  const group = ACCOUNT_GROUP[type];
  return group === 'income' || group === 'expense';
};

/**
 * Reports are queries over posted journal lines (Spec 3 §4), in base currency. Income
 * and expense accounts start each fiscal year at zero; earlier years' profit appears in
 * the opening balance of retained earnings, as Zoho and Tally show it.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly orgContext: OrgContext) {}

  trialBalance(organisationId: string, query: TrialBalanceQuery): Promise<TrialBalance> {
    if (query.from > query.to) throw new BusinessRuleException('report.range', 'from is after to');
    return this.orgContext.run(organisationId, async (manager) => {
      const entity = await this.entity(manager, organisationId, query.entityId);
      const fyStart = fiscalYearFor(query.from, entity.fyStartMonth).start;
      const raw: Array<Record<string, string | null>> = await manager.query(
        `SELECT a.id, a.code, a.name, a.account_type, a.parent_id, a.system_key,
                COALESCE(sum(l.debit_base_paise - l.credit_base_paise) FILTER (WHERE l.journal_date < $3), 0) AS before_from,
                COALESCE(sum(l.debit_base_paise - l.credit_base_paise) FILTER (WHERE l.journal_date < $5), 0) AS before_fy,
                COALESCE(sum(l.debit_base_paise) FILTER (WHERE l.journal_date >= $3), 0) AS debit,
                COALESCE(sum(l.credit_base_paise) FILTER (WHERE l.journal_date >= $3), 0) AS credit
           FROM books.accounts a
           LEFT JOIN (books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft')
             ON l.account_id = a.id AND l.organisation_id = $1 AND l.journal_date <= $4
          WHERE a.organisation_id = $1 AND a.entity_id = $2
          GROUP BY a.id
          ORDER BY a.code`,
        [organisationId, query.entityId, query.from, query.to, fyStart],
      );
      let priorProfitNet = 0;
      const rows = raw.map((r) => {
        const type = r.account_type as AccountType;
        const beforeFrom = toPaise(r.before_from ?? 0);
        const beforeFy = toPaise(r.before_fy ?? 0);
        let openingNet = beforeFrom;
        if (isPandL(type)) {
          openingNet = beforeFrom - beforeFy;
          priorProfitNet += beforeFy;
        }
        return {
          r,
          type,
          openingNet,
          debit: toPaise(r.debit ?? 0),
          credit: toPaise(r.credit ?? 0),
        };
      });
      const retained =
        rows.find((x) => x.r.system_key === 'retained_earnings') ??
        rows.find((x) => x.type === AccountType.Equity);
      if (retained) retained.openingNet += priorProfitNet;

      const out: TrialBalanceRow[] = rows
        .map(({ r, type, openingNet, debit, credit }) => {
          const opening = split(openingNet);
          const closing = split(openingNet + debit - credit);
          return {
            accountId: r.id as string,
            code: r.code as string,
            name: r.name as string,
            accountType: type,
            group: ACCOUNT_GROUP[type],
            parentId: r.parent_id,
            openingDebitPaise: opening.debit,
            openingCreditPaise: opening.credit,
            debitPaise: debit,
            creditPaise: credit,
            closingDebitPaise: closing.debit,
            closingCreditPaise: closing.credit,
          };
        })
        .filter(
          (row) =>
            query.includeZero === 'true' ||
            row.openingDebitPaise ||
            row.openingCreditPaise ||
            row.debitPaise ||
            row.creditPaise,
        );
      const sum = (key: keyof TrialBalance['totals']) => out.reduce((t, row) => t + row[key], 0);
      const totals = {
        openingDebitPaise: sum('openingDebitPaise'),
        openingCreditPaise: sum('openingCreditPaise'),
        debitPaise: sum('debitPaise'),
        creditPaise: sum('creditPaise'),
        closingDebitPaise: sum('closingDebitPaise'),
        closingCreditPaise: sum('closingCreditPaise'),
      };
      return {
        entityId: query.entityId,
        from: query.from,
        to: query.to,
        rows: out,
        totals,
        balanced:
          totals.openingDebitPaise === totals.openingCreditPaise &&
          totals.debitPaise === totals.creditPaise &&
          totals.closingDebitPaise === totals.closingCreditPaise,
      };
    });
  }

  generalLedger(organisationId: string, query: GeneralLedgerQuery): Promise<GeneralLedger> {
    if (query.from > query.to) throw new BusinessRuleException('report.range', 'from is after to');
    return this.orgContext.run(organisationId, async (manager) => {
      const entity = await this.entity(manager, organisationId, query.entityId);
      const account = await manager.findOne(Account, {
        where: { id: query.accountId, organisationId, entityId: query.entityId },
      });
      if (!account) throw new NotFoundException(`Account ${query.accountId} not found`);
      const openingFrom = isPandL(account.accountType)
        ? fiscalYearFor(query.from, entity.fyStartMonth).start
        : '0001-01-01';
      const base = `FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
                    WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.account_id = $3`;
      const [summary] = await manager.query(
        `SELECT COALESCE(sum(l.debit_base_paise - l.credit_base_paise) FILTER (WHERE l.journal_date >= $6 AND l.journal_date < $4), 0) AS opening,
                COALESCE(sum(l.debit_base_paise) FILTER (WHERE l.journal_date >= $4), 0) AS debit,
                COALESCE(sum(l.credit_base_paise) FILTER (WHERE l.journal_date >= $4), 0) AS credit,
                count(*) FILTER (WHERE l.journal_date >= $4) AS n
           ${base} AND l.journal_date <= $5`,
        [organisationId, query.entityId, account.id, query.from, query.to, openingFrom],
      );
      const offset = (query.page - 1) * query.pageSize;
      const raw: Array<Record<string, string | null>> = await manager.query(
        `SELECT j.id AS journal_id, j.journal_no, to_char(l.journal_date, 'YYYY-MM-DD') AS journal_date,
                j.source_kind, j.narration, l.description, l.party_id, l.sub_ledger_kind, l.sub_ledger_id,
                l.debit_base_paise AS debit, l.credit_base_paise AS credit,
                sum(l.debit_base_paise - l.credit_base_paise)
                  OVER (ORDER BY l.journal_date, j.posted_at, j.id, l.line_no) AS running
           ${base} AND l.journal_date BETWEEN $4 AND $5
          ORDER BY l.journal_date, j.posted_at, j.id, l.line_no
          LIMIT $6 OFFSET $7`,
        [organisationId, query.entityId, account.id, query.from, query.to, query.pageSize, offset],
      );
      const opening = toPaise(summary.opening);
      const debit = toPaise(summary.debit);
      const credit = toPaise(summary.credit);
      return {
        account: {
          id: account.id,
          code: account.code,
          name: account.name,
          accountType: account.accountType,
        },
        from: query.from,
        to: query.to,
        openingPaise: opening,
        closingPaise: opening + debit - credit,
        totalDebitPaise: debit,
        totalCreditPaise: credit,
        rows: raw.map((r) => ({
          journalId: r.journal_id as string,
          journalNo: r.journal_no as string,
          journalDate: r.journal_date as string,
          sourceKind: r.source_kind as string,
          narration: r.narration,
          description: r.description,
          partyId: r.party_id,
          subLedgerKind: r.sub_ledger_kind,
          subLedgerId: r.sub_ledger_id,
          debitPaise: toPaise(r.debit ?? 0),
          creditPaise: toPaise(r.credit ?? 0),
          balancePaise: opening + toPaise(r.running ?? 0),
        })),
        total: Number(summary.n),
        page: query.page,
        pageSize: query.pageSize,
      };
    });
  }

  private async entity(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, { where: { id, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${id} not found`);
    return entity;
  }
}
