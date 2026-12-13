import { Link } from 'react-router-dom';
import { useAdjustmentsQuery } from '../../api/warehouseApi';
import type { AdjustmentRow } from '../../api/types';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  Tabs,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatPaise, formatQty, options, useListParams } from '../page-utils';
import { DocStatus, InventoryNav } from './InventoryKit';
import { ADJUSTMENT_KINDS } from './inventory-utils';

type View = 'all' | 'inbox' | 'draft' | 'pending_approval' | 'approved' | 'posted';

/** Adjustments list with the approval inbox (P4-FE-05, spec §7.4). */
export function AdjustmentsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const canApprove = usePermission('wms.stock.approve_adjustment');
  const canAdjust = usePermission('wms.stock.adjust');
  const view = (list.get('view') || (canApprove ? 'inbox' : 'all')) as View;
  const { data, isFetching, error, refetch } = useAdjustmentsQuery({
    ...list.query(['kind', 'q']),
    location_id: locationId || undefined,
    inbox: view === 'inbox' ? 'true' : undefined,
    status: ['draft', 'pending_approval', 'approved', 'posted'].includes(view) ? view : undefined,
  });
  const showValue = data?.data.some((a) => a.totalValuePaise !== undefined) ?? false;

  const tabs: { value: View; label: string }[] = [
    ...(canApprove ? [{ value: 'inbox' as View, label: 'Waiting for me' }] : []),
    { value: 'draft', label: 'Drafts' },
    { value: 'pending_approval', label: 'Pending approval' },
    { value: 'approved', label: 'Ready to post' },
    { value: 'posted', label: 'Posted' },
    { value: 'all', label: 'All' },
  ];

  const columns: Column<AdjustmentRow>[] = [
    {
      key: 'number',
      header: 'Adjustment',
      sortable: true,
      render: (a) => <Link to={`/warehouse/inventory/adjustments/${a.id}`}>{a.adjustmentNo}</Link>,
    },
    {
      key: 'kind',
      header: 'Kind',
      render: (a) => (
        <>
          {humanise(a.kind)}
          {a.sourceKind === 'batch_sweep' && (
            <>
              {' '}
              <StatusBadge status="sweep" tone="blue" label="Expiry / recall sweep" />
            </>
          )}
        </>
      ),
    },
    { key: 'reason', header: 'Reason', render: (a) => a.reasonLabel ?? humanise(a.reasonCode) },
    { key: 'location', header: 'Location', render: (a) => a.locationCode },
    { key: 'lines', header: 'Lines', numeric: true, render: (a) => formatQty(a.lineCount) },
    {
      key: 'net',
      header: 'Net qty',
      numeric: true,
      render: (a) => (a.netQty > 0 ? `+${formatQty(a.netQty)}` : formatQty(a.netQty)),
    },
    ...(showValue
      ? [
          {
            key: 'value',
            header: 'Value',
            sortable: true,
            numeric: true,
            render: (a: AdjustmentRow) => formatPaise(a.totalValuePaise),
          },
        ]
      : []),
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (a) => (
        <>
          <DocStatus status={a.status} />
          {a.status === 'pending_approval' && (
            <div className="wms-muted">Needs {humanise(a.requiredLevel)}</div>
          )}
        </>
      ),
    },
    {
      key: 'created_at',
      header: 'Raised',
      sortable: true,
      render: (a) => (
        <>
          {formatDateTime(a.createdAt)}
          <div className="wms-muted">{a.createdByName ?? 'System'}</div>
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Adjustments"
        subtitle="Count corrections, damage, found stock and write-offs. Large losses need Manager or Owner approval; nobody approves their own."
        crumbs={[{ label: 'Inventory' }, { label: 'Adjustments' }]}
        actions={
          canAdjust ? (
            <Link className="wms-btn primary" to="/warehouse/inventory/adjustments/new">
              New adjustment
            </Link>
          ) : undefined
        }
      />
      <InventoryNav />
      <Tabs
        label="Adjustment view"
        tabs={tabs}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar
        activeCount={['kind', 'q'].filter((k) => list.get(k)).length}
        onClear={() => list.set({ kind: '', q: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Adjustment no."
        />
        <Select
          label="Kind"
          value={list.get('kind')}
          placeholder="Any"
          options={options(ADJUSTMENT_KINDS)}
          onChange={(e) => list.set({ kind: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(a) => a.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={
              view === 'inbox' ? 'Nothing is waiting for your approval' : 'No adjustments'
            }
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
