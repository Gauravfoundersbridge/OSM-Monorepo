import { Injectable, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { EntityManager } from 'typeorm';
import { toPaise } from '../common/money';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from './accounts.service';
import { Account } from './entities/account.entity';
import { ACCOUNT_GROUP } from './entities/ledger.enums';
import { fiscalYearFor } from './fiscal-calendar';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class BalanceQuery {
  @IsUUID() entityId!: string;
  /** Account id, code or system key (`marketplace_receivable.amazon`). */
  @IsString() @MaxLength(64) account!: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(DATE) asOf?: string;
  @IsOptional() @IsIn(['true', 'false']) includeSubAccounts?: 'true' | 'false';
}

export class OpenItemsQuery extends BalanceQuery {
  @IsOptional() @IsString() @MaxLength(32) subLedgerKind?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize = 100;
}

export interface AccountBalance {
  accountId: string;
  code: string;
  name: string;
  asOf: string;
  includeSubAccounts: boolean;
  /** Debit-positive, base currency. */
  balancePaise: number;
  side: 'debit' | 'credit' | 'zero';
}

export interface OpenItem {
  subLedgerKind: string | null;
  subLedgerId: string | null;
  debitPaise: number;
  creditPaise: number;
  netPaise: number;
  lines: number;
  firstDate: string;
  lastDate: string;
}

export interface OpenItemsPage {
  account: { id: string; code: string; name: string };
  asOf: string;
  totalNetPaise: number;
  items: OpenItem[];
  total: number;
  page: number;
  pageSize: number;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Spec 3 LedgerQuery: balances and open items, read by other modules (step 3, over HTTP)
 * and by the chart of accounts screen. Base currency, posted entries only. Income and
 * expense accounts report the current fiscal year to date, as in the trial balance.
 */
@Injectable()
export class LedgerQueryService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly accounts: AccountsService,
  ) {}

  balance(organisationId: string, query: BalanceQuery): Promise<AccountBalance> {
    return this.orgContext.run(organisationId, async (manager) => {
      const asOf = query.asOf ?? today();
      const account = await this.findAccount(
        manager,
        organisationId,
        query.entityId,
        query.account,
      );
      const withChildren = query.includeSubAccounts === 'true';
      const ids = withChildren
        ? await this.withDescendants(manager, organisationId, account.id)
        : [account.id];
      const balances = await this.balances(manager, organisationId, query.entityId, asOf, ids);
      const total = ids.reduce((sum, id) => sum + (balances.get(id) ?? 0), 0);
      return {
        accountId: account.id,
        code: account.code,
        name: account.name,
        asOf,
        includeSubAccounts: withChildren,
        balancePaise: total,
        side: total > 0 ? 'debit' : total < 0 ? 'credit' : 'zero',
      };
    });
  }

  /**
   * What a control account is made of: one row per sub-ledger reference (settlement,
   * AWB, GRN, invoice) that has not netted to zero. The Amazon receivable's open items are
   * the settlements Amazon still owes.
   */
  openItems(organisationId: string, query: OpenItemsQuery): Promise<OpenItemsPage> {
    return this.orgContext.run(organisationId, async (manager) => {
      const asOf = query.asOf ?? today();
      const account = await this.findAccount(
        manager,
        organisationId,
        query.entityId,
        query.account,
      );
      const ids =
        query.includeSubAccounts === 'false'
          ? [account.id]
          : await this.withDescendants(manager, organisationId, account.id);
      const params: unknown[] = [organisationId, query.entityId, ids, asOf];
      let kindFilter = '';
      if (query.subLedgerKind) {
        params.push(query.subLedgerKind);
        kindFilter = `AND l.sub_ledger_kind = $${params.length}`;
      }
      const grouped = `
        SELECT l.sub_ledger_kind, l.sub_ledger_id,
               sum(l.debit_base_paise) AS debit, sum(l.credit_base_paise) AS credit,
               sum(l.debit_base_paise - l.credit_base_paise) AS net, count(*) AS lines,
               to_char(min(l.journal_date), 'YYYY-MM-DD') AS first_date,
               to_char(max(l.journal_date), 'YYYY-MM-DD') AS last_date
          FROM books.journal_lines l
          JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
         WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.account_id = ANY($3::uuid[])
           AND l.journal_date <= $4 ${kindFilter}
         GROUP BY l.sub_ledger_kind, l.sub_ledger_id
        HAVING sum(l.debit_base_paise - l.credit_base_paise) <> 0`;
      const [summary] = await manager.query(
        `SELECT count(*) AS n, COALESCE(sum(net), 0) AS total FROM (${grouped}) g`,
        params,
      );
      const offset = (query.page - 1) * query.pageSize;
      const rows: Array<Record<string, string | null>> = await manager.query(
        `${grouped} ORDER BY min(l.journal_date), l.sub_ledger_kind, l.sub_ledger_id
         LIMIT ${query.pageSize} OFFSET ${offset}`,
        params,
      );
      return {
        account: { id: account.id, code: account.code, name: account.name },
        asOf,
        totalNetPaise: toPaise(summary.total),
        items: rows.map((r) => ({
          subLedgerKind: r.sub_ledger_kind,
          subLedgerId: r.sub_ledger_id,
          debitPaise: toPaise(r.debit ?? 0),
          creditPaise: toPaise(r.credit ?? 0),
          netPaise: toPaise(r.net ?? 0),
          lines: Number(r.lines),
          firstDate: r.first_date as string,
          lastDate: r.last_date as string,
        })),
        total: Number(summary.n),
        page: query.page,
        pageSize: query.pageSize,
      };
    });
  }

  /** Balances of every account of an entity, for the chart of accounts list. */
  balanceMap(
    organisationId: string,
    entityId: string,
    asOf = today(),
  ): Promise<Map<string, number>> {
    return this.orgContext.run(organisationId, (manager) =>
      this.balances(manager, organisationId, entityId, asOf),
    );
  }

  /** Debit-positive balance per account as of a date (P&L accounts: fiscal year to date). */
  async balances(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    asOf: string,
    accountIds?: string[],
  ): Promise<Map<string, number>> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    const fyStart = fiscalYearFor(asOf, entity.fyStartMonth).start;
    const params: unknown[] = [organisationId, entityId, asOf, fyStart];
    let filter = '';
    if (accountIds) {
      params.push(accountIds);
      filter = `AND a.id = ANY($5::uuid[])`;
    }
    const rows: Array<{
      id: string;
      account_type: Account['accountType'];
      all_time: string;
      fy: string;
    }> = await manager.query(
      `SELECT a.id, a.account_type,
                COALESCE(sum(l.debit_base_paise - l.credit_base_paise), 0) AS all_time,
                COALESCE(sum(l.debit_base_paise - l.credit_base_paise) FILTER (WHERE l.journal_date >= $4), 0) AS fy
           FROM books.accounts a
           LEFT JOIN (books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft')
             ON l.account_id = a.id AND l.organisation_id = $1 AND l.journal_date <= $3
          WHERE a.organisation_id = $1 AND a.entity_id = $2 ${filter}
          GROUP BY a.id`,
      params,
    );
    const result = new Map<string, number>();
    for (const row of rows) {
      const group = ACCOUNT_GROUP[row.account_type];
      result.set(
        row.id,
        toPaise(group === 'income' || group === 'expense' ? row.fy : row.all_time),
      );
    }
    return result;
  }

  private async findAccount(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    ref: string,
  ): Promise<Account> {
    const account = UUID.test(ref)
      ? await manager.findOne(Account, { where: { id: ref, organisationId, entityId } })
      : await this.accounts.resolve(manager, organisationId, entityId, ref, { exact: true });
    if (!account) throw new NotFoundException(`Account ${ref} not found in this entity`);
    return account;
  }

  private async withDescendants(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<string[]> {
    const rows: Array<{ id: string }> = await manager.query(
      `WITH RECURSIVE down AS (
         SELECT id FROM books.accounts WHERE id = $2 AND organisation_id = $1
         UNION ALL
         SELECT a.id FROM books.accounts a JOIN down ON a.parent_id = down.id WHERE a.organisation_id = $1
       ) SELECT id FROM down`,
      [organisationId, id],
    );
    return rows.map((r) => r.id);
  }
}
