import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { periodSums } from '../ledger/period-sums';
import { BusinessRuleException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountType } from '../ledger/entities/ledger.enums';
import { dayBefore, fiscalYearFor } from '../ledger/fiscal-calendar';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { todayInIndia } from '../tax/tax-rates.service';
import { ageItems, AgeingBasis, bucketsFor, OpenItemInput, summarise } from './ageing';
import { GST_STATES } from '../tax/gstin';
import { ReportCatalogueEntry, REPORT_CATALOGUE, reportDefinition } from './report-catalogue';
import { RegisterDef, registerOf } from './registers';
import {
  Cell,
  percentChange,
  ReportCheck,
  ReportColumn,
  ReportResult,
  ReportRow,
} from './report-model';
import {
  asOfDates,
  ColumnSplit,
  daysBetween,
  comparisonPeriod,
  DateRange,
  rangeLabel,
  ReportColumnPeriod,
  resolvePeriod,
  shortDate,
  splitRange,
} from './report-period';
import { ReportQuery } from './reports.dto';
import { ReportsService } from './reports.service';
import {
  AccountInfo,
  balanceSheet,
  Balances,
  cashFlow,
  profitAndLoss,
  retainedEarningsAccount,
  StatementRow,
} from './statements';

const PL_TYPES = new Set<string>([
  AccountType.Income,
  AccountType.OtherIncome,
  AccountType.CostOfGoodsSold,
  AccountType.Expense,
  AccountType.OtherExpense,
]);
const CASH_TYPES = new Set<string>([AccountType.Cash, AccountType.Bank]);
const isPl = (a: AccountInfo) => PL_TYPES.has(a.type);

/** A column of sums: a date range, or everything up to a date (`from` null). */
interface SumRange {
  from: string | null;
  to: string;
}

interface SumOptions {
  /** Leave out opening-balance journals (cash flow movements). */
  excludeOpening?: boolean;
  /** Only opening-balance journals. */
  onlyOpening?: boolean;
  filters?: { locationId?: string; costCentreId?: string; gstRegistrationId?: string };
}

const money = (key: string, label: string, period?: DateRange): ReportColumn => ({
  key,
  label,
  kind: 'money',
  ...(period ? { from: period.from, to: period.to } : {}),
});

/**
 * B8a reports (Spec 3 §16): profit and loss, balance sheet, cash flow and receivable and
 * payable ageing, all read from posted journal lines in base currency, in one shape
 * (ReportResult) for the viewer and the exports. Drafts are left out; reversed journals
 * and their reversals both count, so they cancel, as in the trial balance.
 */
@Injectable()
export class FinancialReportsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly reports: ReportsService,
  ) {}

  catalogue(): ReportCatalogueEntry[] {
    return REPORT_CATALOGUE;
  }

  async run(
    org: string,
    code: string,
    query: ReportQuery,
    today = todayInIndia(),
    options: RunOptions = {},
  ): Promise<ReportResult> {
    const definition = reportDefinition(code);
    if (!definition?.runnable) throw new NotFoundException(`Report ${code} not found`);
    const result = await this.orgContext.run(org, async (manager) => {
      const entity = await manager.findOne(LegalEntity, {
        where: { id: query.entityId, organisationId: org },
      });
      if (!entity) throw new NotFoundException(`Legal entity ${query.entityId} not found`);
      const ctx: Ctx = { manager, org, entity, query, today, limit: options.limit ?? 5000 };
      return this.dispatch(ctx, code);
    });
    if (options.windows) assertInWindow(result, options.windows);
    return result;
  }

  private dispatch(ctx: Ctx, code: string): Promise<ReportResult> {
    {
      switch (code) {
        case 'profit_and_loss':
          return this.profitAndLoss(ctx);
        case 'balance_sheet':
          return this.balanceSheet(ctx);
        case 'cash_flow':
          return this.cashFlow(ctx);
        case 'ar_ageing_summary':
          return this.ageing(ctx, 'receivable', 'summary');
        case 'ar_ageing_details':
          return this.ageing(ctx, 'receivable', 'details');
        case 'ap_ageing_summary':
          return this.ageing(ctx, 'payable', 'summary');
        case 'ap_ageing_details':
          return this.ageing(ctx, 'payable', 'details');
        case 'trial_balance':
          return this.trialBalance(ctx);
        case 'movement_of_equity':
          return this.movementOfEquity(ctx);
        case 'business_ratios':
          return this.ratios(ctx);
        case 'pl_by_channel':
          return this.profitByChannel(ctx);
        case 'bank_book':
          return this.book(ctx, 'bank');
        case 'cash_book':
          return this.book(ctx, 'cash');
        case 'bank_reconciliation_statement':
          return this.bankReconciliation(ctx);
        case 'trial_balance_by_period':
          return this.trialBalanceByPeriod(ctx);
        case 'gst_liability':
          return this.gstLiability(ctx);
        case 'gstr9_pack':
          return this.gstr9(ctx);
        default: {
          const register = registerOf(code);
          if (register) return this.register(ctx, register);
          throw new NotFoundException(`Report ${code} not found`);
        }
      }
    }
  }

  // ------------------------------------------------------------ periods

  private range(ctx: Ctx, defaultPreset: NonNullable<ReportQuery['preset']>): DateRange {
    const preset = ctx.query.preset ?? (ctx.query.from && ctx.query.to ? 'custom' : defaultPreset);
    try {
      return resolvePeriod(preset, ctx.today, ctx.entity.fyStartMonth, {
        from: ctx.query.from,
        to: ctx.query.to,
      });
    } catch (error) {
      throw new BusinessRuleException('report.period', (error as Error).message);
    }
  }

  /** Period columns plus a comparison column, or month/quarter columns (not both). */
  private periodColumns(
    ctx: Ctx,
    range: DateRange,
  ): { periods: ReportColumnPeriod[]; compared: boolean } {
    const split: ColumnSplit = ctx.query.columns ?? 'total';
    const compare = ctx.query.compare ?? 'none';
    if (split !== 'total' && compare !== 'none')
      throw new BusinessRuleException(
        'report.columns',
        'Compare with another period, or split into months or quarters, not both',
      );
    let periods: ReportColumnPeriod[];
    try {
      periods = splitRange(range, split, ctx.entity.fyStartMonth);
    } catch (error) {
      throw new BusinessRuleException('report.columns', (error as Error).message);
    }
    const other = comparisonPeriod(range, compare);
    if (other) periods.push({ key: 'c1', label: rangeLabel(other), ...other });
    return { periods, compared: !!other };
  }

  // ------------------------------------------------------------ ledger reads

  private async accounts(ctx: Ctx): Promise<AccountInfo[]> {
    const rows: Array<Record<string, string | null>> = await ctx.manager.query(
      `SELECT id, code, name, account_type, parent_id, schedule3_line, system_key
         FROM books.accounts WHERE organisation_id = $1 AND entity_id = $2 ORDER BY code`,
      [ctx.org, ctx.entity.id],
    );
    return rows.map((r) => ({
      id: r.id as string,
      code: r.code as string,
      name: r.name as string,
      type: r.account_type as AccountType,
      parentId: r.parent_id,
      schedule3: r.schedule3_line,
      systemKey: r.system_key,
    }));
  }

  /** Debit-positive sums per account, one per range (filtered ones in one pass over the lines). */
  private async sums(ctx: Ctx, ranges: SumRange[], options: SumOptions = {}): Promise<Balances> {
    const f0 = options.filters ?? {};
    // Whole company: the daily totals (B8d, ADR-B022).
    if (!f0.locationId && !f0.costCentreId && !f0.gstRegistrationId)
      return periodSums(ctx.manager, ctx.org, ctx.entity.id, ranges, {
        excludeOpening: options.excludeOpening,
        onlyOpening: options.onlyOpening,
      });
    const params: unknown[] = [ctx.org, ctx.entity.id];
    const p = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const columns = ranges.map((r, i) => {
      const cond = r.from
        ? `l.journal_date BETWEEN ${p(r.from)} AND ${p(r.to)}`
        : `l.journal_date <= ${p(r.to)}`;
      return `COALESCE(sum(l.debit_base_paise - l.credit_base_paise) FILTER (WHERE ${cond}), 0)::bigint AS c${i}`;
    });
    const latest = ranges.reduce((m, r) => (r.to > m ? r.to : m), ranges[0].to);
    const where = [`l.organisation_id = $1`, `l.entity_id = $2`, `l.journal_date <= ${p(latest)}`];
    if (ranges.every((r) => r.from)) {
      const earliest = ranges.reduce((m, r) => (r.from! < m ? r.from! : m), ranges[0].from!);
      where.push(`l.journal_date >= ${p(earliest)}`);
    }
    if (options.excludeOpening) where.push(`j.type <> 'opening'`);
    if (options.onlyOpening) where.push(`j.type = 'opening'`);
    const f = options.filters ?? {};
    if (f.locationId) where.push(`l.location_id = ${p(f.locationId)}`);
    if (f.costCentreId) where.push(`l.cost_centre_id = ${p(f.costCentreId)}`);
    if (f.gstRegistrationId) where.push(`l.gst_registration_id = ${p(f.gstRegistrationId)}`);
    const rows: Array<Record<string, string>> = await ctx.manager.query(
      `SELECT l.account_id, ${columns.join(', ')}
         FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        WHERE ${where.join(' AND ')}
        GROUP BY l.account_id`,
      params,
    );
    return new Map(rows.map((r) => [r.account_id, ranges.map((_, i) => Number(r[`c${i}`]))]));
  }

  /** Net profit (credit-positive) per range, from the P&L accounts. */
  private profitOf(accounts: AccountInfo[], balances: Balances, n: number): number[] {
    const out = Array.from({ length: n }, () => 0);
    for (const a of accounts.filter(isPl))
      (balances.get(a.id) ?? []).forEach((v, i) => (out[i] -= v));
    return out;
  }

  // ------------------------------------------------------------ profit and loss

  private async profitAndLoss(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_month');
    const { periods, compared } = this.periodColumns(ctx, range);
    const accounts = await this.accounts(ctx);
    const filters = {
      locationId: ctx.query.locationId,
      costCentreId: ctx.query.costCentreId,
      gstRegistrationId: ctx.query.gstRegistrationId,
    };
    const filtered = Object.values(filters).some(Boolean);
    const cash = ctx.query.accounting === 'cash';
    if (cash && filtered)
      throw new BusinessRuleException(
        'report.cash_filter',
        'Cash basis is for the whole company: clear the GSTIN filter',
      );
    const balances = cash
      ? await this.cashSums(ctx, periods)
      : await this.sums(ctx, periods, { filters });
    const format = ctx.query.format ?? 'standard';
    const built = profitAndLoss(
      accounts.filter(isPl),
      balances,
      periods.length,
      format,
      ctx.query.showZero === 'true',
    );

    const checks: ReportCheck[] = [];
    if (
      !cash &&
      !filtered &&
      !compared &&
      ctx.query.columns !== 'month' &&
      ctx.query.columns !== 'quarter'
    ) {
      const tb = await this.reports.trialBalance(ctx.org, {
        entityId: ctx.entity.id,
        from: range.from,
        to: range.to,
        includeZero: 'false',
      });
      const tbProfit = tb.rows
        .filter((r) => r.group === 'income' || r.group === 'expense')
        .reduce((t, r) => t + r.creditPaise - r.debitPaise, 0);
      checks.push({
        label: 'Ties to the trial balance',
        ok: tbProfit === built.netProfit[0],
        detail: `Trial balance income less expenses for the same dates: ${rupeesText(tbProfit)}`,
      });
    }
    if (filtered)
      checks.push({
        label: 'Filtered',
        ok: true,
        detail:
          'Only entries for the chosen GSTIN, location or cost centre; not comparable with the trial balance',
      });
    return this.result(ctx, 'profit_and_loss', {
      subtitle: compared
        ? `${periods[0].label} compared with ${periods[1].label}`
        : rangeLabel(range),
      periods,
      compared,
      rows: built.rows,
      checks,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to, format },
      total: periods.length > 1 && !compared ? range : undefined,
      basis: cash ? 'cash' : 'accrual',
      notes: cash
        ? [
            'Cash basis: an invoice’s income counts when the customer pays it, in proportion to the amount paid (a bill’s cost when you pay it). Entries not from invoices, bills or credit notes count on their date. Orders collected by a gateway, COD courier or marketplace count on the invoice date.',
          ]
        : undefined,
    });
  }

  // ------------------------------------------------------------ balance sheet

  private async balanceSheet(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'today');
    const split: ColumnSplit = ctx.query.columns ?? 'total';
    const compare = ctx.query.compare ?? 'none';
    if (split !== 'total' && compare !== 'none')
      throw new BusinessRuleException(
        'report.columns',
        'Compare with another date, or split into months or quarters, not both',
      );
    let dates: string[];
    try {
      dates = asOfDates(range, split, ctx.entity.fyStartMonth);
    } catch (error) {
      throw new BusinessRuleException('report.columns', (error as Error).message);
    }
    // As of a date: "previous period" is the end of the month before; "previous year" the same date a year earlier.
    const other =
      compare === 'previous_period'
        ? { from: range.to, to: dayBefore(`${range.to.slice(0, 8)}01`) }
        : comparisonPeriod({ from: range.to, to: range.to }, compare);
    if (other) dates.push(other.to);
    const accounts = await this.accounts(ctx);
    const n = dates.length;
    const asOf = await this.sums(
      ctx,
      dates.map((to) => ({ from: null, to })),
    );
    // Earnings: P&L before each date's fiscal year (retained) and within it (current).
    const fyStarts = dates.map((d) => fiscalYearFor(d, ctx.entity.fyStartMonth).start);
    const prior = await this.sums(
      ctx,
      fyStarts.map((s) => ({ from: null, to: dayBefore(s) })),
    );
    const earnings = {
      prior: this.profitOf(accounts, prior, n),
      current: this.profitOf(accounts, asOf, n).map(
        (total, i) => total - this.profitOf(accounts, prior, n)[i],
      ),
    };
    const bsAccounts = accounts.filter((a) => !isPl(a));
    const format = ctx.query.format ?? 'standard';
    const built = balanceSheet(
      bsAccounts,
      asOf,
      earnings,
      n,
      format,
      ctx.query.showZero === 'true',
    );
    const periods: ReportColumnPeriod[] = dates.map((d, i) => ({
      key: `c${i}`,
      label: `As of ${shortDate(d)}`,
      from: fiscalYearFor(d, ctx.entity.fyStartMonth).start,
      to: d,
    }));
    const unbalanced = dates.filter(
      (_, i) => built.totalAssets[i] !== built.totalLiabilitiesAndEquity[i],
    );
    return this.result(ctx, 'balance_sheet', {
      subtitle: other
        ? `As of ${shortDate(dates[0])} compared with ${shortDate(other.to)}`
        : `As of ${shortDate(range.to)}`,
      periods,
      compared: !!other,
      rows: built.rows,
      checks: [
        {
          label: 'Assets equal liabilities and equity',
          ok: unbalanced.length === 0,
          detail: unbalanced.length
            ? `Different on ${unbalanced.map(shortDate).join(', ')}`
            : 'Including earlier years’ profit in retained earnings and this year’s as current year earnings',
        },
      ],
      params: { ...this.baseParams(ctx), from: range.from, to: range.to, format },
    });
  }

  // ------------------------------------------------------------ cash flow

  private async cashFlow(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_month');
    const { periods, compared } = this.periodColumns(ctx, range);
    const n = periods.length;
    const accounts = await this.accounts(ctx);
    // Opening-balance journals are where the books start, not cash that moved.
    const movements = await this.sums(ctx, periods, { excludeOpening: true });
    const before = await this.sums(
      ctx,
      periods.map((p) => ({ from: null, to: dayBefore(p.from) })),
    );
    const openingsInside = await this.sums(ctx, periods, { onlyOpening: true });
    const ending = await this.sums(
      ctx,
      periods.map((p) => ({ from: null, to: p.to })),
    );
    const cashTotal = (b: Balances) => {
      const out = Array.from({ length: n }, () => 0);
      for (const a of accounts.filter((x) => CASH_TYPES.has(x.type)))
        (b.get(a.id) ?? []).forEach((v, i) => (out[i] += v));
      return out;
    };
    const opening = cashTotal(before).map((v, i) => v + cashTotal(openingsInside)[i]);
    const closing = cashTotal(ending);
    const netProfit = this.profitOf(accounts, movements, n);
    const built = cashFlow(
      accounts.filter((a) => !isPl(a)),
      movements,
      netProfit,
      opening,
      closing,
      n,
      ctx.query.showZero === 'true',
    );
    const off = periods.filter((_, i) => opening[i] + built.netChange[i] !== closing[i]);
    return this.result(ctx, 'cash_flow', {
      subtitle: compared
        ? `${periods[0].label} compared with ${periods[1].label}`
        : rangeLabel(range),
      periods,
      compared,
      rows: built.rows,
      checks: [
        {
          label: 'Cash at the beginning plus the net change equals cash at the end',
          ok: off.length === 0,
          detail: off.length
            ? `Different for ${off.map((p) => p.label).join(', ')}`
            : 'Cash and bank accounts, all of them',
        },
      ],
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
    });
  }

  // ------------------------------------------------------------ ageing

  /** Open items on receivable (or payable) accounts as of a date, one per document. */
  private async openItems(
    ctx: Ctx,
    side: 'receivable' | 'payable',
    asOf: string,
  ): Promise<{ items: OpenItemInput[]; controlPaise: number }> {
    const type =
      side === 'receivable' ? AccountType.AccountsReceivable : AccountType.AccountsPayable;
    const sign = side === 'receivable' ? 1 : -1;
    const groups: Array<{
      k: string | null;
      r: string | null;
      party_id: string | null;
      net: string;
      first: string;
    }> = await ctx.manager.query(
      `SELECT l.sub_ledger_kind AS k, l.sub_ledger_id AS r, max(l.party_id::text) AS party_id,
                sum(l.debit_base_paise - l.credit_base_paise)::bigint AS net, min(l.journal_date)::text AS first
           FROM books.journal_lines l
           JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
           JOIN books.accounts a ON a.id = l.account_id
          WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date <= $3 AND a.account_type = $4
          GROUP BY l.sub_ledger_kind, l.sub_ledger_id, CASE WHEN l.sub_ledger_kind IS NULL THEN l.party_id END`,
      [ctx.org, ctx.entity.id, asOf, type],
    );
    const docs = await this.documents(ctx, groups);
    const control = groups.reduce((t, g) => t + Number(g.net), 0) * sign;
    const parties = new Set<string>();
    const items = groups
      .filter((g) => Number(g.net) !== 0)
      .map((g) => {
        const doc = g.k && g.r ? docs.get(`${g.k}:${g.r}`) : undefined;
        const partyId = g.party_id ?? doc?.partyId ?? null;
        if (partyId) parties.add(partyId);
        return {
          partyId,
          partyName: '',
          documentKind: g.k,
          documentId: doc ? g.r : null,
          documentNo: doc?.no ?? null,
          documentDate: doc?.date ?? String(g.first).slice(0, 10),
          dueDate: doc?.due ?? null,
          amountPaise: Number(g.net) * sign,
        };
      });
    const names = await this.partyNames(ctx, [...parties]);
    for (const item of items)
      item.partyName = item.partyId
        ? (names.get(item.partyId) ?? 'Unknown')
        : 'No customer or vendor';
    return { items, controlPaise: control };
  }

  private async documents(
    ctx: Ctx,
    groups: Array<{ k: string | null; r: string | null }>,
  ): Promise<
    Map<string, { no: string | null; date: string; due: string | null; partyId: string | null }>
  > {
    const map = new Map<
      string,
      { no: string | null; date: string; due: string | null; partyId: string | null }
    >();
    const sources: Array<[string, string, string, string, string | null, string]> = [
      ['invoice', 'invoices', 'invoice_no', 'invoice_date', 'due_date', 'customer_id'],
      ['bill', 'bills', 'bill_no', 'bill_date', 'due_date', 'vendor_id'],
      ['credit_note', 'credit_notes', 'credit_note_no', 'credit_note_date', null, 'customer_id'],
      ['vendor_credit', 'vendor_credits', 'credit_no', 'credit_date', null, 'vendor_id'],
      ['payment', 'payments_received', 'payment_no', 'payment_date', null, 'customer_id'],
      ['payment_made', 'payments_made', 'payment_no', 'payment_date', null, 'vendor_id'],
    ];
    for (const [kind, table, no, date, due, party] of sources) {
      const ids = [...new Set(groups.filter((g) => g.k === kind && g.r).map((g) => g.r!))].filter(
        (id) => /^[0-9a-f-]{36}$/i.test(id),
      );
      if (!ids.length) continue;
      const rows: Array<Record<string, string | null>> = await ctx.manager.query(
        `SELECT id, ${no} AS no, ${date}::text AS date, ${due ? `${due}::text` : 'NULL'} AS due, ${party}::text AS party
           FROM books.${table} WHERE organisation_id = $1 AND id = ANY($2::uuid[])`,
        [ctx.org, ids],
      );
      for (const r of rows)
        map.set(`${kind}:${r.id}`, {
          no: r.no,
          date: r.date as string,
          due: r.due,
          partyId: r.party,
        });
    }
    return map;
  }

  private async partyNames(ctx: Ctx, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; display_name: string }> = await ctx.manager.query(
      `SELECT id, display_name FROM books.contacts WHERE organisation_id = $1 AND id = ANY($2::uuid[])`,
      [ctx.org, ids],
    );
    return new Map(rows.map((r) => [r.id, r.display_name]));
  }

  private async ageing(
    ctx: Ctx,
    side: 'receivable' | 'payable',
    view: 'summary' | 'details',
  ): Promise<ReportResult> {
    const asOf = this.range(ctx, 'today').to;
    const basis: AgeingBasis = ctx.query.basis ?? 'due_date';
    const { items, controlPaise } = await this.openItems(ctx, side, asOf);
    const aged = ageItems(items, asOf, basis).filter(
      (i) => !ctx.query.partyId || i.partyId === ctx.query.partyId,
    );
    const buckets = bucketsFor(basis);
    const summary = summarise(aged, basis);
    const who = side === 'receivable' ? 'Customer' : 'Vendor';
    const code = `${side === 'receivable' ? 'ar' : 'ap'}_ageing_${view}`;
    const detailsCode = `${side === 'receivable' ? 'ar' : 'ap'}_ageing_details`;
    let columns: ReportColumn[];
    let rows: ReportRow[];
    if (view === 'summary') {
      columns = [
        { key: 'label', label: `${who} name`, kind: 'text' },
        ...buckets.map((b) => money(b.key, b.label)),
        money('total', 'Total'),
      ];
      rows = summary.parties.map((p) => ({
        key: `party:${p.partyId ?? 'none'}`,
        label: p.partyName,
        level: 0,
        style: 'account',
        cells: { ...p.buckets, total: p.totalPaise },
        drill: p.partyId
          ? { kind: 'report', code: detailsCode, params: { partyId: p.partyId } }
          : undefined,
      }));
      rows.push({
        key: 'total',
        label: 'Total',
        level: 0,
        style: 'grand_total',
        cells: { ...summary.totals, total: summary.totalPaise },
      });
    } else {
      columns = [
        { key: 'label', label: side === 'receivable' ? 'Invoice' : 'Bill', kind: 'text' },
        { key: 'party', label: who, kind: 'text' },
        { key: 'date', label: 'Date', kind: 'date' },
        { key: 'due', label: 'Due date', kind: 'date' },
        {
          key: 'days',
          label: basis === 'due_date' ? 'Days overdue' : 'Age (days)',
          kind: 'number',
        },
        { key: 'bucket', label: 'Bucket', kind: 'text' },
        money('amount', 'Balance due'),
      ];
      const label = (i: (typeof aged)[number]) =>
        i.documentNo
          ? `${DOCUMENT_LABELS[i.documentKind ?? ''] ?? 'Document'} ${i.documentNo}`
          : i.documentKind
            ? `${DOCUMENT_LABELS[i.documentKind] ?? i.documentKind}`
            : 'On account (no document)';
      rows = [...aged]
        .sort(
          (a, b) =>
            a.partyName.localeCompare(b.partyName) || a.documentDate.localeCompare(b.documentDate),
        )
        .map((i, n) => ({
          key: `item:${n}`,
          label: label(i),
          level: 0,
          style: 'detail',
          cells: {
            party: i.partyName,
            date: i.documentDate,
            due: i.dueDate,
            days: basis === 'due_date' && i.days <= 0 ? null : i.days,
            bucket: buckets.find((b) => b.key === i.bucket)?.label ?? '',
            amount: i.amountPaise,
          },
          drill:
            i.documentId && i.documentKind
              ? { kind: 'document', documentKind: i.documentKind, id: i.documentId }
              : undefined,
        }));
      rows.push({
        key: 'total',
        label: 'Total',
        level: 0,
        style: 'grand_total',
        cells: { amount: aged.reduce((t, i) => t + i.amountPaise, 0) },
      });
    }
    const checks: ReportCheck[] = ctx.query.partyId
      ? []
      : [
          {
            label: `Equals the ${side === 'receivable' ? 'accounts receivable' : 'accounts payable'} balance`,
            ok: summary.totalPaise === controlPaise,
            detail: `${side === 'receivable' ? 'Accounts receivable' : 'Accounts payable'} accounts on ${shortDate(asOf)}: ${rupeesText(controlPaise)}`,
          },
        ];
    const partyName = ctx.query.partyId ? aged[0]?.partyName : null;
    return {
      code,
      title: reportDefinition(code)!.name,
      entityName: ctx.entity.legalName,
      subtitle: `As of ${shortDate(asOf)} · by ${basis === 'due_date' ? 'due date' : 'invoice date'}${partyName ? ` · ${partyName}` : ''}`,
      basis: 'accrual',
      columns,
      rows,
      checks,
      explain: reportDefinition(code)!.explain,
      params: { ...this.baseParams(ctx), to: asOf, basis },
      generatedAt: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------ trial balance (for export)

  private async trialBalance(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_month');
    const tb = await this.reports.trialBalance(ctx.org, {
      entityId: ctx.entity.id,
      from: range.from,
      to: range.to,
      includeZero: ctx.query.showZero ?? 'false',
    });
    const cols: ReportColumn[] = [
      { key: 'label', label: 'Account', kind: 'text' },
      { key: 'code', label: 'Code', kind: 'text' },
      money('od', 'Opening debit'),
      money('oc', 'Opening credit'),
      money('d', 'Debit', range),
      money('c', 'Credit', range),
      money('cd', 'Closing debit'),
      money('cc', 'Closing credit'),
    ];
    const rows: ReportRow[] = tb.rows.map((r) => ({
      key: `acct:${r.accountId}`,
      label: r.name,
      level: 0,
      style: 'account',
      accountCode: r.code,
      cells: {
        code: r.code,
        od: r.openingDebitPaise || null,
        oc: r.openingCreditPaise || null,
        d: r.debitPaise || null,
        c: r.creditPaise || null,
        cd: r.closingDebitPaise || null,
        cc: r.closingCreditPaise || null,
      },
      drill: { kind: 'ledger', accountId: r.accountId },
    }));
    rows.push({
      key: 'total',
      label: 'Total',
      level: 0,
      style: 'grand_total',
      cells: {
        od: tb.totals.openingDebitPaise,
        oc: tb.totals.openingCreditPaise,
        d: tb.totals.debitPaise,
        c: tb.totals.creditPaise,
        cd: tb.totals.closingDebitPaise,
        cc: tb.totals.closingCreditPaise,
      },
    });
    return {
      code: 'trial_balance',
      title: 'Trial Balance',
      entityName: ctx.entity.legalName,
      subtitle: rangeLabel(range),
      basis: 'accrual',
      columns: cols,
      rows,
      checks: [
        { label: 'Debits equal credits', ok: tb.balanced, detail: 'Opening, movement and closing' },
      ],
      explain: reportDefinition('trial_balance')!.explain,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------ B8b: registers

  private async register(ctx: Ctx, def: RegisterDef): Promise<ReportResult> {
    let range: DateRange;
    if (def.dates === 'period') range = this.range(ctx, 'this_month');
    else if (def.dates === 'as_of') {
      const to = this.range(ctx, 'today').to;
      range = { from: to, to };
    } else range = { from: ctx.today, to: ctx.today };
    // Every parameter typed once, so queries may leave some unused.
    const typed =
      'WITH _params AS (SELECT $1::uuid, $2::uuid, $3::date, $4::date, $5::uuid, $6::uuid, $7::int)';
    const body = def.sql.trim();
    const sql = /^WITH\s/i.test(body) ? `${typed}, ${body.slice(5)}` : `${typed} ${body}`;
    const raw: Array<Record<string, unknown>> = await ctx.manager.query(sql, [
      ctx.org,
      ctx.entity.id,
      range.from,
      range.to,
      ctx.query.accountId ?? null,
      ctx.query.partyId ?? null,
      ctx.limit,
    ]);
    const columns = def.columns.map((c) =>
      c.kind === 'money' ? { ...c, from: range.from, to: range.to } : c,
    );
    const stateText = (code: unknown) =>
      typeof code === 'string' && GST_STATES[code]
        ? `${code} · ${GST_STATES[code]}`
        : (code as string | null);
    const rows: ReportRow[] = raw.map((r, n) => {
      const cells: Record<string, Cell> = {};
      for (const c of columns.slice(1)) {
        const v = r[c.key];
        cells[c.key] =
          v === null || v === undefined
            ? null
            : c.kind === 'money' || c.kind === 'number'
              ? Number(v)
              : def.stateKeys?.includes(c.key)
                ? stateText(v)
                : String(v);
      }
      const kind = r._kind as string | null;
      const id = r._id as string | null;
      const account = r._account as string | null;
      const party = r._party as string | null;
      return {
        key: `r${n}`,
        label: String((def.stateKeys?.includes('label') ? stateText(r.label) : r.label) ?? '—'),
        level: Number(r._level ?? 0),
        style: ((r._style as string) ??
          (party || account ? 'account' : 'detail')) as ReportRow['style'],
        cells,
        drill:
          kind && id
            ? { kind: 'document', documentKind: kind, id }
            : account
              ? { kind: 'ledger', accountId: account }
              : party && def.partyReport
                ? { kind: 'report', code: def.partyReport, params: { partyId: party } }
                : undefined,
      };
    });
    const checks: ReportCheck[] = [];
    if (!def.noTotal && rows.length) {
      const total: Record<string, Cell> = {};
      for (const c of columns.slice(1))
        if (c.kind === 'money' && !def.noSum?.includes(c.key))
          total[c.key] = rows.reduce((t, row) => t + (Number(row.cells[c.key]) || 0), 0);
      rows.push({ key: 'total', label: 'Total', level: 0, style: 'grand_total', cells: total });
      if (def.control && !ctx.query.partyId) {
        const [row] = await ctx.manager.query(
          `SELECT COALESCE(sum(l.debit_base_paise - l.credit_base_paise), 0)::bigint AS net
             FROM books.journal_lines l
             JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
             JOIN books.accounts a ON a.id = l.account_id AND a.account_type = $3
            WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date <= $4`,
          [ctx.org, ctx.entity.id, def.control, range.to],
        );
        const balance = Number(row.net) * (def.control === 'accounts_payable' ? -1 : 1);
        const closing = Number(total.closing ?? 0);
        checks.push({
          label: `Equals the ${def.control === 'accounts_payable' ? 'accounts payable' : 'accounts receivable'} balance`,
          ok: closing === balance,
          detail: `On ${shortDate(range.to)}: ${rupeesText(balance)}`,
        });
      }
    }
    // Cess is rare: its column is left out when nothing has any.
    const shown = columns.filter(
      (c) => c.key !== 'cess' || rows.some((r) => Number(r.cells.cess ?? 0) !== 0),
    );
    const definition = reportDefinition(def.code)!;
    return {
      code: def.code,
      title: definition.name,
      entityName: ctx.entity.legalName,
      subtitle:
        def.dates === 'period'
          ? rangeLabel(range)
          : def.dates === 'as_of'
            ? `As of ${shortDate(range.to)}`
            : `Today, ${shortDate(range.to)}`,
      basis: 'accrual',
      columns: shown,
      rows,
      checks,
      explain: definition.explain,
      notes: def.note ? [def.note] : undefined,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------ B8b: cash basis

  /**
   * P&L account sums on cash basis, one range per column: an invoice's (bill's) income
   * (cost) counts in proportion to what was paid on it in the range; a credit note's
   * (vendor credit's) as it is refunded; everything else on its own date. Voided documents
   * and their reversals count nothing.
   */
  private async cashSums(ctx: Ctx, ranges: DateRange[]): Promise<Balances> {
    const out: Balances = new Map();
    for (const [i, r] of ranges.entries()) {
      const rows: Array<{ account_id: string; net: string }> = await ctx.manager.query(
        `WITH docs AS (
           SELECT j.id, j.status, j.journal_date, j.source_kind, j.source_id, j.reversal_of_id,
                  o.source_kind AS orig_kind
             FROM books.journals j LEFT JOIN books.journals o ON o.id = j.reversal_of_id
            WHERE j.organisation_id = $1 AND j.entity_id = $2 AND j.status <> 'draft'),
         f AS (
           SELECT d.id, CASE
             WHEN d.orig_kind IN ('invoice', 'bill', 'credit_note', 'vendor_credit') THEN 0
             WHEN d.source_kind IN ('invoice', 'bill', 'credit_note', 'vendor_credit') AND d.status = 'reversed' THEN 0
             WHEN d.source_kind = 'invoice' THEN (
               SELECT CASE WHEN i.collected_via IS NOT NULL THEN (CASE WHEN d.journal_date BETWEEN $3 AND $4 THEN 1 ELSE 0 END)
                           ELSE COALESCE((SELECT sum(a.amount_paise) FROM books.receivable_applications a
                                           WHERE a.invoice_id = i.id AND a.status = 'active' AND a.source_kind = 'payment'
                                             AND a.applied_date BETWEEN $3 AND $4), 0)::numeric / NULLIF(i.total_paise, 0) END
                 FROM books.invoices i WHERE i.id::text = d.source_id)
             WHEN d.source_kind = 'credit_note' THEN (
               SELECT COALESCE((SELECT sum(a.amount_paise) FROM books.receivable_applications a
                                 WHERE a.credit_note_id = n.id AND a.status = 'active' AND a.target_kind = 'refund'
                                   AND a.applied_date BETWEEN $3 AND $4), 0)::numeric / NULLIF(n.total_paise, 0)
                 FROM books.credit_notes n WHERE n.id::text = d.source_id)
             WHEN d.source_kind = 'bill' THEN (
               SELECT COALESCE((SELECT sum(a.amount_paise) FROM books.payable_applications a
                                 WHERE a.bill_id = b.id AND a.status = 'active' AND a.source_kind = 'payment'
                                   AND a.applied_date BETWEEN $3 AND $4), 0)::numeric / NULLIF(b.payable_paise, 0)
                 FROM books.bills b WHERE b.id::text = d.source_id)
             WHEN d.source_kind = 'vendor_credit' THEN (
               SELECT COALESCE((SELECT sum(a.amount_paise) FROM books.payable_applications a
                                 WHERE a.vendor_credit_id = v.id AND a.status = 'active' AND a.target_kind = 'refund'
                                   AND a.applied_date BETWEEN $3 AND $4), 0)::numeric / NULLIF(v.total_paise, 0)
                 FROM books.vendor_credits v WHERE v.id::text = d.source_id)
             WHEN d.journal_date BETWEEN $3 AND $4 THEN 1 ELSE 0 END AS factor
           FROM docs d)
         SELECT l.account_id, round(sum((l.debit_base_paise - l.credit_base_paise) * f.factor))::bigint AS net
           FROM books.journal_lines l
           JOIN f ON f.id = l.journal_id AND COALESCE(f.factor, 0) <> 0
           JOIN books.accounts a ON a.id = l.account_id
              AND a.account_type IN ('income', 'other_income', 'cost_of_goods_sold', 'expense', 'other_expense')
          WHERE l.organisation_id = $1
          GROUP BY l.account_id`,
        [ctx.org, ctx.entity.id, r.from, r.to],
      );
      for (const row of rows) {
        const values = out.get(row.account_id) ?? ranges.map(() => 0);
        values[i] = Number(row.net);
        out.set(row.account_id, values);
      }
    }
    return out;
  }

  // ------------------------------------------------------------ B8b: equity, ratios, channels

  private async movementOfEquity(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_fy');
    const accounts = await this.accounts(ctx);
    const sums = await this.sums(ctx, [
      { from: null, to: dayBefore(range.from) },
      { from: range.from, to: range.to },
    ]);
    const credits = await this.sideSums(ctx, range);
    const retained = retainedEarningsAccount(accounts.filter((a) => !isPl(a)));
    const profitBefore = this.profitOf(accounts, sums, 2)[0];
    const profit = this.profitOf(accounts, sums, 2)[1];
    const columns: ReportColumn[] = [
      { key: 'label', label: 'Equity', kind: 'text' },
      money('opening', `On ${shortDate(dayBefore(range.from))}`),
      money('profit', 'Profit for the period', range),
      money('added', 'Added', range),
      money('reduced', 'Taken out', range),
      money('closing', `On ${shortDate(range.to)}`),
    ];
    const rows: ReportRow[] = [];
    const total = { opening: 0, profit: 0, added: 0, reduced: 0, closing: 0 };
    const equity = accounts.filter((a) => a.type === AccountType.Equity);
    const list = retained ? equity : [...equity, null];
    for (const a of list) {
      const isRetained = a === null || a.id === retained?.id;
      const before = a ? -(sums.get(a.id)?.[0] ?? 0) : 0;
      const side = a ? (credits.get(a.id) ?? { debit: 0, credit: 0 }) : { debit: 0, credit: 0 };
      const opening = before + (isRetained ? profitBefore : 0);
      const p = isRetained ? profit : 0;
      const closing = opening + p + side.credit - side.debit;
      if (!opening && !p && !side.credit && !side.debit && ctx.query.showZero !== 'true') continue;
      rows.push({
        key: a ? `acct:${a.id}` : 'retained_earnings',
        label: a
          ? isRetained
            ? `${a.name} and surplus`
            : a.name
          : 'Retained earnings and surplus',
        accountCode: a?.code,
        level: 0,
        style: 'account',
        cells: { opening, profit: p, added: side.credit, reduced: side.debit, closing },
        drill: a ? { kind: 'ledger', accountId: a.id } : undefined,
        formula: isRetained
          ? 'Earlier profit kept in the business, plus this period’s profit'
          : undefined,
      });
      total.opening += opening;
      total.profit += p;
      total.added += side.credit;
      total.reduced += side.debit;
      total.closing += closing;
    }
    rows.push({
      key: 'total',
      label: 'Total equity',
      level: 0,
      style: 'grand_total',
      cells: { ...total },
    });
    return {
      code: 'movement_of_equity',
      title: reportDefinition('movement_of_equity')!.name,
      entityName: ctx.entity.legalName,
      subtitle: rangeLabel(range),
      basis: 'accrual',
      columns,
      rows,
      checks: [],
      explain: reportDefinition('movement_of_equity')!.explain,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  /** Debits and credits per account in a range (both sides, not netted). */
  private async sideSums(
    ctx: Ctx,
    range: DateRange,
  ): Promise<Map<string, { debit: number; credit: number }>> {
    const rows: Array<{ account_id: string; d: string; c: string }> = await ctx.manager.query(
      `SELECT l.account_id, sum(l.debit_base_paise)::bigint AS d, sum(l.credit_base_paise)::bigint AS c
         FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
        WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date BETWEEN $3 AND $4
        GROUP BY l.account_id`,
      [ctx.org, ctx.entity.id, range.from, range.to],
    );
    return new Map(rows.map((r) => [r.account_id, { debit: Number(r.d), credit: Number(r.c) }]));
  }

  private async ratios(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_fy');
    const end = range.to < ctx.today ? range.to : ctx.today;
    const accounts = await this.accounts(ctx);
    const pl = await this.sums(ctx, [{ from: range.from, to: end }]);
    const bs = await this.sums(ctx, [{ from: null, to: end }]);
    const sumTypes = (b: Balances, types: AccountType[], sign = 1) =>
      accounts
        .filter((a) => types.includes(a.type))
        .reduce((t, a) => t + sign * (b.get(a.id)?.[0] ?? 0), 0);
    const T = AccountType;
    const revenue = sumTypes(pl, [T.Income], -1);
    const cogs = sumTypes(pl, [T.CostOfGoodsSold]);
    const opex = sumTypes(pl, [T.Expense]);
    const other = sumTypes(pl, [T.OtherIncome], -1) - sumTypes(pl, [T.OtherExpense]);
    const gross = revenue - cogs;
    const operating = gross - opex;
    const net = operating + other;
    const stock = sumTypes(bs, [T.Stock]);
    const receivables = sumTypes(bs, [T.AccountsReceivable]);
    const currentAssets = sumTypes(bs, [
      T.Cash,
      T.Bank,
      T.AccountsReceivable,
      T.OtherCurrentAsset,
      T.InputTax,
      T.PaymentClearing,
      T.Stock,
    ]);
    const currentLiabilities = sumTypes(
      bs,
      [T.AccountsPayable, T.CreditCard, T.OtherCurrentLiability, T.OutputTax, T.TdsPayable],
      -1,
    );
    const payables = sumTypes(bs, [T.AccountsPayable], -1);
    const debt = sumTypes(bs, [T.LongTermLiability, T.NonCurrentLiability, T.OtherLiability], -1);
    const equity = sumTypes(bs, [T.Equity], -1) + this.profitOf(accounts, bs, 1)[0];
    const days = daysBetween(range.from, end) + 1;
    const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
    const times = (a: number, b: number) => (b ? `${(a / b).toFixed(2)} : 1` : '—');
    const inDays = (a: number, b: number) => (b ? `${Math.round((a / b) * days)} days` : '—');
    const line = (
      key: string,
      label: string,
      value: string,
      formula: string,
      level = 1,
    ): ReportRow => ({
      key,
      label,
      level,
      style: 'account',
      cells: { value, formula },
    });
    const head = (key: string, label: string): ReportRow => ({
      key,
      label,
      level: 0,
      style: 'section',
      cells: {},
    });
    const rows: ReportRow[] = [
      head('sec:profit', 'Profitability'),
      line(
        'gross_margin',
        'Gross profit margin',
        pct(gross, revenue),
        'Gross profit ÷ operating income',
      ),
      line(
        'operating_margin',
        'Operating profit margin',
        pct(operating, revenue),
        'Operating profit ÷ operating income',
      ),
      line('net_margin', 'Net profit margin', pct(net, revenue), 'Net profit ÷ operating income'),
      line(
        'roe',
        'Return on equity',
        pct(net, equity),
        'Net profit ÷ equity at the end (not annualised)',
      ),
      head('sec:liquidity', 'Paying the bills'),
      line(
        'current',
        'Current ratio',
        times(currentAssets, currentLiabilities),
        'Current assets ÷ current liabilities (above 1 is comfortable)',
      ),
      line(
        'quick',
        'Quick ratio',
        times(currentAssets - stock, currentLiabilities),
        '(Current assets − stock) ÷ current liabilities',
      ),
      line('debt_equity', 'Debt to equity', times(debt, equity), 'Long-term borrowings ÷ equity'),
      head('sec:working', 'Working capital'),
      line(
        'dso',
        'Days to collect from customers',
        inDays(receivables, revenue),
        `Accounts receivable ÷ income × ${days} days`,
      ),
      line(
        'dpo',
        'Days to pay vendors',
        inDays(payables, cogs + opex),
        `Accounts payable ÷ (cost of goods sold + expenses) × ${days} days`,
      ),
      line(
        'dio',
        'Days of stock',
        inDays(stock, cogs),
        `Stock ÷ cost of goods sold × ${days} days`,
      ),
    ];
    return {
      code: 'business_ratios',
      title: reportDefinition('business_ratios')!.name,
      entityName: ctx.entity.legalName,
      subtitle: `${rangeLabel({ from: range.from, to: end })} · balances on ${shortDate(end)}`,
      basis: 'accrual',
      columns: [
        { key: 'label', label: 'Ratio', kind: 'text' },
        { key: 'value', label: 'Value', kind: 'text' },
        { key: 'formula', label: 'How it is worked out', kind: 'text' },
      ],
      rows,
      checks: [],
      explain: reportDefinition('business_ratios')!.explain,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  private async profitByChannel(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_month');
    const accounts = await this.accounts(ctx);
    const raw: Array<{ account_id: string; channel: string; net: string }> =
      await ctx.manager.query(
        `SELECT l.account_id,
              COALESCE(NULLIF(l.dimensions->>'channel', ''),
                       CASE WHEN a.system_key LIKE 'sales_revenue.%' THEN substr(a.system_key, 15) END,
                       CASE WHEN p.system_key LIKE 'sales_revenue.%' THEN substr(p.system_key, 15) END,
                       'none') AS channel,
              sum(l.debit_base_paise - l.credit_base_paise)::bigint AS net
         FROM books.journal_lines l
         JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
         JOIN books.accounts a ON a.id = l.account_id
              AND a.account_type IN ('income', 'other_income', 'cost_of_goods_sold', 'expense', 'other_expense')
         LEFT JOIN books.accounts p ON p.id = a.parent_id
        WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date BETWEEN $3 AND $4
        GROUP BY 1, 2`,
        [ctx.org, ctx.entity.id, range.from, range.to],
      );
    const known = ['website', 'marketplace', 'b2b', 'quick_commerce'];
    const found = [...new Set(raw.map((r) => r.channel))].sort(
      (a, b) => (known.indexOf(a) + 1 || 99) - (known.indexOf(b) + 1 || 99) || a.localeCompare(b),
    );
    if (!found.length) found.push('none');
    const balances: Balances = new Map();
    for (const r of raw) {
      const values = balances.get(r.account_id) ?? found.map(() => 0);
      values[found.indexOf(r.channel)] += Number(r.net);
      balances.set(r.account_id, values);
    }
    const built = profitAndLoss(
      accounts.filter(isPl),
      balances,
      found.length,
      'standard',
      ctx.query.showZero === 'true',
    );
    const LABELS: Record<string, string> = {
      website: 'Website',
      marketplace: 'Marketplaces',
      b2b: 'B2B',
      quick_commerce: 'Quick commerce',
      none: 'Not by channel',
    };
    const periods = found.map((c, i) => ({
      key: `c${i}`,
      label: LABELS[c] ?? c.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()),
      ...range,
    }));
    return this.result(ctx, 'pl_by_channel', {
      subtitle: rangeLabel(range),
      periods,
      compared: false,
      rows: built.rows,
      checks: [],
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      total: found.length > 1 ? range : undefined,
      notes: [
        'Sales go to a channel by their sales account (Sales - Website, Sales - Marketplaces…). Costs and fees appear under a channel only when the event that posted them names it; the rest are under “Not by channel”.',
      ],
    });
  }

  // ------------------------------------------------------------ B8b: bank and cash book, BRS

  private async book(ctx: Ctx, kind: 'bank' | 'cash'): Promise<ReportResult> {
    const range = this.range(ctx, 'this_month');
    const accounts = (await this.accounts(ctx)).filter(
      (a) =>
        a.type === (kind === 'bank' ? AccountType.Bank : AccountType.Cash) &&
        (!ctx.query.accountId || a.id === ctx.query.accountId),
    );
    const ids = accounts.map((a) => a.id);
    const opening = await this.sums(ctx, [{ from: null, to: dayBefore(range.from) }]);
    const lines: Array<Record<string, string | null>> = ids.length
      ? await ctx.manager.query(
          `SELECT l.account_id, j.id AS journal_id, j.journal_no, l.journal_date::text AS date,
                  COALESCE(l.description, j.narration, initcap(replace(j.source_kind::text, '_', ' '))) AS description,
                  (SELECT c.display_name FROM books.contacts c WHERE c.id = l.party_id) AS party,
                  l.debit_base_paise::bigint AS receipt, l.credit_base_paise::bigint AS payment
             FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
            WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.account_id = ANY($3::uuid[])
              AND l.journal_date BETWEEN $4 AND $5
            ORDER BY l.journal_date, j.posted_at, j.journal_no, l.line_no
            LIMIT $6`,
          [ctx.org, ctx.entity.id, ids, range.from, range.to, ctx.limit],
        )
      : [];
    const rows: ReportRow[] = [];
    let totalIn = 0;
    let totalOut = 0;
    for (const a of accounts) {
      const mine = lines.filter((l) => l.account_id === a.id);
      let balance = opening.get(a.id)?.[0] ?? 0;
      if (!mine.length && !balance && ctx.query.showZero !== 'true') continue;
      rows.push({
        key: `sec:${a.id}`,
        label: `${a.code} ${a.name}`,
        level: 0,
        style: 'section',
        cells: {},
      });
      rows.push({
        key: `open:${a.id}`,
        label: 'Opening balance',
        level: 1,
        style: 'account',
        cells: { balance },
      });
      let inflow = 0;
      let outflow = 0;
      for (const l of mine) {
        const receipt = Number(l.receipt);
        const payment = Number(l.payment);
        balance += receipt - payment;
        inflow += receipt;
        outflow += payment;
        rows.push({
          key: `line:${rows.length}`,
          label: [l.description, l.party].filter(Boolean).join(' · '),
          level: 1,
          style: 'detail',
          cells: {
            date: l.date,
            entry: l.journal_no,
            receipt: receipt || null,
            payment: payment || null,
            balance,
          },
          drill: { kind: 'document', documentKind: 'journal', id: l.journal_id as string },
        });
      }
      rows.push({
        key: `close:${a.id}`,
        label: 'Closing balance',
        level: 1,
        style: 'total',
        cells: { receipt: inflow, payment: outflow, balance },
        drill: { kind: 'ledger', accountId: a.id },
      });
      totalIn += inflow;
      totalOut += outflow;
    }
    const code = kind === 'bank' ? 'bank_book' : 'cash_book';
    return {
      code,
      title: reportDefinition(code)!.name,
      entityName: ctx.entity.legalName,
      subtitle: rangeLabel(range),
      basis: 'accrual',
      columns: [
        { key: 'label', label: 'Description', kind: 'text' },
        { key: 'date', label: 'Date', kind: 'date' },
        { key: 'entry', label: 'Entry', kind: 'text' },
        money('receipt', 'Receipts', range),
        money('payment', 'Payments', range),
        money('balance', 'Balance', range),
      ],
      rows:
        rows.filter((r) => r.style === 'section').length > 1
          ? [
              ...rows,
              {
                key: 'total',
                label: 'All accounts',
                level: 0,
                style: 'grand_total',
                cells: { receipt: totalIn, payment: totalOut },
              },
            ]
          : rows,
      checks: [],
      explain: reportDefinition(code)!.explain,
      notes:
        lines.length >= ctx.limit
          ? [
              `Only the first ${ctx.limit.toLocaleString('en-IN')} lines: choose one account or shorter dates.`,
            ]
          : undefined,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  private async bankReconciliation(ctx: Ctx): Promise<ReportResult> {
    const asOf = this.range(ctx, 'today').to;
    const banks: Array<{
      id: string;
      account_id: string;
      name: string;
      opening_journal_id: string | null;
    }> = await ctx.manager.query(
      `SELECT id, account_id, name, opening_journal_id FROM books.bank_accounts
          WHERE organisation_id = $1 AND entity_id = $2 AND ($3::uuid IS NULL OR account_id = $3::uuid) ORDER BY name`,
      [ctx.org, ctx.entity.id, ctx.query.accountId ?? null],
    );
    const rows: ReportRow[] = [];
    const checks: ReportCheck[] = [];
    for (const b of banks) {
      const [book] = await ctx.manager.query(
        `SELECT COALESCE(sum(l.debit_base_paise - l.credit_base_paise), 0)::bigint AS net
           FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
          WHERE l.organisation_id = $1 AND l.account_id = $2 AND l.journal_date <= $3`,
        [ctx.org, b.account_id, asOf],
      );
      // Entries not yet in the bank on the date: not cleared against a statement line by then
      // (opening balances count as cleared).
      const open: Array<Record<string, string | null>> = await ctx.manager.query(
        `SELECT j.id AS journal_id, j.journal_no, l.journal_date::text AS date,
                COALESCE(l.description, j.narration) AS description,
                l.debit_base_paise::bigint AS receipt, l.credit_base_paise::bigint AS payment
           FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
          WHERE l.organisation_id = $1 AND l.account_id = $2 AND l.journal_date <= $3
            AND j.type <> 'opening' AND j.id IS DISTINCT FROM $4::uuid
            AND NOT EXISTS (
              SELECT 1 FROM books.bank_clearings c JOIN books.bank_transactions t ON t.id = c.bank_transaction_id
               WHERE c.journal_line_id = l.id AND t.txn_date <= $3)
          ORDER BY l.journal_date`,
        [ctx.org, b.account_id, asOf, b.opening_journal_id],
      );
      const [statement] = await ctx.manager.query(
        `SELECT balance_paise::bigint AS balance, txn_date::text AS date FROM books.bank_transactions
          WHERE organisation_id = $1 AND bank_account_id = $2 AND txn_date <= $3 AND balance_paise IS NOT NULL
          ORDER BY txn_date DESC, created_at DESC LIMIT 1`,
        [ctx.org, b.id, asOf],
      );
      const books = Number(book.net);
      const notPaid = open.filter((o) => Number(o.payment) > 0);
      const notCredited = open.filter((o) => Number(o.receipt) > 0);
      const add = notPaid.reduce((t, o) => t + Number(o.payment), 0);
      const less = notCredited.reduce((t, o) => t + Number(o.receipt), 0);
      const bank = books + add - less;
      const item = (o: Record<string, string | null>, amount: number): ReportRow => ({
        key: `item:${rows.length}`,
        label: `${o.journal_no} · ${o.description ?? ''}`,
        level: 2,
        style: 'detail',
        cells: { date: o.date, amount },
        drill: { kind: 'document', documentKind: 'journal', id: o.journal_id as string },
      });
      rows.push(
        { key: `sec:${b.id}`, label: b.name, level: 0, style: 'section', cells: {} },
        {
          key: `books:${b.id}`,
          label: 'Balance as per Books',
          level: 1,
          style: 'account',
          cells: { amount: books },
          drill: { kind: 'ledger', accountId: b.account_id },
        },
        {
          key: `add:${b.id}`,
          label: 'Add: payments made but not yet out of the bank',
          level: 1,
          style: 'subtotal',
          cells: { amount: add },
        },
        ...notPaid.map((o) => item(o, Number(o.payment))),
        {
          key: `less:${b.id}`,
          label: 'Less: deposits not yet credited by the bank',
          level: 1,
          style: 'subtotal',
          cells: { amount: -less },
        },
        ...notCredited.map((o) => item(o, -Number(o.receipt))),
        {
          key: `bank:${b.id}`,
          label: 'Balance as per bank (worked out)',
          level: 1,
          style: 'total',
          cells: { amount: bank },
        },
      );
      if (statement) {
        const actual = Number(statement.balance);
        rows.push({
          key: `stmt:${b.id}`,
          label: `Balance on the bank statement (${shortDate(statement.date)})`,
          level: 1,
          style: 'account',
          cells: { amount: actual },
        });
        checks.push({
          label: `${b.name}: worked-out balance equals the statement`,
          ok: actual === bank,
          detail:
            actual === bank
              ? 'Reconciled'
              : `Difference ${rupeesText(bank - actual)}: import the latest statement and match its lines`,
        });
      }
    }
    return {
      code: 'bank_reconciliation_statement',
      title: reportDefinition('bank_reconciliation_statement')!.name,
      entityName: ctx.entity.legalName,
      subtitle: `As of ${shortDate(asOf)}`,
      basis: 'accrual',
      columns: [
        { key: 'label', label: 'Bank account', kind: 'text' },
        { key: 'date', label: 'Date', kind: 'date' },
        money('amount', 'Amount', {
          from: fiscalYearFor(asOf, ctx.entity.fyStartMonth).start,
          to: asOf,
        }),
      ],
      rows,
      checks,
      explain: reportDefinition('bank_reconciliation_statement')!.explain,
      params: { ...this.baseParams(ctx), from: asOf, to: asOf },
      generatedAt: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------ B8b: TB by period, GST

  private async trialBalanceByPeriod(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_fy');
    let periods: ReportColumnPeriod[];
    try {
      periods = splitRange(
        range,
        ctx.query.columns === 'quarter' ? 'quarter' : 'month',
        ctx.entity.fyStartMonth,
      );
    } catch (error) {
      throw new BusinessRuleException('report.columns', (error as Error).message);
    }
    const accounts = await this.accounts(ctx);
    const sums = await this.sums(ctx, periods);
    const rows: ReportRow[] = [];
    const totals = periods.map(() => 0);
    for (const a of accounts) {
      const values = sums.get(a.id);
      if (!values || values.every((v) => v === 0)) continue;
      const cells: Record<string, Cell> = {};
      periods.forEach((p, i) => (cells[p.key] = values[i]));
      cells.total = values.reduce((t, v) => t + v, 0);
      values.forEach((v, i) => (totals[i] += v));
      rows.push({
        key: `acct:${a.id}`,
        label: a.name,
        accountCode: a.code,
        level: 0,
        style: 'account',
        cells,
        drill: { kind: 'ledger', accountId: a.id },
      });
    }
    const totalCells: Record<string, Cell> = { total: totals.reduce((t, v) => t + v, 0) };
    periods.forEach((p, i) => (totalCells[p.key] = totals[i]));
    rows.push({
      key: 'total',
      label: 'Total (debits less credits)',
      level: 0,
      style: 'grand_total',
      cells: totalCells,
    });
    return {
      code: 'trial_balance_by_period',
      title: reportDefinition('trial_balance_by_period')!.name,
      entityName: ctx.entity.legalName,
      subtitle: rangeLabel(range),
      basis: 'accrual',
      columns: [
        { key: 'label', label: 'Account', kind: 'text' },
        ...periods.map((p) => money(p.key, p.label, p)),
        money('total', 'Total', range),
      ],
      rows,
      checks: [
        {
          label: 'Every month balances',
          ok: totals.every((t) => t === 0),
          detail: 'Debits less credits is zero in each column',
        },
      ],
      explain: reportDefinition('trial_balance_by_period')!.explain,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  private async gstLiability(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'this_fy');
    const months = splitRange(range, 'month', ctx.entity.fyStartMonth);
    const raw: Array<{ m: string; k: string; net: string }> = await ctx.manager.query(
      `SELECT to_char(l.journal_date, 'YYYY-MM') AS m,
              CASE WHEN a.system_key LIKE 'output_gst.rcm%' OR p.system_key = 'output_gst.rcm' THEN 'rcm'
                   WHEN a.system_key LIKE 'input_gst.rcm%' OR p.system_key = 'input_gst.rcm' THEN 'itc_rcm'
                   WHEN a.account_type = 'output_tax' THEN 'output' ELSE 'itc' END AS k,
              sum(l.credit_base_paise - l.debit_base_paise)::bigint AS net
         FROM books.journal_lines l
         JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft' AND j.source_kind <> 'gst'
         JOIN books.accounts a ON a.id = l.account_id
              AND (a.account_type = 'output_tax' OR a.system_key LIKE 'input_gst%')
         LEFT JOIN books.accounts p ON p.id = a.parent_id
        WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date BETWEEN $3 AND $4
        GROUP BY 1, 2`,
      [ctx.org, ctx.entity.id, range.from, range.to],
    );
    const filed: Array<{
      period: string;
      status: string;
      arn: string | null;
      filed_on: string | null;
    }> = await ctx.manager.query(
      `SELECT period, status, arn, filed_on::text FROM books.gst_returns
          WHERE organisation_id = $1 AND entity_id = $2 AND return_type = 'gstr3b' AND period_from BETWEEN $3 AND $4`,
      [ctx.org, ctx.entity.id, range.from, range.to],
    );
    const rows: ReportRow[] = [];
    const total = { output: 0, rcm: 0, itc: 0, net: 0 };
    for (const m of months) {
      const key = m.from.slice(0, 7);
      const of = (k: string) =>
        raw.filter((r) => r.m === key && r.k === k).reduce((t, r) => t + Number(r.net), 0);
      const output = of('output');
      const rcm = of('rcm');
      const itc = -(of('itc') + of('itc_rcm'));
      const net = output + rcm - itc;
      const period = `${key.slice(5, 7)}${key.slice(0, 4)}`;
      const returns = filed.filter((f) => f.period === period);
      const status = returns.length
        ? returns.every((f) => f.status === 'filed')
          ? `Filed ${returns
              .map((f) => f.arn ?? '')
              .filter(Boolean)
              .join(', ')}`.trim()
          : 'Prepared, not filed'
        : 'Not prepared';
      rows.push({
        key: `m:${key}`,
        label: m.label,
        level: 0,
        style: 'account',
        cells: { output, rcm, itc, net, status },
      });
      total.output += output;
      total.rcm += rcm;
      total.itc += itc;
      total.net += net;
    }
    rows.push({
      key: 'total',
      label: 'Total',
      level: 0,
      style: 'grand_total',
      cells: { ...total },
    });
    return {
      code: 'gst_liability',
      title: reportDefinition('gst_liability')!.name,
      entityName: ctx.entity.legalName,
      subtitle: rangeLabel(range),
      basis: 'accrual',
      columns: [
        { key: 'label', label: 'Month', kind: 'text' },
        money('output', 'Output GST'),
        money('rcm', 'Reverse charge GST'),
        money('itc', 'Input tax credit'),
        money('net', 'GST to pay (before set-off rules)'),
        { key: 'status', label: 'GSTR-3B', kind: 'text' },
      ],
      rows,
      checks: [],
      explain: reportDefinition('gst_liability')!.explain,
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  private async gstr9(ctx: Ctx): Promise<ReportResult> {
    const range = this.range(ctx, 'last_fy');
    const [out, cn, itc] = await Promise.all([
      ctx.manager.query(
        `SELECT COALESCE(gstr1_table, 'other') AS t, count(*)::int AS n, sum(taxable_paise)::bigint AS taxable,
                sum(cgst_paise)::bigint AS cgst, sum(sgst_paise)::bigint AS sgst, sum(igst_paise)::bigint AS igst, sum(cess_paise)::bigint AS cess
           FROM books.invoices WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted' AND source <> 'opening'
            AND invoice_date BETWEEN $3 AND $4 GROUP BY 1 ORDER BY 1`,
        [ctx.org, ctx.entity.id, range.from, range.to],
      ),
      ctx.manager.query(
        `SELECT count(*)::int AS n, COALESCE(sum(taxable_paise), 0)::bigint AS taxable, COALESCE(sum(cgst_paise), 0)::bigint AS cgst,
                COALESCE(sum(sgst_paise), 0)::bigint AS sgst, COALESCE(sum(igst_paise), 0)::bigint AS igst, COALESCE(sum(cess_paise), 0)::bigint AS cess
           FROM books.credit_notes WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted'
            AND credit_note_date BETWEEN $3 AND $4`,
        [ctx.org, ctx.entity.id, range.from, range.to],
      ),
      ctx.manager.query(
        `SELECT 'Bills' AS t, COALESCE(sum(taxable_paise), 0)::bigint AS taxable, COALESCE(sum(itc_paise), 0)::bigint AS itc,
                COALESCE(sum(cgst_paise + sgst_paise + igst_paise + cess_paise) FILTER (WHERE reverse_charge), 0)::bigint AS rcm
           FROM books.bills WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted' AND source <> 'opening'
            AND bill_date BETWEEN $3 AND $4
         UNION ALL
         SELECT 'Expenses', COALESCE(sum(amount_paise), 0)::bigint, COALESCE(sum(itc_paise), 0)::bigint,
                COALESCE(sum(cgst_paise + sgst_paise + igst_paise + cess_paise) FILTER (WHERE reverse_charge), 0)::bigint
           FROM books.expenses WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted'
            AND expense_date BETWEEN $3 AND $4`,
        [ctx.org, ctx.entity.id, range.from, range.to],
      ),
    ]);
    const TABLES: Record<string, string> = {
      b2b: 'B2B (to registered customers)',
      b2cl: 'B2C large (inter-state, over ₹1 lakh)',
      b2cs: 'B2C small',
      exp: 'Exports',
      sez: 'Supplies to SEZ',
      de: 'Deemed exports',
      other: 'Not classified',
    };
    const n = (v: unknown) => Number(v ?? 0);
    const rows: ReportRow[] = [
      {
        key: 'sec:out',
        label: 'Outward supplies (tables 4 and 5)',
        level: 0,
        style: 'section',
        cells: {},
      },
    ];
    const sum = { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0 };
    for (const r of out as Array<Record<string, unknown>>) {
      const cells = {
        count: n(r.n),
        taxable: n(r.taxable),
        cgst: n(r.cgst),
        sgst: n(r.sgst),
        igst: n(r.igst),
        cess: n(r.cess),
      };
      (Object.keys(sum) as Array<keyof typeof sum>).forEach((k) => (sum[k] += cells[k]));
      rows.push({
        key: `out:${r.t}`,
        label: TABLES[String(r.t)] ?? String(r.t).toUpperCase(),
        level: 1,
        style: 'account',
        cells,
      });
    }
    const c = (cn as Array<Record<string, unknown>>)[0];
    rows.push({
      key: 'credit_notes',
      label: 'Less: credit notes (table 4I)',
      level: 1,
      style: 'account',
      cells: {
        count: n(c.n),
        taxable: -n(c.taxable),
        cgst: -n(c.cgst),
        sgst: -n(c.sgst),
        igst: -n(c.igst),
        cess: -n(c.cess),
      },
    });
    rows.push({
      key: 'net_out',
      label: 'Net outward supplies',
      level: 0,
      style: 'total',
      cells: {
        taxable: sum.taxable - n(c.taxable),
        cgst: sum.cgst - n(c.cgst),
        sgst: sum.sgst - n(c.sgst),
        igst: sum.igst - n(c.igst),
        cess: sum.cess - n(c.cess),
      },
    });
    rows.push({
      key: 'sec:itc',
      label: 'Input tax credit (table 6)',
      level: 0,
      style: 'section',
      cells: {},
    });
    let itcTotal = 0;
    for (const r of itc as Array<Record<string, unknown>>) {
      itcTotal += n(r.itc);
      rows.push({
        key: `itc:${r.t}`,
        label: `${r.t}${n(r.rcm) ? ` (reverse charge GST ${rupeesText(n(r.rcm))})` : ''}`,
        level: 1,
        style: 'account',
        cells: { taxable: n(r.taxable), itc: n(r.itc) },
      });
    }
    rows.push({
      key: 'itc_total',
      label: 'Input tax credit claimed in Books',
      level: 0,
      style: 'total',
      cells: { itc: itcTotal },
    });
    return {
      code: 'gstr9_pack',
      title: reportDefinition('gstr9_pack')!.name,
      entityName: ctx.entity.legalName,
      subtitle: rangeLabel(range),
      basis: 'accrual',
      columns: [
        { key: 'label', label: 'Item', kind: 'text' },
        { key: 'count', label: 'Documents', kind: 'number' },
        money('taxable', 'Taxable value'),
        money('cgst', 'CGST'),
        money('sgst', 'SGST'),
        money('igst', 'IGST'),
        money('cess', 'Cess'),
        money('itc', 'ITC'),
      ],
      rows,
      checks: [],
      explain: reportDefinition('gstr9_pack')!.explain,
      notes: [
        'A working pack for the CA to fill GSTR-9: Books’ own figures for the year. Tables 8A (ITC as per GSTR-2B), 9 (tax paid) and 10–14 come from the GST portal and the year’s GSTR-3B returns. HSN summaries: see the two HSN reports.',
      ],
      params: { ...this.baseParams(ctx), from: range.from, to: range.to },
      generatedAt: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------ shared

  private baseParams(ctx: Ctx): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(ctx.query)) if (typeof v === 'string' && v) out[k] = v;
    return out;
  }

  /** Statement rows to cells: one money column per period, plus % change when comparing. */
  private result(
    ctx: Ctx,
    code: string,
    input: {
      subtitle: string;
      periods: ReportColumnPeriod[];
      compared: boolean;
      rows: StatementRow[];
      checks: ReportCheck[];
      params: Record<string, string>;
      /** A Total column after month or quarter columns (P&L). */
      total?: DateRange;
      basis?: 'accrual' | 'cash';
      notes?: string[];
    },
  ): ReportResult {
    const definition = reportDefinition(code)!;
    const columns: ReportColumn[] = [
      { key: 'label', label: 'Account', kind: 'text' },
      ...input.periods.map((p) => money(p.key, p.label, p)),
    ];
    if (input.total) columns.push(money('total', 'Total', input.total));
    if (input.compared) columns.push({ key: 'change', label: '% change', kind: 'percent' });
    const rows: ReportRow[] = input.rows.map(({ values, blank, ...row }) => {
      const cells: Record<string, Cell> = {};
      const show = row.style !== 'section' && !blank;
      if (show) input.periods.forEach((p, i) => (cells[p.key] = values[i] ?? 0));
      if (input.total && show) cells.total = values.reduce((t, v) => t + v, 0);
      if (input.compared && show) cells.change = percentChange(values[0] ?? 0, values[1] ?? 0);
      if (row.drill?.kind === 'report')
        row.drill = {
          ...row.drill,
          params: { from: input.periods[0].from, to: input.periods[0].to },
        };
      return { ...row, cells };
    });
    return {
      code,
      title: definition.name,
      entityName: ctx.entity.legalName,
      subtitle: input.subtitle,
      basis: input.basis ?? 'accrual',
      notes: input.notes,
      columns,
      rows,
      checks: input.checks,
      explain: definition.explain,
      params: input.params,
      generatedAt: new Date().toISOString(),
    };
  }
}

interface Ctx {
  manager: EntityManager;
  org: string;
  entity: LegalEntity;
  query: ReportQuery;
  today: string;
  /** Most lines a long list returns. */
  limit: number;
}

export interface RunOptions {
  /** Most lines a long list returns (default 5,000; the auditor pack asks for more). */
  limit?: number;
  /** An auditor's windows: the report must stay inside one of them (Spec 3 §2). */
  windows?: Array<{ from: string; to: string }>;
}

/**
 * An auditor sees only the year under audit: the report's dates and every column's dates
 * must lie inside it (a comparison with last year, or a "today" balance, is refused).
 */
export function assertInWindow(
  result: ReportResult,
  windows: Array<{ from: string; to: string }>,
): void {
  const dates: string[] = [result.params.from, result.params.to].filter((d): d is string => !!d);
  for (const c of result.columns) for (const d of [c.from, c.to]) if (d) dates.push(d);
  const inside = windows.find((w) => dates.every((d) => d >= w.from && d <= w.to));
  if (!inside) {
    const w = windows[0];
    throw new ForbiddenException(
      w
        ? `audit.window: Your audit access covers ${shortDate(w.from)} to ${shortDate(w.to)} only`
        : 'audit.no_access: No audit access for this company',
    );
  }
}

const DOCUMENT_LABELS: Record<string, string> = {
  invoice: 'Invoice',
  bill: 'Bill',
  credit_note: 'Credit note',
  vendor_credit: 'Vendor credit',
  payment: 'Payment',
  payment_made: 'Payment made',
};

function rupeesText(paise: number): string {
  const text = (Math.abs(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${paise < 0 ? '-' : ''}₹${text}`;
}
