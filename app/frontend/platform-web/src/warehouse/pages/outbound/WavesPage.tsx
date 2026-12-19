import { Link } from 'react-router-dom';
import type { WaveRow, WaveStatus } from '../../api/types';
import { useWavesQuery } from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Tabs,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { OutboundNav, OutboundStatus } from './OutboundKit';

type View = 'all' | WaveStatus;
const VIEWS: { value: View; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'released', label: 'Released' },
  { value: 'picking', label: 'Picking' },
  { value: 'picked', label: 'Picked' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** Waves (spec §7.2): drafts to release, released waves and their picking progress. */
export function WavesPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const canManage = usePermission('wms.waves.manage');
  const view = (list.get('view') || 'all') as View;
  const { data, isFetching, error, refetch } = useWavesQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    status: view === 'all' ? undefined : view,
  });

  const columns: Column<WaveRow>[] = [
    {
      key: 'wave_no',
      header: 'Wave',
      sortable: true,
      render: (w) => (
        <>
          <Link to={`/warehouse/outbound/waves/${w.id}`}>{w.waveNo}</Link>
          <div className="wms-muted">{w.ruleName ?? 'Ad-hoc criteria'}</div>
        </>
      ),
    },
    { key: 'kind', header: 'Kind', render: (w) => humanise(w.kind) },
    {
      key: 'size',
      header: 'Orders · lines · units',
      numeric: true,
      render: (w) => (
        <>
          {formatQty(w.orderCount)}{' '}
          <span className="wms-muted">
            · {formatQty(w.lineCount)} · {formatQty(w.unitCount)}
          </span>
        </>
      ),
    },
    {
      key: 'picklists',
      header: 'Pick lists',
      numeric: true,
      render: (w) => (w.status === 'draft' ? '—' : formatQty(w.picklistCount)),
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      render: (w) => (
        <>
          {formatDateTime(w.createdAt)}
          <div className="wms-muted">{w.createdByName ?? '—'}</div>
        </>
      ),
    },
    {
      key: 'released',
      header: 'Released',
      render: (w) =>
        w.releasedAt ? (
          <>
            {formatDateTime(w.releasedAt)}
            <div className="wms-muted">{w.releasedByName ?? '—'}</div>
          </>
        ) : (
          '—'
        ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (w) => (
        <>
          <OutboundStatus status={w.status} />
          {w.cancelledReason && <div className="wms-muted">{w.cancelledReason}</div>}
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Waves"
        subtitle="Plan a wave from rules, preview it, then release it to create the pick lists."
        crumbs={[{ label: 'Outbound' }, { label: 'Waves' }]}
        actions={
          canManage && (
            <Link className="wms-btn primary" to="/warehouse/outbound/waves/new">
              Plan wave
            </Link>
          )
        }
      />
      <OutboundNav />
      <Tabs label="Wave status" tabs={VIEWS} value={view} onChange={(v) => list.set({ view: v })} />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Wave number"
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(w) => w.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No waves"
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
