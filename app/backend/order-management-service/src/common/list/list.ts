import { BadRequestException } from '@nestjs/common';
import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/**
 * Generic list helpers (P1-06; Build Spec 1 §11 "every list supports the standard filters, sort,
 * cursor pagination"). Shared response shape for every list endpoint:
 * `{ items, nextCursor, total, facets }`. The cursor is an opaque base64url string holding the
 * last row's sort value and id (keyset pagination, stable while rows are inserted).
 */

export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 200;

export interface ListResult<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
  facets: Record<string, Record<string, number>>;
}

export type SortDirection = 'ASC' | 'DESC';

/** One sortable field: the SQL expression, the Postgres type for the cursor cast, the row value. */
export interface SortField<T> {
  /** SQL expression in ORDER BY and the cursor comparison, e.g. `o.order_date`. */
  expression: string;
  /** Postgres type used to cast the cursor value, e.g. `timestamptz`, `bigint`. */
  type: string;
  /** The row's value for the cursor (never null: map nulls to the same value as `expression`). */
  value: (row: T) => string | number;
}

export interface ParsedSort<T> {
  key: string;
  field: SortField<T>;
  direction: SortDirection;
}

/** Cursor payload: last row's sort key name, sort value and id. */
interface CursorPayload {
  k: string;
  v: string | number;
  id: string;
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorPayload {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as CursorPayload;
    if (
      value &&
      typeof value.k === 'string' &&
      typeof value.id === 'string' &&
      (typeof value.v === 'string' || typeof value.v === 'number')
    )
      return value;
  } catch {
    // fall through
  }
  throw new BadRequestException('The page cursor is not valid; reload the list.');
}

/** `-order_date` → order_date descending. Only whitelisted keys are accepted (no SQL injection). */
export function parseSort<T>(
  sort: string | undefined,
  fields: Record<string, SortField<T>>,
  defaultSort: string,
): ParsedSort<T> {
  const raw = (sort ?? '').trim() || defaultSort;
  const direction: SortDirection = raw.startsWith('-') ? 'DESC' : 'ASC';
  const key = raw.replace(/^[-+]/, '');
  const field = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined;
  if (!field)
    throw new BadRequestException(
      `Cannot sort by "${key}". Sort by one of: ${Object.keys(fields).join(', ')}.`,
    );
  return { key, field, direction };
}

/** Limit between 1 and MAX_LIST_LIMIT, DEFAULT_LIST_LIMIT when absent. */
export function clampLimit(limit: number | undefined, fallback = DEFAULT_LIST_LIMIT): number {
  if (limit === undefined || limit === null || !Number.isFinite(limit)) return fallback;
  return Math.min(MAX_LIST_LIMIT, Math.max(1, Math.floor(limit)));
}

/**
 * Orders `builder` by the sort then id (tie-breaker), applies the cursor and fetches limit + 1
 * rows to know whether another page exists. `idColumn` is the row id expression, e.g. `o.id`.
 */
export async function fetchCursorPage<T extends ObjectLiteral & { id: string }>(
  builder: SelectQueryBuilder<T>,
  sort: ParsedSort<T>,
  options: { cursor?: string; limit: number; idColumn: string },
): Promise<{ items: T[]; nextCursor: string | null }> {
  const { field, direction, key } = sort;
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    if (cursor.k !== key)
      throw new BadRequestException('The page cursor belongs to another sort; reload the list.');
    const op = direction === 'DESC' ? '<' : '>';
    builder.andWhere(
      `(${field.expression}, ${options.idColumn}) ${op} (CAST(:cursorValue AS ${field.type}), CAST(:cursorId AS uuid))`,
      { cursorValue: cursor.v, cursorId: cursor.id },
    );
  }
  const rows = await builder
    .orderBy(field.expression, direction)
    .addOrderBy(options.idColumn, direction)
    .limit(options.limit + 1)
    .getMany();
  const items = rows.slice(0, options.limit);
  const last = items[items.length - 1];
  const nextCursor =
    rows.length > options.limit && last
      ? encodeCursor({ k: key, v: field.value(last), id: last.id })
      : null;
  return { items, nextCursor };
}

/**
 * Counts rows per value of `expression` for the filters already on `builder` (status tabs).
 * Pass a builder WITHOUT the facet's own filter so every tab shows its count.
 */
export async function countFacet<T extends ObjectLiteral>(
  builder: SelectQueryBuilder<T>,
  expression: string,
): Promise<Record<string, number>> {
  const rows = await builder
    .select(expression, 'key')
    .addSelect('COUNT(*)::int', 'count')
    .groupBy(expression)
    .orderBy()
    .getRawMany<{ key: string | null; count: number | string }>();
  const facet: Record<string, number> = {};
  for (const row of rows) if (row.key !== null) facet[String(row.key)] = Number(row.count);
  return facet;
}

/** Escapes LIKE wildcards in user text and wraps it for a contains match. */
export function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
