import { Fragment, ReactNode, useState } from 'react';
import { EmptyState, Skeleton } from './States';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  sortable?: boolean;
  numeric?: boolean;
}

export interface SortState {
  field: string;
  direction: 'asc' | 'desc';
}

/**
 * Table for server-side lists: the parent owns sort/page (in the URL); this component only
 * renders and reports clicks. Sticky header, sticky first column, optional row expand.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  sort,
  onSort,
  emptyTitle = 'Nothing here yet',
  emptyHint,
  renderExpanded,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  sort?: SortState;
  onSort?: (sort: SortState) => void;
  emptyTitle?: string;
  emptyHint?: ReactNode;
  renderExpanded?: (row: T) => ReactNode;
}): JSX.Element {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (key: string): void =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const span = columns.length + (renderExpanded ? 1 : 0);

  return (
    <div className="wms-table-wrap">
      <table className="wms-table">
        <thead>
          <tr>
            {renderExpanded && <th aria-label="Expand" style={{ width: 32 }} />}
            {columns.map((column) => {
              const active = sort?.field === column.key;
              const ariaSort = active
                ? sort!.direction === 'asc'
                  ? 'ascending'
                  : 'descending'
                : undefined;
              return (
                <th
                  key={column.key}
                  className={column.numeric ? 'num' : undefined}
                  aria-sort={ariaSort}
                >
                  {column.sortable && onSort ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSort({
                          field: column.key,
                          direction: active && sort!.direction === 'asc' ? 'desc' : 'asc',
                        })
                      }
                    >
                      {column.header} {active ? (sort!.direction === 'asc' ? '▲' : '▼') : '↕'}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {loading && (
            <tr>
              <td colSpan={span}>
                <Skeleton lines={4} />
              </td>
            </tr>
          )}
          {!loading && rows?.length === 0 && (
            <tr>
              <td colSpan={span}>
                <EmptyState title={emptyTitle}>{emptyHint}</EmptyState>
              </td>
            </tr>
          )}
          {!loading &&
            rows?.map((row) => {
              const key = rowKey(row);
              const open = expanded.has(key);
              return (
                <Fragment key={key}>
                  <tr>
                    {renderExpanded && (
                      <td>
                        <button
                          type="button"
                          className="wms-btn"
                          style={{ padding: '0 6px' }}
                          aria-expanded={open}
                          aria-label={open ? 'Collapse row' : 'Expand row'}
                          onClick={() => toggle(key)}
                        >
                          {open ? '−' : '+'}
                        </button>
                      </td>
                    )}
                    {columns.map((column) => (
                      <td key={column.key} className={column.numeric ? 'num' : undefined}>
                        {column.render(row)}
                      </td>
                    ))}
                  </tr>
                  {open && renderExpanded && (
                    <tr className="expanded-row">
                      <td colSpan={span}>{renderExpanded(row)}</td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}
