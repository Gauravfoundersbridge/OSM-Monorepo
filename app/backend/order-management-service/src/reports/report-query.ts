import { BadRequestException } from '@nestjs/common';
import type { DateRange } from './period';
import { Grain, GroupBy, Measure, ReportDef, ROWS } from './report-catalogue';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROW_LIMIT = 2000;
const DETAIL_LIMIT = 10000;

export interface BuiltReportQuery {
  grain: Grain;
  groupBy: GroupBy | null;
  /** Aggregates per group, or detail rows for `rows`. */
  sql: string;
  /** One row of totals over the same filters (null for detail rows: totals come from measures). */
  totalsSql: string;
  params: unknown[];
  columns: Measure[];
}

/** Every group-by a report accepts (across grains, plus `rows` for registers). */
export function groupByKeys(def: ReportDef): string[] {
  const keys = def.grains.flatMap((gr) => gr.groupBys.map((gb) => gb.key));
  if (def.grains[0].detail) keys.unshift(ROWS);
  return keys;
}

/** The grain and group-by for a requested key; 400 for anything not whitelisted. */
export function resolveGroupBy(def: ReportDef, key: string | undefined) {
  const wanted = key || def.defaultGroupBy;
  if (wanted === ROWS) {
    if (!def.grains[0].detail)
      throw new BadRequestException(
        `${def.code} has no row-level register; group by one of ${groupByKeys(def).join(', ')}.`,
      );
    return { grain: def.grains[0], groupBy: null };
  }
  for (const grain of def.grains) {
    const groupBy = grain.groupBys.find((gb) => gb.key === wanted);
    if (groupBy) return { grain, groupBy };
  }
  throw new BadRequestException(`groupBy must be one of ${groupByKeys(def).join(', ')}.`);
}

/**
 * Builds the parameterised SQL. Request values only select whitelisted entries or are bound
 * as parameters: `$1` organisation, `$2`/`$3` the period (dated reports), then filters.
 */
export function buildReportQuery(
  def: ReportDef,
  input: {
    organisationId: string;
    range: DateRange | null;
    groupBy?: string;
    filters?: Record<string, unknown>;
  },
): BuiltReportQuery {
  const { grain, groupBy } = resolveGroupBy(def, input.groupBy);
  const params: unknown[] = [input.organisationId];
  const where = [`${grain.org} = $1`, ...(grain.where ?? [])];
  if (def.dateExpr) {
    if (!input.range) throw new BadRequestException('A period is required for this report.');
    params.push(input.range.from, input.range.to);
    where.push(`${def.dateExpr} BETWEEN $2::date AND $3::date`);
  }
  for (const filter of def.filters) {
    const raw = input.filters?.[filter.key];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = String(Array.isArray(raw) ? raw[0] : raw);
    if (value.length > 200) throw new BadRequestException(`${filter.key} is too long.`);
    if (filter.type === 'uuid' && !UUID_RE.test(value))
      throw new BadRequestException(`${filter.key} must be a UUID.`);
    if (filter.type === 'enum' && !filter.values?.includes(value))
      throw new BadRequestException(`${filter.key} must be one of ${filter.values?.join(', ')}.`);
    params.push(value);
    where.push(filter.sql.replace(/\?/g, `$${params.length}`));
  }
  const whereSql = where.map((w) => `(${w})`).join(' AND ');
  const measures = grain.measures.map((ms) => `${ms.sql} AS "${ms.key}"`).join(',\n  ');
  const totalsSql = `SELECT ${measures}\nFROM ${grain.from}\nWHERE ${whereSql}`;

  if (!groupBy) {
    const detail = grain.detail ?? [];
    return {
      grain,
      groupBy: null,
      columns: detail,
      params,
      totalsSql,
      sql: `SELECT ${detail.map((d) => `${d.sql} AS "${d.key}"`).join(',\n  ')}
FROM ${grain.from}
WHERE ${whereSql}
ORDER BY ${grain.detailOrder ?? '1'}
LIMIT ${DETAIL_LIMIT}`,
    };
  }
  return {
    grain,
    groupBy,
    columns: [
      { key: 'group', label: groupBy.label, type: 'text', sql: groupBy.sql },
      ...grain.measures,
    ],
    params,
    totalsSql,
    sql: `SELECT ${groupBy.sql} AS "group",
  ${measures}
FROM ${grain.from}
WHERE ${whereSql}
GROUP BY 1
ORDER BY 1 NULLS LAST
LIMIT ${ROW_LIMIT}`,
  };
}
