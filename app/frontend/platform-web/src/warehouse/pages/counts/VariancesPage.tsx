import { Link } from 'react-router-dom';
import type { VarianceRow } from '../../api/types';
import { useCountVariancesQuery } from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Tabs,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatPaise, formatQty, useListParams } from '../page-utils';
import { P9Status } from '../P9Kit';
import { formatPct } from '../p9-utils';
import { signed } from './counts-utils';
import { CountsNav, VarianceActions } from './CountsKit';

type View = 'pending_approval' | 'posted' | 'rejected';
const VIEWS: { value: View; label: string }[] = [
  { value: 'pending_approval', label: 'Pending approval' },
  { value: 'posted', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

/**
 * Variances (spec §7.7): count lines waiting for approval. Approval limits are by role and value;
 * nobody approves their own count. The server says per row whether this user can approve it.
 */
export function VariancesPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'counted_at:desc' });
  const canApprove = usePermission('wms.counts.approve');
  const view = (list.get('view') || 'pending_approval') as View;
  const { data, isFetching, error, refetch } = useCountVariancesQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    status: view,
  });
  const showValue = (data?.data ?? []).some((v) => v.varianceValuePaise !== undefined);

  const columns: Column<VarianceRow>[] = [
    {
      key: 'task',
      header: 'Task · bin',
      render: (v) => (
        <>
          <Link to={`/warehouse/counts/tasks/${v.taskId}`}>{v.taskNo}</Link>
          <div className="wms-muted">
            {v.binCode} · {v.locationCode}
          </div>
        </>
      ),
    },
    {
      key: 'sku',
      header: 'SKU',
      render: (v) => (
        <>
          {v.skuCode} <span className="wms-muted">{v.skuName}</span>
          {v.batchNo && <div className="wms-muted">Batch {v.batchNo}</div>}
        </>
      ),
    },
    {
      key: 'expected',
      header: 'Expected',
      numeric: true,
      render: (v) => formatQty(v.expectedQty),
    },
    { key: 'counted', header: 'Counted', numeric: true, render: (v) => formatQty(v.countedQty) },
    {
      key: 'variance',
      header: 'Variance',
      numeric: true,
      render: (v) => (
        <>
          {signed(v.varianceQty)}
          <div className="wms-muted">{formatPct(v.variancePct)}</div>
        </>
      ),
    },
    ...(showValue
      ? [
          {
            key: 'value',
            header: 'Value',
            numeric: true,
            render: (v: VarianceRow) => formatPaise(v.varianceValuePaise),
          },
        ]
      : []),
    {
      key: 'counted_at',
      header: 'Counted',
      sortable: true,
      render: (v) => (
        <>
          {formatDateTime(v.countedAt)}
          <div className="wms-muted">{v.countedByName ?? ''}</div>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (v) => (
        <>
          <P9Status status={v.status} />
          {v.approvalLevel && v.status === 'pending_approval' && (
            <div className="wms-muted">Needs {v.approvalLevel}</div>
          )}
          {v.approvedByName && <div className="wms-muted">by {v.approvedByName}</div>}
          {v.note && <div className="wms-muted">{v.note}</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (v) =>
        canApprove && v.status === 'pending_approval' ? (
          <VarianceActions
            taskId={v.taskId}
            lineId={v.id}
            label={`${v.taskNo} ${v.skuCode}`}
            canApprove={v.canApprove}
            refusal={v.refusal}
          />
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Variances"
        subtitle="Count differences waiting for approval. Approving posts a count adjustment."
        crumbs={[{ label: 'Counts' }, { label: 'Variances' }]}
      />
      <CountsNav />
      <Tabs
        label="Variance status"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Task, bin or SKU"
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(v) => v.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={view === 'pending_approval' ? 'No variances waiting' : 'No variances'}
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
