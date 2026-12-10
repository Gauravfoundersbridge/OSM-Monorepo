import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ListQueryDto, parseListQuery, toListResponse } from './list-query';

describe('list query helper', () => {
  const sortable = ['code', 'name'] as const;

  it('applies defaults', () => {
    expect(parseListQuery({}, sortable)).toEqual({
      page: 1,
      pageSize: 25,
      skip: 0,
      take: 25,
      sort: { field: 'code', direction: 'ASC' },
    });
  });

  it('parses page, size, sort and trims search', () => {
    const parsed = parseListQuery(
      { page: 3, page_size: 50, sort: 'name:desc', q: '  bin ' },
      sortable,
    );
    expect(parsed).toMatchObject({ skip: 100, take: 50, q: 'bin' });
    expect(parsed.sort).toEqual({ field: 'name', direction: 'DESC' });
  });

  it('rejects sort fields outside the whitelist', () => {
    expect(() => parseListQuery({ sort: 'password:asc' }, sortable)).toThrow(/sort must be one of/);
  });

  it('validates query strings: page_size max 200, sort pattern', () => {
    const bad = plainToInstance(ListQueryDto, { page: '0', page_size: '500', sort: 'x' });
    const fields = validateSync(bad).map((e) => e.property);
    expect(fields).toEqual(expect.arrayContaining(['page', 'page_size', 'sort']));
    const good = plainToInstance(ListQueryDto, { page: '2', page_size: '200', sort: 'code:asc' });
    expect(validateSync(good)).toHaveLength(0);
    expect(good.page).toBe(2);
  });

  it('builds the standard response envelope', () => {
    expect(toListResponse([1, 2], 12, { page: 2, pageSize: 2 })).toEqual({
      data: [1, 2],
      meta: { page: 2, page_size: 2, total: 12 },
    });
  });
});
