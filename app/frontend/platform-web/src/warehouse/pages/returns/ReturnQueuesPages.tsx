import { Link } from 'react-router-dom';
import type { ReturnDisposition, ReturnItemRow, ReturnReceipt } from '../../api/types';
import { RETURN_DISPOSITIONS, RETURN_GRADES } from '../../api/types';
import { useReturnItemsQuery, useReturnReceiptsQuery } from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Tabs,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { DISPOSITION_LABELS } from './returns-utils';
import { DispositionBadge, GradeBadge, ReturnsNav, SourceBadge } from './ReturnsKit';

/**
 * Grading queue (spec §7.6): receipts that are received (stock in `returned`) and waiting for
 * grades. Exceptions (unexpected returns) can be filtered on their own.
 */
export function GradingQueuePage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'received_at:asc' });
  const exceptions = list.get('exception') === 'true';
  const { data, isFetching, error, refetch } = useReturnReceiptsQuery({
    ...list.query(['q', 'source_kind', 'exception']),
    location_id: locationId || undefined,
    status: 'received',
  });

  const columns: Column<ReturnReceipt>[] = [
    {
      key: 'receipt_no',
      header: 'Receipt',
      render: (r) => (
        <>
          <Link to={`/warehouse/returns/receipts/${r.id}`}>{r.receiptNo}</Link>
          {r.exception && (
            <div>
              <SourceBadge kind="unexpected" />
            </div>
          )}
        </>
      ),
    },
    { key: 'kind', header: 'Kind', render: (r) => <SourceBadge kind={r.sourceKind} /> },
    {
      key: 'awb',
      header: 'AWB / order',
      render: (r) => (
        <>
          {r.awb ?? '—'}
          <div className="wms-muted">{r.orderId ?? ''}</div>
        </>
      ),
    },
    {
      key: 'units',
      header: 'Items · graded',
      numeric: true,
      render: (r) => `${formatQty(r.itemCount)} · ${formatQty(r.gradedCount)}`,
    },
    {
      key: 'received_at',
      header: 'Received',
      sortable: true,
      render: (r) => (
        <>
          {formatDateTime(r.receivedAt)}
          <div className="wms-muted">{r.receivedByName ?? ''}</div>
        </>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (r) => (
        <Link className="wms-btn primary" to={`/warehouse/returns/receipts/${r.id}`}>
          Grade
        </Link>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Grading queue"
        subtitle="Received returns waiting for grades A–E. Grades B to E need a photo."
        crumbs={[{ label: 'Returns' }, { label: 'Grading queue' }]}
      />
      <ReturnsNav />
      <FilterBar
        activeCount={
          (list.get('q') ? 1 : 0) + (list.get('source_kind') ? 1 : 0) + (exceptions ? 1 : 0)
        }
        onClear={() => list.set({ q: '', source_kind: '', exception: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Receipt, AWB or order"
        />
        <select
          aria-label="Kind"
          value={list.get('source_kind')}
          onChange={(e) => list.set({ source_kind: e.target.value })}
        >
          <option value="">All kinds</option>
          <option value="return">Customer returns</option>
          <option value="rto">RTOs</option>
          <option value="unexpected">Unexpected</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={exceptions}
            onChange={(e) => list.set({ exception: e.target.checked ? 'true' : '' })}
          />{' '}
          Exceptions only
        </label>
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(r) => r.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="Nothing to grade"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
    </>
  );
}

function itemColumns(): Column<ReturnItemRow>[] {
  return [
    {
      key: 'sku',
      header: 'SKU',
      render: (i) => (
        <>
          <strong>{i.skuCode}</strong> <span className="wms-muted">{i.skuName}</span>
          {i.batchNo && <div className="wms-muted">Batch {i.batchNo}</div>}
        </>
      ),
    },
    { key: 'qty', header: 'Qty', numeric: true, render: (i) => formatQty(i.qty) },
    {
      key: 'grade',
      header: 'Grade',
      render: (i) => (
        <>
          <GradeBadge grade={i.grade} />
          {i.reasonCode && <div className="wms-muted">{i.reasonCode}</div>}
        </>
      ),
    },
    {
      key: 'disposition',
      header: 'Disposition',
      render: (i) => <DispositionBadge disposition={i.disposition} />,
    },
    { key: 'bin', header: 'Bin', render: (i) => i.toBinCode ?? '—' },
    {
      key: 'receipt',
      header: 'Receipt',
      render: (i) => (
        <>
          <Link to={`/warehouse/returns/receipts/${i.receiptId}`}>{i.receiptNo}</Link>
          <div className="wms-muted">
            <SourceBadge kind={i.sourceKind} /> {i.awb ?? i.orderId ?? ''}
          </div>
        </>
      ),
    },
    {
      key: 'graded_at',
      header: 'Graded',
      sortable: true,
      render: (i) => (
        <>
          {formatDateTime(i.gradedAt)}
          <div className="wms-muted">{i.gradedByName ?? ''}</div>
        </>
      ),
    },
  ];
}

/** Graded items (spec §7.6): every graded unit with its disposition and bin. */
export function GradedPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'graded_at:desc' });
  const { data, isFetching, error, refetch } = useReturnItemsQuery({
    ...list.query(['q', 'grade']),
    location_id: locationId || undefined,
    status: 'graded',
  });

  return (
    <>
      <PageHeader
        title="Graded"
        subtitle="Returned items after grading, with where each one went."
        crumbs={[{ label: 'Returns' }, { label: 'Graded' }]}
      />
      <ReturnsNav />
      <FilterBar
        activeCount={(list.get('q') ? 1 : 0) + (list.get('grade') ? 1 : 0)}
        onClear={() => list.set({ q: '', grade: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="SKU, receipt, AWB or order"
        />
        <select
          aria-label="Grade"
          value={list.get('grade')}
          onChange={(e) => list.set({ grade: e.target.value })}
        >
          <option value="">All grades</option>
          {RETURN_GRADES.map((g) => (
            <option key={g} value={g}>
              Grade {g}
            </option>
          ))}
        </select>
      </FilterBar>
      <ItemsTable
        data={data}
        loading={isFetching && !data}
        error={error}
        refetch={refetch}
        list={list}
      />
    </>
  );
}

type DispositionView = 'all' | ReturnDisposition;

const DISPOSITION_HINTS: Record<DispositionView, string> = {
  all: 'Every posted disposition.',
  restock: 'Back in sellable stock in the returns zone, waiting for put-away.',
  refurbish: 'In the refurbish bin on QC hold.',
  damaged: 'Booked as damaged.',
  claim: 'Missing units: raise a claim with the courier or customer.',
  quarantine: 'Wrong or unexpected items held in quarantine for the desk.',
};

/** Dispositions (spec §7.6): graded items by what happens to them next. */
export function DispositionsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'graded_at:desc' });
  const view = (list.get('view') || 'all') as DispositionView;
  const { data, isFetching, error, refetch } = useReturnItemsQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    status: 'graded',
    disposition: view === 'all' ? undefined : view,
  });
  const tabs: { value: DispositionView; label: string }[] = [
    { value: 'all', label: 'All' },
    ...RETURN_DISPOSITIONS.map((d) => ({ value: d, label: DISPOSITION_LABELS[d] })),
  ];

  return (
    <>
      <PageHeader
        title="Dispositions"
        subtitle="Restock, refurbish, damaged, claims and quarantine from graded returns."
        crumbs={[{ label: 'Returns' }, { label: 'Dispositions' }]}
      />
      <ReturnsNav />
      <Tabs label="Disposition" tabs={tabs} value={view} onChange={(v) => list.set({ view: v })} />
      <p className="wms-muted">{DISPOSITION_HINTS[view]}</p>
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="SKU, receipt, AWB or order"
        />
      </FilterBar>
      <ItemsTable
        data={data}
        loading={isFetching && !data}
        error={error}
        refetch={refetch}
        list={list}
      />
    </>
  );
}

function ItemsTable({
  data,
  loading,
  error,
  refetch,
  list,
}: {
  data: { data: ReturnItemRow[]; meta: { total: number } } | undefined;
  loading: boolean;
  error: { message?: string } | undefined;
  refetch: () => void;
  list: ReturnType<typeof useListParams>;
}): JSX.Element {
  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  return (
    <>
      <DataTable
        columns={itemColumns()}
        rows={data?.data}
        rowKey={(i) => i.id}
        loading={loading}
        sort={list.sort}
        onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
        emptyTitle="No graded items"
      />
      <Pagination
        page={list.page}
        pageSize={list.pageSize}
        total={data?.meta.total ?? 0}
        onChange={(page, page_size) => list.set({ page, page_size })}
      />
    </>
  );
}
