import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { WmsListResponse } from '@oms/shared-types';

export const MAX_PAGE_SIZE = 200;
export const DEFAULT_PAGE_SIZE = 25;

/**
 * Standard list query (task.md §8, P1-BE-03): `?page=1&page_size=25&sort=field:asc&q=…`.
 * Feature DTOs extend this and add their own filters.
 */
export class ListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  page_size?: number;

  @IsOptional() @IsString() @Matches(/^[a-z_]+:(asc|desc)$/) sort?: string;

  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export interface ParsedListQuery<TSort extends string> {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  sort: { field: TSort; direction: 'ASC' | 'DESC' };
  q?: string;
}

/**
 * Normalises a list query. `sortable` is a whitelist so callers can't sort by arbitrary
 * columns; the first entry is the default sort field.
 */
export function parseListQuery<TSort extends string>(
  query: ListQueryDto,
  sortable: readonly [TSort, ...TSort[]],
  defaultDirection: 'ASC' | 'DESC' = 'ASC',
): ParsedListQuery<TSort> {
  const page = query.page ?? 1;
  const pageSize = Math.min(query.page_size ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  let field = sortable[0];
  let direction = defaultDirection;
  if (query.sort) {
    const [requested, dir] = query.sort.split(':');
    if (!sortable.includes(requested as TSort))
      throw new BadRequestException(`sort must be one of: ${sortable.join(', ')}`);
    field = requested as TSort;
    direction = dir === 'desc' ? 'DESC' : 'ASC';
  }
  const q = query.q?.trim();
  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
    sort: { field, direction },
    ...(q ? { q } : {}),
  };
}

export function toListResponse<T>(
  data: T[],
  total: number,
  query: Pick<ParsedListQuery<string>, 'page' | 'pageSize'>,
): WmsListResponse<T> {
  return { data, meta: { page: query.page, page_size: query.pageSize, total } };
}
