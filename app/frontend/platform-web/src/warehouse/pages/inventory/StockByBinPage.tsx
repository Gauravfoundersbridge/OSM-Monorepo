import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStockByBinQuery, useZonesQuery } from '../../api/warehouseApi';
import type { StockBinRow } from '../../api/types';
import {
  CapacityBar,
  Column,
  DataTable,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  humanise,
  usePermission,
} from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatDateTime, formatQty, options, useListParams } from '../page-utils';
import { HoldDialog, HoldTarget, MoveDialog, MovePreset } from './OperationDialogs';
import { DocStatus, InventoryNav, StateBadge } from './InventoryKit';

const FILTERS = ['q', 'zone_id', 'status', 'has_stock', 'min_utilisation'];

function Contents({
  bin,
  onMove,
}: {
  bin: StockBinRow;
  onMove: (p: MovePreset) => void;
}): JSX.Element {
  const canMove = usePermission('wms.stock.move');
  if (bin.contents.length === 0) return <p className="wms-muted">Empty bin.</p>;
  return (
    <table className="wms-table">
      <thead>
        <tr>
          <th>SKU</th>
          <th>Batch</th>
          <th>Expiry</th>
          <th>State</th>
          <th className="num">Qty</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {bin.contents.map((c) => (
          <tr key={c.id}>
            <td>
              {c.skuCode} <span className="wms-muted">{c.skuName}</span>
            </td>
            <td>{c.batchNo ?? '—'}</td>
            <td>{c.expiresOn ? <ExpiryBadge expiresOn={c.expiresOn} /> : '—'}</td>
            <td>
              <StateBadge state={c.state} />{' '}
              {c.held && <StatusBadge status="held" tone="amber" label="Held" />}
            </td>
            <td className="num">{formatQty(c.qty)}</td>
            <td>
              {canMove && (
                <button
                  type="button"
                  className="wms-btn"
                  onClick={() =>
                    onMove({
                      locationId: bin.locationId,
                      skuId: c.skuId,
                      skuLabel: c.skuCode,
                      batchId: c.batchId,
                      fromBinId: bin.id,
                      fromBinLabel: bin.code,
                      state: c.state,
                      maxQty: c.qty,
                    })
                  }
                >
                  Move
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StockByBin({ locationId }: { locationId: string }): JSX.Element {
  const list = useListParams({ sort: 'bin:asc' });
  const { data, isFetching, error, refetch } = useStockByBinQuery({
    ...list.query(FILTERS),
    location_id: locationId,
  });
  const zones = useZonesQuery(locationId);
  const canHold = usePermission('wms.stock.hold');
  const [hold, setHold] = useState<HoldTarget | null>(null);
  const [move, setMove] = useState<MovePreset | null>(null);
  const active = FILTERS.filter((k) => list.get(k)).length;

  const columns: Column<StockBinRow>[] = [
    {
      key: 'bin',
      header: 'Bin',
      sortable: true,
      render: (b) => <Link to={`/warehouse/setup/bins/${b.id}`}>{b.code}</Link>,
    },
    {
      key: 'zone',
      header: 'Zone',
      sortable: true,
      render: (b) => `${b.zoneCode} (${humanise(b.zoneKind)})`,
    },
    { key: 'type', header: 'Type', render: (b) => b.binTypeCode },
    {
      key: 'utilisation',
      header: 'Utilisation',
      sortable: true,
      render: (b) => <CapacityBar used={b.utilisationPct ?? 0} capacity={100} />,
    },
    {
      key: 'contents',
      header: 'Contents',
      render: (b) =>
        b.contents.length === 0
          ? '—'
          : `${new Set(b.contents.map((c) => c.skuId)).size} SKU · ${formatQty(
              b.contents.reduce((n, c) => n + c.qty, 0),
            )} units`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (b) => (
        <>
          <DocStatus status={b.status} />{' '}
          {b.binHeld && <StatusBadge status="held" tone="amber" label="Held" />}
        </>
      ),
    },
    {
      key: 'last_counted',
      header: 'Last counted',
      sortable: true,
      render: (b) => formatDateTime(b.lastCountedAt),
    },
    {
      key: 'actions',
      header: '',
      render: (b) =>
        canHold && !b.binHeld && b.contents.length > 0 ? (
          <button
            type="button"
            className="wms-btn"
            onClick={() =>
              setHold({ locationId, scopeKind: 'bin', scopeId: b.id, label: `bin ${b.code}` })
            }
          >
            Hold bin
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <FilterBar
        activeCount={active}
        onClear={() => list.set(Object.fromEntries(FILTERS.map((k) => [k, ''])))}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Bin code or SKU in it"
        />
        <Select
          label="Zone"
          value={list.get('zone_id')}
          placeholder="All"
          options={(zones.data ?? []).map((z) => ({ value: z.id, label: z.code }))}
          onChange={(e) => list.set({ zone_id: e.target.value })}
        />
        <Select
          label="Status"
          value={list.get('status')}
          placeholder="Any"
          options={options(['active', 'blocked', 'full'])}
          onChange={(e) => list.set({ status: e.target.value })}
        />
        <Select
          label="Bins"
          value={list.get('has_stock')}
          placeholder="With stock"
          options={[{ value: 'false', label: 'All bins' }]}
          onChange={(e) => list.set({ has_stock: e.target.value })}
        />
        <Select
          label="Utilisation ≥"
          value={list.get('min_utilisation')}
          placeholder="Any"
          options={['50', '80', '100'].map((v) => ({ value: v, label: `${v}%` }))}
          onChange={(e) => list.set({ min_utilisation: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(b) => b.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No bins match"
            renderExpanded={(b) => <Contents bin={b} onMove={setMove} />}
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

/** Stock by bin (P4-FE-02, spec §5.7). */
export function StockByBinPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Stock by bin"
        subtitle="What is in each bin, how full it is and when it was last counted."
        crumbs={[{ label: 'Inventory' }, { label: 'Stock by bin' }]}
      />
      <InventoryNav />
      <RequireLocation>{(locationId) => <StockByBin locationId={locationId} />}</RequireLocation>
    </>
  );
}
