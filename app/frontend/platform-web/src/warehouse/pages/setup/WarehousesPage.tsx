import { Link } from 'react-router-dom';
import { useWarehousesQuery } from '../../api/warehouseApi';
import type { Warehouse } from '../../api/types';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  PermissionGate,
  SearchInput,
  Select,
  StatusBadge,
  humanise,
} from '../../components';
import { formatQty, options, useListParams } from '../page-utils';
import { LOCATION_KINDS } from './setup-utils';

const FILTERS = ['kind', 'status', 'q'];

/** Warehouses & locations list (task.md P2-FE-01, spec §5.1). */
export function WarehousesPage(): JSX.Element {
  const list = useListParams({ sort: 'code:asc' });
  const { data, isFetching, error, refetch } = useWarehousesQuery(list.query(FILTERS));
  const active = FILTERS.filter((k) => list.get(k)).length;

  const columns: Column<Warehouse>[] = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      render: (w) => <Link to={`/warehouse/setup/locations/${w.id}`}>{w.code}</Link>,
    },
    { key: 'name', header: 'Name', sortable: true, render: (w) => w.name },
    { key: 'kind', header: 'Kind', sortable: true, render: (w) => humanise(w.subKind ?? w.kind) },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (w) => (
        <>
          <StatusBadge status={w.status} />{' '}
          {w.isDefaultShipFrom && (
            <StatusBadge status="default" tone="blue" label="Default ship-from" />
          )}
        </>
      ),
    },
    { key: 'zones', header: 'Zones', numeric: true, render: (w) => formatQty(w.zoneCount) },
    {
      key: 'bins',
      header: 'Bins (blocked)',
      numeric: true,
      render: (w) => `${formatQty(w.binCount)} (${formatQty(w.blockedBinCount)})`,
    },
    { key: 'skus', header: 'SKUs', numeric: true, render: (w) => formatQty(w.skuCount) },
    { key: 'onHand', header: 'On hand', numeric: true, render: (w) => formatQty(w.onHandQty) },
  ];

  return (
    <>
      <PageHeader
        title="Warehouses & locations"
        subtitle="Physical warehouses, marketplace FCs, job workers and in-transit locations."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Locations' }]}
        actions={
          <PermissionGate permission="wms.setup.manage">
            <Link className="wms-btn primary" to="/warehouse/setup/locations/new">
              New location
            </Link>
          </PermissionGate>
        }
      />
      <FilterBar activeCount={active} onClear={() => list.set({ kind: '', status: '', q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Code or name"
        />
        <Select
          label="Kind"
          value={list.get('kind')}
          placeholder="All kinds"
          options={options(LOCATION_KINDS)}
          onChange={(e) => list.set({ kind: e.target.value })}
        />
        <Select
          label="Status"
          value={list.get('status')}
          placeholder="Any status"
          options={options(['active', 'closed'])}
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
            rowKey={(w) => w.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No locations match"
            emptyHint="Create the first warehouse to start setting up zones and bins."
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
