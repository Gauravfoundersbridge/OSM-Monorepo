import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { ListFilters, listExpenses } from '../purchasesApi';

/** Expenses (Zoho "Expenses"): spends paid at once, with their total for the filter. */
export function ExpensesPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<ListFilters<'posted' | 'void'>>({ page: 1 });
  const query = { ...filters, pageSize: 50 };
  const data = useAsync(
    () => listExpenses(entity.id, query),
    `${entity.id}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<ListFilters<'posted' | 'void'>>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle={
          page ? (
            <>
              Spends paid at once. Total for this view:{' '}
              <strong>{formatInr(page.totalPaise)}</strong>
            </>
          ) : (
            'Spends paid at once.'
          )
        }
        actions={
          <Link className="button primary" to="/accounting/expenses/new">
            + Record expense
          </Link>
        }
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Reference, description or vendor"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
        </label>
        <label>
          Status
          <select
            value={filters.status ?? ''}
            onChange={(e) =>
              update({ status: (e.target.value || undefined) as 'posted' | 'void' | undefined })
            }
          >
            <option value="">All</option>
            <option value="posted">Recorded</option>
            <option value="void">Void</option>
          </select>
        </label>
        <label>
          From
          <input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => update({ from: e.target.value || undefined })}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={filters.to ?? ''}
            onChange={(e) => update({ to: e.target.value || undefined })}
          />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && <EmptyState title="No expenses here" />}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Expense account</th>
                  <th>Reference</th>
                  <th>Vendor</th>
                  <th className="num">GST</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((x) => (
                  <tr key={x.id} className={x.status === 'void' ? 'inactive' : ''}>
                    <td>
                      <Link to={`/accounting/expenses/${x.id}`}>{formatDate(x.expenseDate)}</Link>{' '}
                      {x.status === 'void' && <Badge tone="neutral">Void</Badge>}
                    </td>
                    <td>
                      {x.expenseAccountName}
                      {x.description && <div className="muted small">{x.description}</div>}
                    </td>
                    <td className="small">{x.referenceNo ?? ''}</td>
                    <td>{x.vendorName ?? ''}</td>
                    <td className="num">
                      {formatInr(x.cgstPaise + x.sgstPaise + x.igstPaise + x.cessPaise)}
                    </td>
                    <td className="num">{formatInr(x.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pager
            page={page.page}
            pageSize={page.pageSize}
            total={page.total}
            onPage={(p) => setFilters((f) => ({ ...f, page: p }))}
          />
        </>
      )}
    </>
  );
}
