import { Link } from 'react-router-dom';
import { useCategoriesQuery, useSkusQuery } from '../../api/warehouseApi';
import type { SkuRow } from '../../api/types';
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
import {
  ITEM_CLASSES,
  formatPaise,
  formatQty,
  options,
  skuFlags,
  useListParams,
} from '../page-utils';

const FILTERS = [
  'category',
  'item_class',
  'batch_tracked',
  'expiry_tracked',
  'bundle',
  'abc',
  'status',
  'q',
];
const YES_NO = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

/** SKU catalogue list (task.md P2-FE-05). Search matches code, name or an exact barcode. */
export function SkusPage(): JSX.Element {
  const list = useListParams({ sort: 'code:asc' });
  const { data, isFetching, error, refetch } = useSkusQuery(list.query(FILTERS));
  const categories = useCategoriesQuery();
  const active = FILTERS.filter((k) => list.get(k)).length;
  const showCost = data?.data.some((s) => s.standardCostPaise !== undefined) ?? false;

  const columns: Column<SkuRow>[] = [
    {
      key: 'code',
      header: 'SKU',
      sortable: true,
      render: (s) => <Link to={`/warehouse/catalogue/skus/${s.id}`}>{s.code}</Link>,
    },
    { key: 'name', header: 'Name', sortable: true, render: (s) => s.name },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      render: (s) => [s.category, s.subCategory].filter(Boolean).join(' › '),
    },
    { key: 'class', header: 'Item class', render: (s) => humanise(s.itemClass) },
    {
      key: 'flags',
      header: 'Tracking',
      render: (s) =>
        skuFlags(s).map((f) => (
          <span key={f}>
            <StatusBadge status={f} tone="blue" label={f} />{' '}
          </span>
        )),
    },
    { key: 'abc', header: 'ABC', render: (s) => s.abcClass ?? '—' },
    { key: 'mrp', header: 'MRP', numeric: true, render: (s) => formatPaise(s.mrpPaise) },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Std cost',
            numeric: true,
            render: (s: SkuRow) => formatPaise(s.standardCostPaise),
          },
        ]
      : []),
    {
      key: 'on_hand',
      header: 'On hand',
      sortable: true,
      numeric: true,
      render: (s) => formatQty(s.onHandQty),
    },
    {
      key: 'available',
      header: 'Available',
      sortable: true,
      numeric: true,
      render: (s) => formatQty(s.availableQty),
    },
    { key: 'reserved', header: 'Reserved', numeric: true, render: (s) => formatQty(s.reservedQty) },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <StatusBadge status={s.status} tone={s.status === 'active' ? 'green' : 'grey'} />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="SKU catalogue"
        subtitle="Every product in the warehouse: category, tracking flags, barcodes and stock across locations."
        crumbs={[{ label: 'Catalogue' }, { label: 'SKUs' }]}
        actions={
          <PermissionGate permission="wms.setup.manage">
            <Link className="wms-btn" to="/warehouse/catalogue/skus/import">
              Import CSV
            </Link>{' '}
            <Link className="wms-btn primary" to="/warehouse/catalogue/skus/new">
              + New SKU
            </Link>
          </PermissionGate>
        }
      />
      <FilterBar
        activeCount={active}
        onClear={() => list.set(Object.fromEntries(FILTERS.map((k) => [k, ''])))}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Code, name or barcode"
        />
        <Select
          label="Category"
          value={list.get('category')}
          placeholder="All categories"
          options={(categories.data ?? []).map((c) => ({
            value: c.category,
            label: `${c.category} (${c.count})`,
          }))}
          onChange={(e) => list.set({ category: e.target.value })}
        />
        <Select
          label="Item class"
          value={list.get('item_class')}
          placeholder="Any"
          options={options(ITEM_CLASSES)}
          onChange={(e) => list.set({ item_class: e.target.value })}
        />
        <Select
          label="Batch tracked"
          value={list.get('batch_tracked')}
          placeholder="Any"
          options={YES_NO}
          onChange={(e) => list.set({ batch_tracked: e.target.value })}
        />
        <Select
          label="Expiry tracked"
          value={list.get('expiry_tracked')}
          placeholder="Any"
          options={YES_NO}
          onChange={(e) => list.set({ expiry_tracked: e.target.value })}
        />
        <Select
          label="Bundle"
          value={list.get('bundle')}
          placeholder="Any"
          options={YES_NO}
          onChange={(e) => list.set({ bundle: e.target.value })}
        />
        <Select
          label="ABC"
          value={list.get('abc')}
          placeholder="Any"
          options={['A', 'B', 'C'].map((v) => ({ value: v, label: v }))}
          onChange={(e) => list.set({ abc: e.target.value })}
        />
        <Select
          label="Status"
          value={list.get('status')}
          placeholder="Any"
          options={options(['active', 'inactive'])}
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
            rowKey={(s) => s.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No SKUs match"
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
