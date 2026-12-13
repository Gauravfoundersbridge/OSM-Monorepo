import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useCategoriesQuery,
  usePositionsQuery,
  useStockQuery,
  useZonesQuery,
} from '../../api/warehouseApi';
import type { PositionRow, StockRow } from '../../api/types';
import {
  Column,
  DataTable,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Skeleton,
  StatusBadge,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatPaise, formatQty, options, useListParams } from '../page-utils';
import { HoldDialog, HoldTarget, MoveDialog, MovePreset } from './OperationDialogs';
import { InventoryNav, StateBadge } from './InventoryKit';
import { STOCK_STATES } from './inventory-utils';

const FILTERS = [
  'q',
  'category',
  'zone_id',
  'state',
  'expiring_within',
  'batch_tracked',
  'zero_available',
  'negative_risk',
  'held',
  'abc',
];
const YES = [{ value: 'true', label: 'Yes' }];

/** Bin positions of one SKU at one location, with per-position actions. */
function Positions({
  row,
  onHold,
  onMove,
}: {
  row: StockRow;
  onHold: (t: HoldTarget) => void;
  onMove: (p: MovePreset) => void;
}): JSX.Element {
  const canHold = usePermission('wms.stock.hold');
  const canMove = usePermission('wms.stock.move');
  const { data, isFetching } = usePositionsQuery({
    location_id: row.locationId,
    sku_id: row.skuId,
    page_size: 200,
    sort: 'bin:asc',
  });
  if (isFetching && !data) return <Skeleton lines={2} />;
  const columns: Column<PositionRow>[] = [
    { key: 'bin', header: 'Bin', render: (p) => p.binCode ?? '— (location level)' },
    { key: 'zone', header: 'Zone', render: (p) => p.zoneCode ?? '—' },
    { key: 'batch', header: 'Batch', render: (p) => p.batchNo ?? '—' },
    {
      key: 'expiry',
      header: 'Expiry',
      render: (p) => (p.expiresOn ? <ExpiryBadge expiresOn={p.expiresOn} /> : '—'),
    },
    { key: 'state', header: 'State', render: (p) => <StateBadge state={p.state} /> },
    { key: 'qty', header: 'Qty', numeric: true, render: (p) => formatQty(p.qty) },
    {
      key: 'held',
      header: 'Hold',
      render: (p) => (p.held ? <StatusBadge status="held" tone="amber" label="Held" /> : ''),
    },
    {
      key: 'actions',
      header: '',
      render: (p) => (
        <span className="wms-row-actions">
          {canHold && !p.held && (
            <button
              type="button"
              className="wms-btn"
              onClick={() =>
                onHold({
                  locationId: p.locationId,
                  scopeKind: 'item',
                  scopeId: p.id,
                  label: `${p.skuCode} in ${p.binCode ?? p.locationCode}`,
                })
              }
            >
              Hold
            </button>
          )}
          {canMove && p.binId && p.locationKind === 'warehouse' && (
            <button
              type="button"
              className="wms-btn"
              onClick={() =>
                onMove({
                  locationId: p.locationId,
                  skuId: p.skuId,
                  skuLabel: p.skuCode,
                  batchId: p.batchId,
                  fromBinId: p.binId!,
                  fromBinLabel: p.binCode!,
                  state: p.state,
                  maxQty: p.qty,
                })
              }
            >
              Move
            </button>
          )}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      rows={data?.data}
      rowKey={(p) => p.id}
      emptyTitle="No bin positions"
    />
  );
}

/** Stock by SKU (P4-FE-01, spec §5.6): one row per SKU × location, expandable to positions. */
export function StockBySkuPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'sku:asc' });
  const { data, isFetching, error, refetch } = useStockQuery({
    ...list.query(FILTERS),
    location_id: locationId || undefined,
  });
  const categories = useCategoriesQuery();
  const zones = useZonesQuery(locationId, { skip: !locationId });
  const canHold = usePermission('wms.stock.hold');
  const canAdjust = usePermission('wms.stock.adjust');
  const canMove = usePermission('wms.stock.move');
  const [hold, setHold] = useState<HoldTarget | null>(null);
  const [move, setMove] = useState<MovePreset | null>(null);
  const active = FILTERS.filter((k) => list.get(k)).length;
  const showValue = data?.data.some((r) => r.valuePaise !== undefined) ?? false;

  const columns: Column<StockRow>[] = [
    {
      key: 'sku',
      header: 'SKU',
      sortable: true,
      render: (r) => (
        <span className="wms-sku-cell">
          {r.imageUrl && <img src={r.imageUrl} alt="" width={28} height={28} />}
          <span>
            <Link to={`/warehouse/catalogue/skus/${r.skuId}`}>{r.skuCode}</Link>
            <br />
            <span className="wms-muted">{r.skuName}</span>
          </span>
        </span>
      ),
    },
    { key: 'location', header: 'Location', render: (r) => r.locationCode },
    {
      key: 'on_hand',
      header: 'On hand',
      sortable: true,
      numeric: true,
      render: (r) => formatQty(r.onHand),
    },
    {
      key: 'available',
      header: 'Sellable',
      sortable: true,
      numeric: true,
      render: (r) => formatQty(r.sellableAvailable),
    },
    {
      key: 'reserved',
      header: 'Reserved',
      sortable: true,
      numeric: true,
      render: (r) => formatQty(r.reservedUnpinned + r.reservedPinned),
    },
    {
      key: 'atp',
      header: 'ATP',
      numeric: true,
      render: (r) =>
        r.negativeRisk ? (
          <StatusBadge status="risk" tone="red" label={`${formatQty(r.availableToPromise)} ⚠`} />
        ) : (
          formatQty(r.availableToPromise)
        ),
    },
    {
      key: 'qc',
      header: 'QC / recv',
      numeric: true,
      render: (r) => formatQty(r.qcHold + r.received),
    },
    { key: 'damaged', header: 'Damaged', numeric: true, render: (r) => formatQty(r.damaged) },
    { key: 'held', header: 'Held', numeric: true, render: (r) => formatQty(r.heldQty) },
    { key: 'bins', header: 'Bins', numeric: true, render: (r) => formatQty(r.binCount) },
    {
      key: 'expiry',
      header: 'Nearest expiry',
      render: (r) => (r.nearestExpiry ? <ExpiryBadge expiresOn={r.nearestExpiry} /> : '—'),
    },
    ...(showValue
      ? [
          {
            key: 'value',
            header: 'Value',
            numeric: true,
            render: (r: StockRow) => formatPaise(r.valuePaise),
          },
        ]
      : []),
    {
      key: 'last_movement',
      header: 'Last movement',
      sortable: true,
      render: (r) => formatDateTime(r.lastMovementAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => (
        <span className="wms-row-actions">
          {canAdjust && (
            <Link
              className="wms-btn"
              to={`/warehouse/inventory/adjustments/new?sku_id=${r.skuId}&location_id=${r.locationId}`}
            >
              Adjust
            </Link>
          )}
          {canHold && (
            <button
              type="button"
              className="wms-btn"
              onClick={() =>
                setHold({
                  locationId: r.locationId,
                  scopeKind: 'sku',
                  scopeId: r.skuId,
                  label: `${r.skuCode} at ${r.locationCode}`,
                })
              }
            >
              Hold
            </button>
          )}
          <Link
            className="wms-btn"
            to={`/warehouse/inventory/ledger?sku_id=${r.skuId}&location_id=${r.locationId}`}
          >
            Ledger
          </Link>
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Stock by SKU"
        subtitle="Sellable excludes held, blocked-bin, QC and expired stock. Expand a row for bin positions."
        crumbs={[{ label: 'Inventory' }, { label: 'Stock by SKU' }]}
        actions={
          canMove && locationId ? (
            <button type="button" className="wms-btn" onClick={() => setMove({ locationId })}>
              New move
            </button>
          ) : undefined
        }
      />
      <InventoryNav />
      <FilterBar
        activeCount={active}
        onClear={() => list.set(Object.fromEntries(FILTERS.map((k) => [k, ''])))}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="SKU code or name"
        />
        <Select
          label="Category"
          value={list.get('category')}
          placeholder="All"
          options={(categories.data ?? []).map((c) => ({ value: c.category, label: c.category }))}
          onChange={(e) => list.set({ category: e.target.value })}
        />
        {locationId && (
          <Select
            label="Zone"
            value={list.get('zone_id')}
            placeholder="All"
            options={(zones.data ?? []).map((z) => ({ value: z.id, label: z.code }))}
            onChange={(e) => list.set({ zone_id: e.target.value })}
          />
        )}
        <Select
          label="State"
          value={list.get('state')}
          placeholder="Any"
          options={options(STOCK_STATES)}
          onChange={(e) => list.set({ state: e.target.value })}
        />
        <Select
          label="Expiring within"
          value={list.get('expiring_within')}
          placeholder="Any"
          options={['30', '60', '90'].map((d) => ({ value: d, label: `${d} days` }))}
          onChange={(e) => list.set({ expiring_within: e.target.value })}
        />
        <Select
          label="Batch tracked"
          value={list.get('batch_tracked')}
          placeholder="Any"
          options={[...YES, { value: 'false', label: 'No' }]}
          onChange={(e) => list.set({ batch_tracked: e.target.value })}
        />
        <Select
          label="Zero sellable"
          value={list.get('zero_available')}
          placeholder="Any"
          options={YES}
          onChange={(e) => list.set({ zero_available: e.target.value })}
        />
        <Select
          label="Negative risk"
          value={list.get('negative_risk')}
          placeholder="Any"
          options={YES}
          onChange={(e) => list.set({ negative_risk: e.target.value })}
        />
        <Select
          label="On hold"
          value={list.get('held')}
          placeholder="Any"
          options={YES}
          onChange={(e) => list.set({ held: e.target.value })}
        />
        <Select
          label="ABC"
          value={list.get('abc')}
          placeholder="Any"
          options={['A', 'B', 'C'].map((v) => ({ value: v, label: v }))}
          onChange={(e) => list.set({ abc: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(r) => `${r.skuId}:${r.locationId}`}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No stock matches"
            renderExpanded={(r) => <Positions row={r} onHold={setHold} onMove={setMove} />}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      <HoldDialog target={hold} onClose={() => setHold(null)} />
      <MoveDialog preset={move} onClose={() => setMove(null)} />
    </>
  );
}
