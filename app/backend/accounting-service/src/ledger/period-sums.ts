import { EntityManager } from 'typeorm';

/**
 * Account sums for reports, read from the daily totals (books.account_day_totals, kept up
 * to date as journals post) instead of the journal lines: Spec 3 §17 wants the trial
 * balance and P&L in under 3 seconds for a year of 10 million lines, and a year of totals
 * is at most a few hundred accounts × 365 days whatever the volume. Same answer as summing
 * the posted lines: drafts are not in the totals, reversed journals and their reversals both
 * are (they cancel). Reports filtered by GSTIN, location or cost centre still read lines.
 */

/** One column: a date range, or everything up to a date (`from` null). */
export interface SumColumn {
  from: string | null;
  to: string;
  /** Debit-positive net (default), or the debits or credits alone. */
  measure?: 'net' | 'debit' | 'credit';
}

export interface SumScope {
  /** Leave out opening-balance journals. */
  excludeOpening?: boolean;
  /** Only opening-balance journals. */
  onlyOpening?: boolean;
}

const MEASURE = {
  net: 't.debit_base_paise - t.credit_base_paise',
  debit: 't.debit_base_paise',
  credit: 't.credit_base_paise',
};

/** The SQL and parameters of `periodSums` (one pass over the totals, a column per range). */
export function periodSumsQuery(
  organisationId: string,
  entityId: string,
  columns: SumColumn[],
  scope: SumScope = {},
): { sql: string; params: unknown[] } {
  const params: unknown[] = [organisationId, entityId];
  const p = (value: unknown) => {
    params.push(value);
    return `$${params.length}::date`;
  };
  const select = columns.map((c, i) => {
    const when = c.from ? `t.day BETWEEN ${p(c.from)} AND ${p(c.to)}` : `t.day <= ${p(c.to)}`;
    return `COALESCE(sum(${MEASURE[c.measure ?? 'net']}) FILTER (WHERE ${when}), 0)::bigint AS c${i}`;
  });
  const latest = columns.reduce((m, c) => (c.to > m ? c.to : m), columns[0].to);
  const where = [`t.organisation_id = $1`, `t.entity_id = $2`, `t.day <= ${p(latest)}`];
  if (columns.every((c) => c.from)) {
    const earliest = columns.reduce((m, c) => (c.from! < m ? c.from! : m), columns[0].from!);
    where.push(`t.day >= ${p(earliest)}`);
  }
  if (scope.onlyOpening) where.push('t.opening');
  if (scope.excludeOpening) where.push('NOT t.opening');
  return {
    sql: `SELECT t.account_id, ${select.join(', ')}
            FROM books.account_day_totals t
           WHERE ${where.join(' AND ')}
           GROUP BY t.account_id`,
    params,
  };
}

/** Sums per account (Map account id → one number per column), in paise. */
export async function periodSums(
  manager: EntityManager,
  organisationId: string,
  entityId: string,
  columns: SumColumn[],
  scope: SumScope = {},
): Promise<Map<string, number[]>> {
  if (!columns.length) return new Map();
  const { sql, params } = periodSumsQuery(organisationId, entityId, columns, scope);
  const rows: Array<Record<string, string>> = await manager.query(sql, params);
  return new Map(rows.map((r) => [r.account_id, columns.map((_, i) => Number(r[`c${i}`]))]));
}
