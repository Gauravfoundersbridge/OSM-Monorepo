import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { toCsv } from './csv';
import { CompareMode, compareRange, DateRange, resolvePeriod } from './period';
import { findReport, Measure, REPORT_PREFIX, REPORTS, ROWS, ValueType } from './report-catalogue';
import { buildReportQuery, groupByKeys } from './report-query';

export interface ReportColumn {
  key: string;
  label: string;
  type: ValueType;
}

export interface ReportResult {
  code: string;
  title: string;
  period: DateRange | null;
  groupBy: string;
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  totals: Record<string, unknown>;
  truncated: boolean;
  comparison?: {
    mode: CompareMode;
    period: DateRange;
    totals: Record<string, unknown>;
    rows: Record<string, unknown>[];
  };
}

/** Query keys that are not filters. */
const RESERVED = new Set(['from', 'to', 'preset', 'groupBy', 'compare']);

const NUMERIC: ValueType[] = ['count', 'paise', 'percent', 'number', 'hours', 'days'];

export function convert(value: unknown, type: ValueType): unknown {
  if (value === null || value === undefined) return null;
  if (NUMERIC.includes(type)) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'date') return value instanceof Date ? value.toISOString() : String(value);
  return value;
}

const shape = (row: Record<string, unknown>, columns: Measure[] | ReportColumn[]) =>
  Object.fromEntries(columns.map((c) => [c.key, convert(row[c.key], c.type)]));

/**
 * OMS reports (Build Spec 1 §15): catalogue, run with period / group-by / filters / comparison,
 * CSV export. Every query is scoped by organisation and built from the whitelisted catalogue.
 * No report returns customer phone, email or address, so exports carry no PII to mask.
 */
@Injectable()
export class ReportsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  catalogue() {
    return {
      items: REPORTS.map((r) => ({
        code: `${REPORT_PREFIX}${r.code}`,
        title: r.title,
        description: r.description,
        snapshot: r.dateExpr === null,
        defaultGroupBy: r.defaultGroupBy,
        groupBys: [
          ...(r.grains[0].detail ? [{ key: ROWS, label: 'Rows (register)' }] : []),
          ...r.grains.flatMap((gr) => gr.groupBys.map(({ key, label }) => ({ key, label }))),
        ],
        filters: r.filters.map(({ key, label, type, values }) => ({ key, label, type, values })),
        measures: r.grains[0].measures.map(({ key, label, type }) => ({ key, label, type })),
      })),
    };
  }

  async run(
    organisationId: string,
    code: string,
    query: Record<string, unknown>,
    now = new Date(),
  ): Promise<ReportResult> {
    const def = findReport(code);
    if (!def) throw new NotFoundException(`Report ${code} not found.`);
    const str = (k: string) => (typeof query[k] === 'string' ? (query[k] as string) : undefined);
    const range = def.dateExpr
      ? resolvePeriod({ preset: str('preset'), from: str('from'), to: str('to') }, now)
      : null;
    const compare = str('compare') as CompareMode | undefined;
    if (compare && compare !== 'previous' && compare !== 'last_year')
      throw new BadRequestException('compare must be previous or last_year.');
    if (compare && !range)
      throw new BadRequestException(`${def.title} is a snapshot; it has no comparison.`);
    const filters = Object.fromEntries(Object.entries(query).filter(([k]) => !RESERVED.has(k)));
    const groupBy = str('groupBy') || def.defaultGroupBy;
    if (!groupByKeys(def).includes(groupBy))
      throw new BadRequestException(`groupBy must be one of ${groupByKeys(def).join(', ')}.`);

    const execute = async (period: DateRange | null) => {
      const built = buildReportQuery(def, { organisationId, range: period, groupBy, filters });
      const [rows, [totals]] = await Promise.all([
        this.dataSource.query(built.sql, built.params) as Promise<Record<string, unknown>[]>,
        this.dataSource.query(built.totalsSql, built.params) as Promise<Record<string, unknown>[]>,
      ]);
      return { built, rows, totals: totals ?? {} };
    };

    const main = await execute(range);
    const columns: ReportColumn[] = main.built.columns.map(({ key, label, type }) => ({
      key,
      label,
      type,
    }));
    const result: ReportResult = {
      code: `${REPORT_PREFIX}${def.code}`,
      title: def.title,
      period: range,
      groupBy,
      columns,
      rows: main.rows.map((r) => shape(r, columns)),
      totals: shape(main.totals, main.built.grain.measures),
      truncated: main.rows.length >= (groupBy === ROWS ? 10000 : 2000),
    };
    if (compare && range) {
      const period = compareRange(range, compare);
      const other = await execute(period);
      result.comparison = {
        mode: compare,
        period,
        totals: shape(other.totals, other.built.grain.measures),
        rows: other.rows.map((r) => shape(r, columns)),
      };
    }
    return result;
  }

  /** CSV of the current result: money in rupees, one Total row for grouped reports. */
  async csv(organisationId: string, code: string, query: Record<string, unknown>) {
    const report = await this.run(organisationId, code, { ...query, compare: undefined });
    const header = report.columns.map((c) => (c.type === 'paise' ? `${c.label} (₹)` : c.label));
    const cell = (c: ReportColumn, v: unknown) =>
      c.type === 'paise' && typeof v === 'number' ? (v / 100).toFixed(2) : v;
    const rows = report.rows.map((r) => report.columns.map((c) => cell(c, r[c.key])));
    if (report.groupBy !== ROWS)
      rows.push(
        report.columns.map((c) => (c.key === 'group' ? 'Total' : cell(c, report.totals[c.key]))),
      );
    const stamp = report.period ? `${report.period.from}_${report.period.to}` : 'now';
    return {
      filename: `${report.code.replace(REPORT_PREFIX, '')}_${report.groupBy}_${stamp}.csv`,
      body: toCsv(header, rows),
    };
  }
}
