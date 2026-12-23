import { Link } from 'react-router-dom';
import type { DispatchLogRow } from '../../api/types';
import { openStoredFile, useDispatchLogQuery } from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  DateInput,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  StatusBadge,
  TextInput,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { OutboundNav } from './OutboundKit';

const FILTERS = ['q', 'courier_account_id', 'from', 'to'];

/** Dispatch log (spec §7.5, task.md P8-FE-01): every signed-off manifest, by courier and date. */
export function DispatchLogPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams();
  const { data, isFetching, error, refetch } = useDispatchLogQuery({
    ...list.query(FILTERS),
    location_id: locationId || undefined,
  });

  const columns: Column<DispatchLogRow>[] = [
    {
      key: 'manifest',
      header: 'Manifest',
      render: (r) => (
        <>
          <Link to={`/warehouse/outbound/manifests/${r.manifestId}`}>{r.manifestNo}</Link>
          <div className="wms-muted">{r.locationCode}</div>
        </>
      ),
    },
    { key: 'courier', header: 'Courier', render: (r) => r.courierAccountId },
    {
      key: 'counts',
      header: 'Packages · orders · units',
      numeric: true,
      render: (r) =>
        `${formatQty(r.packageCount)} · ${formatQty(r.orderCount)} · ${formatQty(r.units)}`,
    },
    { key: 'dispatched_at', header: 'Dispatched', render: (r) => formatDateTime(r.dispatchedAt) },
    {
      key: 'rep',
      header: 'Courier rep · vehicle',
      render: (r) => (
        <>
          {r.courierRepName ?? '—'}
          <div className="wms-muted">{r.vehicleNo ?? 'No vehicle number'}</div>
        </>
      ),
    },
    {
      key: 'signature',
      header: 'Signature',
      render: (r) =>
        r.signatureFileId ? (
          <button
            type="button"
            className="wms-link"
            onClick={() => void openStoredFile(r.signatureFileId!)}
          >
            View
          </button>
        ) : (
          '—'
        ),
    },
    {
      key: 'exceptions',
      header: 'Exceptions',
      render: (r) =>
        r.exceptionCount ? (
          <>
            <StatusBadge status="exceptions" tone="orange" label={`${r.exceptionCount} accepted`} />
            {r.exceptionsAcceptedByName && (
              <div className="wms-muted">by {r.exceptionsAcceptedByName}</div>
            )}
          </>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Dispatch log"
        subtitle="Manifests handed over to couriers, with the representative’s signature."
        crumbs={[{ label: 'Outbound' }, { label: 'Dispatch log' }]}
      />
      <OutboundNav />
      <FilterBar
        activeCount={FILTERS.filter((k) => list.get(k)).length}
        onClear={() => list.set({ q: '', courier_account_id: '', from: '', to: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Manifest number"
        />
        <TextInput
          label="Courier"
          value={list.get('courier_account_id')}
          placeholder="Courier account"
          onChange={(e) => list.set({ courier_account_id: e.target.value })}
        />
        <DateInput
          label="From"
          value={list.get('from')}
          onChange={(e) => list.set({ from: e.target.value })}
        />
        <DateInput
          label="To"
          value={list.get('to')}
          onChange={(e) => list.set({ to: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(r) => r.manifestId}
            loading={isFetching && !data}
            emptyTitle="No dispatches"
            emptyHint="A manifest appears here once the courier signs for it."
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
