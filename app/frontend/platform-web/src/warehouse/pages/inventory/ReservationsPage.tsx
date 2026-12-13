import { useState } from 'react';
import { useReleaseReservationMutation, useReservationsQuery } from '../../api/warehouseApi';
import type { ReservationRow } from '../../api/types';
import {
  Column,
  ConfirmDialog,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatQty, options, useListParams } from '../page-utils';
import { DocStatus, InventoryNav } from './InventoryKit';
import { useResultToast } from './inventory-utils';

const RELEASE_REASONS = [
  { code: 'order_cancelled', label: 'Order cancelled' },
  { code: 'stuck_reservation', label: 'Stuck reservation' },
  { code: 'reallocated', label: 'Re-allocated to another location' },
];

/** Reservations (P4-FE-04): who holds sellable stock; supervisors can release stuck ones. */
export function ReservationsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams();
  const status = list.get('status') || 'active';
  const { data, isFetching, error, refetch } = useReservationsQuery({
    ...list.query(['owner_id', 'sku_id']),
    status,
    location_id: locationId || undefined,
  });
  const canRelease = usePermission('wms.stock.adjust');
  const [release, { isLoading }] = useReleaseReservationMutation();
  const report = useResultToast();
  const [target, setTarget] = useState<ReservationRow | null>(null);

  const columns: Column<ReservationRow>[] = [
    {
      key: 'owner',
      header: 'Owner',
      render: (r) => (
        <>
          {humanise(r.ownerKind)} <strong>{r.ownerId}</strong>
        </>
      ),
    },
    {
      key: 'sku',
      header: 'SKU',
      render: (r) => (
        <>
          {r.skuCode} <span className="wms-muted">{r.skuName}</span>
        </>
      ),
    },
    { key: 'location', header: 'Location', render: (r) => r.locationCode },
    {
      key: 'pin',
      header: 'Pinned to',
      render: (r) =>
        r.binCode || r.batchNo ? [r.binCode, r.batchNo].filter(Boolean).join(' · ') : 'Unpinned',
    },
    { key: 'qty', header: 'Qty', numeric: true, render: (r) => formatQty(r.qty) },
    { key: 'picked', header: 'Picked', numeric: true, render: (r) => formatQty(r.pickedQty) },
    { key: 'status', header: 'Status', render: (r) => <DocStatus status={r.status} /> },
    { key: 'created', header: 'Created', render: (r) => formatDateTime(r.createdAt) },
    { key: 'expires', header: 'Expires', render: (r) => formatDateTime(r.expiresAt) },
    {
      key: 'actions',
      header: '',
      render: (r) =>
        canRelease && r.status === 'active' ? (
          <button type="button" className="wms-btn" onClick={() => setTarget(r)}>
            Release
          </button>
        ) : r.releaseReason ? (
          <span className="wms-muted">{humanise(r.releaseReason)}</span>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Reservations"
        subtitle="Stock promised to orders, transfers and kitting. Unpinned claims count against sellable until picked."
        crumbs={[{ label: 'Inventory' }, { label: 'Reservations' }]}
      />
      <InventoryNav />
      <FilterBar
        activeCount={['owner_id'].filter((k) => list.get(k)).length + (list.get('status') ? 1 : 0)}
        onClear={() => list.set({ owner_id: '', status: '' })}
      >
        <SearchInput
          value={list.get('owner_id')}
          onSearch={(owner_id) => list.set({ owner_id })}
          placeholder="Order / owner id"
        />
        <Select
          label="Status"
          value={status}
          options={options(['active', 'picked', 'released', 'expired', 'consumed'])}
          onChange={(e) => list.set({ status: e.target.value })}
        />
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
            emptyTitle="No reservations"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      <ConfirmDialog
        open={target !== null}
        title="Release reservation"
        message={
          target
            ? `Release ${formatQty(target.qty - target.pickedQty)} × ${target.skuCode} held for ${target.ownerId}? The stock becomes sellable again.`
            : ''
        }
        confirmLabel="Release"
        danger
        reasons={RELEASE_REASONS}
        onConfirm={async (reason) => {
          if (!target || !reason || isLoading) return;
          report(await release({ id: target.id, reason }), 'Reservation released');
          setTarget(null);
        }}
        onCancel={() => setTarget(null)}
      />
    </>
  );
}
