import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountType } from '../ledger/entities/ledger.enums';
import { dayBefore, fiscalYearFor } from '../ledger/fiscal-calendar';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { todayInIndia } from '../tax/tax-rates.service';
import { ageItems, AgeingBasis, bucketsFor, OpenItemInput, summarise } from './ageing';
import { ReportCatalogueEntry, REPORT_CATALOGUE, reportDefinition } from './report-catalogue';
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

  run(
    org: string,
    code: string,
    query: ReportQuery,
    today = todayInIndia(),
  ): Promise<ReportResult> {
    const definition = reportDefinition(code);
    if (!definition?.runnable) throw new NotFoundException(`Report ${code} not found`);
    return this.orgContext.run(org, async (manager) => {
      const entity = await manager.findOne(LegalEntity, {
        where: { id: query.entityId, organisationId: org },
      });
      if (!entity) throw new NotFoundException(`Legal entity ${query.entityId} not found`);
      const ctx: Ctx = { manager, org, entity, query, today };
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
        default:
          throw new NotFoundException(`Report ${code} not found`);
      }
    });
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

  /** Debit-positive sums per account, one per range, in one pass over the lines. */
  private async sums(ctx: Ctx, ranges: SumRange[], options: SumOptions = {}): Promise<Balances> {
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
    const balances = await this.sums(ctx, periods, { filters });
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
      basis: 'accrual',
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
