import { Link } from 'react-router-dom';
import type { CountTask } from '../../api/types';
import { useCountAccuracyQuery, useCountTasksQuery } from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  DateInput,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Skeleton,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { P9Status } from '../P9Kit';
import { AccuracyPanel } from './CountPlanDetailPage';
import { CountsNav } from './CountsKit';

/** Count history: completed counts and the accuracy KPIs for a date range (default 30 days). */
export function CountHistoryPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'completed_at:desc' });
  const from = list.get('from');
  const to = list.get('to');
  const accuracy = useCountAccuracyQuery({
    location_id: locationId || undefined,
    from: from || undefined,
    to: to || undefined,
  });
  const { data, isFetching, error, refetch } = useCountTasksQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    status: 'completed',
  });

  const columns: Column<CountTask>[] = [
    {
      key: 'task_no',
      header: 'Task',
      render: (t) => <Link to={`/warehouse/counts/tasks/${t.id}`}>{t.taskNo}</Link>,
    },
    {
      key: 'bin',
      header: 'Bin',
      render: (t) => (
        <>
          {t.binCode}
          <div className="wms-muted">{t.zoneCode}</div>
        </>
      ),
    },
    { key: 'plan', header: 'Plan', render: (t) => t.planName ?? '—' },
    { key: 'counter', header: 'Counted by', render: (t) => t.countedByName ?? '—' },
    {
      key: 'result',
      header: 'Result',
      render: (t) =>
        t.zeroVariance ? (
          <P9Status status="match" label="No variance" />
        ) : (
          <P9Status status="recount" label={`${formatQty(t.varianceLines)} variance(s)`} />
        ),
    },
    {
      key: 'completed_at',
      header: 'Completed',
      sortable: true,
      render: (t) => formatDateTime(t.completedAt),
    },
  ];

  return (
    <>
      <PageHeader
        title="Count history"
        subtitle="Completed counts and inventory accuracy (bins with zero variance ÷ bins counted)."
        crumbs={[{ label: 'Counts' }, { label: 'Count history' }]}
      />
      <CountsNav />
      <FilterBar
        activeCount={(from ? 1 : 0) + (to ? 1 : 0) + (list.get('q') ? 1 : 0)}
        onClear={() => list.set({ from: '', to: '', q: '' })}
      >
        <DateInput label="From" value={from} onChange={(e) => list.set({ from: e.target.value })} />
        <DateInput label="To" value={to} onChange={(e) => list.set({ to: e.target.value })} />
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Task or bin"
        />
      </FilterBar>
      {accuracy.error ? (
        <ErrorState
          message={accuracy.error.message ?? 'Request failed'}
          onRetry={() => accuracy.refetch()}
        />
      ) : accuracy.data ? (
        <AccuracyPanel accuracy={accuracy.data} />
      ) : (
        <Skeleton lines={3} />
      )}
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(t) => t.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No completed counts"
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
