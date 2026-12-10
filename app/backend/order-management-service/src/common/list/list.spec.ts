import { BadRequestException } from '@nestjs/common';
import { SelectQueryBuilder } from 'typeorm';
import {
  clampLimit,
  containsPattern,
  countFacet,
  decodeCursor,
  encodeCursor,
  fetchCursorPage,
  MAX_LIST_LIMIT,
  parseSort,
  SortField,
} from './list';

interface Row {
  id: string;
  at: string;
}

const FIELDS: Record<string, SortField<Row>> = {
  at: { expression: 'r.at', type: 'timestamptz', value: (row) => row.at },
  amount: { expression: 'r.amount', type: 'bigint', value: () => 0 },
};

/** Chainable query-builder double that records calls. */
function fakeBuilder(rows: unknown[] = [], raw: unknown[] = []) {
  const calls: [string, unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const name of [
    'where',
    'andWhere',
    'orderBy',
    'addOrderBy',
    'limit',
    'select',
    'addSelect',
    'groupBy',
  ]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  builder.getMany = async () => rows;
  builder.getRawMany = async () => raw;
  return { builder: builder as unknown as SelectQueryBuilder<Row>, calls };
}

describe('list helpers', () => {
  it('round-trips a cursor and rejects a tampered one with 400', () => {
    const cursor = encodeCursor({ k: 'at', v: '2026-12-01T00:00:00.000Z', id: 'a' });
    expect(cursor).not.toContain('2026');
    expect(decodeCursor(cursor)).toEqual({ k: 'at', v: '2026-12-01T00:00:00.000Z', id: 'a' });
    expect(() => decodeCursor('not-json')).toThrow(BadRequestException);
    expect(() => decodeCursor(Buffer.from('{"k":1}').toString('base64url'))).toThrow(
      BadRequestException,
    );
  });

  it('parses the sort direction and only accepts whitelisted keys', () => {
    expect(parseSort('-at', FIELDS, 'at')).toMatchObject({ key: 'at', direction: 'DESC' });
    expect(parseSort('amount', FIELDS, 'at')).toMatchObject({ key: 'amount', direction: 'ASC' });
    expect(parseSort(undefined, FIELDS, '-at')).toMatchObject({ key: 'at', direction: 'DESC' });
    expect(() => parseSort('id; DROP TABLE orders', FIELDS, 'at')).toThrow(BadRequestException);
    expect(() => parseSort('constructor', FIELDS, 'at')).toThrow(BadRequestException);
  });

  it('caps the limit', () => {
    expect(clampLimit(undefined)).toBe(50);
    expect(clampLimit(1000)).toBe(MAX_LIST_LIMIT);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(25)).toBe(25);
  });

  it('escapes LIKE wildcards', () => {
    expect(containsPattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  describe('fetchCursorPage', () => {
    const rows = [
      { id: 'c', at: '2026-12-03' },
      { id: 'b', at: '2026-12-02' },
      { id: 'a', at: '2026-12-01' },
    ];

    it('fetches limit + 1 rows and returns a cursor for the last row shown', async () => {
      const { builder, calls } = fakeBuilder(rows);
      const sort = parseSort('-at', FIELDS, 'at');
      const page = await fetchCursorPage(builder, sort, { limit: 2, idColumn: 'r.id' });
      expect(page.items.map((r) => r.id)).toEqual(['c', 'b']);
      expect(decodeCursor(page.nextCursor ?? '')).toEqual({ k: 'at', v: '2026-12-02', id: 'b' });
      expect(calls).toContainEqual(['orderBy', ['r.at', 'DESC']]);
      expect(calls).toContainEqual(['addOrderBy', ['r.id', 'DESC']]);
      expect(calls).toContainEqual(['limit', [3]]);
    });

    it('returns no cursor on the last page', async () => {
      const { builder } = fakeBuilder(rows);
      const page = await fetchCursorPage(builder, parseSort('-at', FIELDS, 'at'), {
        limit: 5,
        idColumn: 'r.id',
      });
      expect(page.nextCursor).toBeNull();
    });

    it('continues after the cursor with a keyset condition in the sort direction', async () => {
      const cursor = encodeCursor({ k: 'at', v: '2026-12-02', id: 'b' });
      const desc = fakeBuilder();
      await fetchCursorPage(desc.builder, parseSort('-at', FIELDS, 'at'), {
        cursor,
        limit: 2,
        idColumn: 'r.id',
      });
      expect(desc.calls).toContainEqual([
        'andWhere',
        [
          '(r.at, r.id) < (CAST(:cursorValue AS timestamptz), CAST(:cursorId AS uuid))',
          { cursorValue: '2026-12-02', cursorId: 'b' },
        ],
      ]);
      const asc = fakeBuilder();
      await fetchCursorPage(asc.builder, parseSort('at', FIELDS, 'at'), {
        cursor,
        limit: 2,
        idColumn: 'r.id',
      });
      expect(String(asc.calls.find(([n]) => n === 'andWhere')?.[1][0])).toContain(') > (');
    });

    it('rejects a cursor from another sort', async () => {
      const cursor = encodeCursor({ k: 'amount', v: 5, id: 'b' });
      await expect(
        fetchCursorPage(fakeBuilder().builder, parseSort('-at', FIELDS, 'at'), {
          cursor,
          limit: 2,
          idColumn: 'r.id',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('builds a grouped count for facets and returns numbers per key', async () => {
    const { builder, calls } = fakeBuilder(
      [],
      [
        { key: 'received', count: '3' },
        { key: 'confirmed', count: 2 },
        { key: null, count: 1 },
      ],
    );
    expect(await countFacet(builder, 'o.status')).toEqual({ received: 3, confirmed: 2 });
    expect(calls).toEqual(
      expect.arrayContaining([
        ['select', ['o.status', 'key']],
        ['addSelect', ['COUNT(*)::int', 'count']],
        ['groupBy', ['o.status']],
      ]),
    );
  });
});
