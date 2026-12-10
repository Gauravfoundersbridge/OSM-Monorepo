import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { CHALLAN_TYPE_LABELS, DOC_STATUS_LABELS, DOC_STATUS_TONES, KINDS } from '../salesDocForm';
import { listSalesDocs, SalesDocFilters } from '../salesDocsApi';
import { SalesDocKind } from '../salesDocTypes';

const PAGE_SIZE = 50;

/** Estimates, Sales Orders or Delivery Challans: tabs with counts, search, dates. */
export function SalesDocsPage({ kind }: { kind: SalesDocKind }): JSX.Element {
  const config = KINDS[kind];
  const { entity } = useEntity();
  const [filters, setFilters] = useState<SalesDocFilters>({ status: 'all', page: 1 });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const data = useAsync(
    () => listSalesDocs(entity.id, kind, query),
    `${entity.id}|${kind}|${JSON.stringify(query)}`,
  );
  const update = (change: Partial<SalesDocFilters>) =>
    setFilters((f) => ({ ...f, page: 1, ...change }));
  const page = data.data;

  return (
    <>
      <PageHeader
        title={config.title}
        subtitle={config.subtitle}
        actions={
          <Link className="button primary" to={`${config.path}/new`}>
            + New {config.one}
          </Link>
        }
      />
      <Tabs
        items={config.tabs.map((t) => ({
          value: t,
          label: t === 'all' ? 'All' : DOC_STATUS_LABELS[t],
          count: page ? (page.counts[t] ?? 0) : undefined,
        }))}
        value={filters.status ?? 'all'}
        onChange={(status) => update({ status })}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Number, reference or customer"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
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
      {page && page.total === 0 && (
        <EmptyState title={`No ${config.title.toLowerCase()} here`}>
          {page.counts.all === 0 && (
            <p>
              <Link to={`${config.path}/new`}>Create the first {config.one}</Link>
            </p>
          )}
        </EmptyState>
      )}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>
                    {kind === 'estimate'
                      ? 'Estimate#'
                      : kind === 'sales_order'
                        ? 'Order#'
                        : 'Challan#'}
                  </th>
                  <th>Reference</th>
                  <th>Customer</th>
                  {kind === 'challan' && <th>Type</th>}
                  <th>Status</th>
                  {kind !== 'challan' && <th>{config.dateLabel}</th>}
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((d) => (
                  <tr
                    key={d.id}
                    className={
                      ['cancelled', 'void', 'declined'].includes(d.status) ? 'inactive' : ''
                    }
                  >
                    <td>{formatDate(d.documentDate)}</td>
                    <td>
                      <Link to={`${config.path}/${d.id}`}>{d.documentNo ?? 'Draft'}</Link>
                    </td>
                    <td className="small">{d.referenceNo ?? ''}</td>
                    <td>{d.customerName}</td>
                    {kind === 'challan' && (
                      <td className="small">
                        {d.challanType ? CHALLAN_TYPE_LABELS[d.challanType] : ''}
                      </td>
                    )}
                    <td>
                      <Badge tone={DOC_STATUS_TONES[d.displayStatus]}>
                        {DOC_STATUS_LABELS[d.displayStatus]}
                      </Badge>
                    </td>
                    {kind !== 'challan' && (
                      <td className="small">
                        {formatDate(
                          (kind === 'estimate' ? d.expiryDate : d.expectedDate) ?? undefined,
                        )}
                      </td>
                    )}
                    <td className="num">{formatInr(d.totalPaise)}</td>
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
