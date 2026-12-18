import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PackageDetail, PackQueueRow, PutBackOrder, WeightFlag } from '../../api/types';
import {
  useClearWeightFlagMutation,
  usePackQueueQuery,
  useUnpackQueueQuery,
  useWeightFlagsQuery,
} from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  KpiCard,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  Tabs,
  TextInput,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { formatGrams, packageOf } from './outbound-utils';
import { OutboundNav, OutboundStatus, PackageStatusBadge } from './OutboundKit';
import { PutBackDialog, UnpackDialog } from './PackDialogs';

type View = 'queue' | 'unpack' | 'weights';

const VIEWS: { value: View; label: string }[] = [
  { value: 'queue', label: 'To pack' },
  { value: 'unpack', label: 'Unpack & put-back' },
  { value: 'weights', label: 'Weight flags' },
];

const STATUS_OPTIONS = [
  { value: 'picked', label: 'Picked, not started' },
  { value: 'packing', label: 'Packing' },
];

/**
 * Pack queue (spec §7.4, task.md P8-FE-01): picked orders waiting for the packing desk, the
 * unpack work OMS cancellations create, and SKUs whose weights were flagged by overrides.
 * A row opens the pack station for that order.
 */
export function PackQueuePage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'cutoff_at:asc' });
  const view = (list.get('view') || 'queue') as View;

  return (
    <>
      <PageHeader
        title="Pack queue"
        subtitle="Picked orders waiting to be packed. Open an order to pack it at the desk: scan every unit, weigh, photograph, label and close."
        crumbs={[{ label: 'Outbound' }, { label: 'Pack queue' }]}
      />
      <OutboundNav />
      <Tabs
        label="Pack queue view"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v === 'queue' ? '' : v, q: '', status: '' })}
      />
      {view === 'queue' && <QueueView locationId={locationId} />}
      {view === 'unpack' && <UnpackView locationId={locationId} />}
      {view === 'weights' && <WeightFlagsView locationId={locationId} />}
    </>
  );
}

const FILTERS = ['q', 'status', 'courier_account_id'];

function QueueView({ locationId }: { locationId: string }): JSX.Element {
  const list = useListParams({ sort: 'cutoff_at:asc' });
  const { data, isFetching, error, refetch } = usePackQueueQuery({
    ...list.query(FILTERS),
    location_id: locationId || undefined,
  });
  const summary = data?.summary;
  const activeFilters = FILTERS.filter((k) => list.get(k)).length;

  const columns: Column<PackQueueRow>[] = [
    {
      key: 'order_id',
      header: 'Order',
      sortable: true,
      render: (o) => (
        <>
          <Link to={`/warehouse/outbound/pack/${encodeURIComponent(o.orderId)}`}>
            {o.orderNo ?? o.orderId}
          </Link>
          {o.orderNo && <div className="wms-muted">{o.orderId}</div>}
          {o.flagReason && (
            <div>
              <StatusBadge status="flagged" tone="red" label={o.flagReason} />
            </div>
          )}
        </>
      ),
    },
    {
      key: 'courier',
      header: 'Courier · channel',
      render: (o) => (
        <>
          {o.courierAccountId ?? 'No courier'}
          <div className="wms-muted">{o.channelId ?? '—'}</div>
        </>
      ),
    },
    {
      key: 'cutoff_at',
      header: 'Cut-off',
      sortable: true,
      render: (o) => (
        <>
          {formatDateTime(o.cutoffAt)}
          {o.cutoffMissed && (
            <div>
              <StatusBadge status="missed" tone="red" label="Cut-off passed" />
            </div>
          )}
          {o.priority > 0 && (
            <div>
              <StatusBadge status="priority" tone="orange" label="Priority" />
            </div>
          )}
        </>
      ),
    },
    {
      key: 'totes',
      header: 'Totes · wave',
      render: (o) => (
        <>
          {o.toteCodes.length ? o.toteCodes.join(', ') : '—'}
          {o.waveId && (
            <div className="wms-muted">
              <Link to={`/warehouse/outbound/waves/${o.waveId}`}>{o.waveNo}</Link>
            </div>
          )}
        </>
      ),
    },
    {
      key: 'units',
      header: 'Packed / picked',
      numeric: true,
      render: (o) => (
        <>
          {formatQty(o.unitsPacked)} / {formatQty(o.unitsPicked)}
          <div className="wms-muted">
            {formatQty(o.lineCount)} line(s){o.hasBundle ? ' · bundle' : ''}
          </div>
        </>
      ),
    },
    {
      key: 'packages',
      header: 'Boxes',
      numeric: true,
      render: (o) => formatQty(o.packageCount),
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => <OutboundStatus status={o.status} />,
    },
    {
      key: 'open',
      header: '',
      render: (o) => (
        <Link
          className="wms-btn small"
          to={`/warehouse/outbound/pack/${encodeURIComponent(o.orderId)}`}
        >
          {o.status === 'packing' ? 'Continue' : 'Pack'}
        </Link>
      ),
    },
  ];

  return (
    <>
      {summary && (
        <div className="wms-grid">
          <KpiCard label="Orders to pack" value={formatQty(summary.orders)} />
          <KpiCard label="Units to pack" value={formatQty(summary.units)} />
          <KpiCard label="Being packed" value={formatQty(summary.packing)} />
          <KpiCard label="Cut-off passed" value={formatQty(summary.pastCutoff)} />
        </div>
      )}
      <FilterBar
        activeCount={activeFilters}
        onClear={() => list.set({ q: '', status: '', courier_account_id: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Order id, number or tote"
        />
        <Select
          label="Status"
          value={list.get('status')}
          placeholder="Picked and packing"
          options={STATUS_OPTIONS}
          onChange={(e) => list.set({ status: e.target.value })}
        />
        <TextInput
          label="Courier"
          value={list.get('courier_account_id')}
          placeholder="Courier account"
          onChange={(e) => list.set({ courier_account_id: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(o) => o.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="Nothing to pack"
            emptyHint="Orders arrive here when their pick lists are complete."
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

function UnpackView({ locationId }: { locationId: string }): JSX.Element {
  const canUnpack = usePermission('wms.packing.unpack');
  const { data, isFetching, error, refetch } = useUnpackQueueQuery(locationId || undefined);
  const [unpacking, setUnpacking] = useState<PackageDetail | null>(null);
  const [puttingBack, setPuttingBack] = useState<PutBackOrder | null>(null);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;

  const packageColumns: Column<PackageDetail>[] = [
    {
      key: 'ref',
      header: 'Package',
      render: (p) => (
        <>
          <strong>{p.ref}</strong>
          <div className="wms-muted">{packageOf(p)}</div>
        </>
      ),
    },
    { key: 'order', header: 'Order', render: (p) => p.orderNo ?? p.orderId },
    {
      key: 'items',
      header: 'Contents',
      render: (p) =>
        p.items.length
          ? p.items
              .map((i) => `${formatQty(i.qty)} × ${i.skuCode}${i.batchNo ? ` (${i.batchNo})` : ''}`)
              .join(', ')
          : `${formatQty(p.units)} unit(s)`,
    },
    { key: 'awb', header: 'AWB', render: (p) => p.awb ?? '—' },
    {
      key: 'why',
      header: 'Why',
      render: (p) => (
        <>
          {p.unpackReason ?? 'Order cancelled after packing'}
          <div className="wms-muted">since {formatDateTime(p.unpackRequiredAt)}</div>
        </>
      ),
    },
    { key: 'status', header: 'Status', render: (p) => <PackageStatusBadge status={p.status} /> },
    ...(canUnpack
      ? [
          {
            key: 'actions',
            header: '',
            render: (p: PackageDetail) => (
              <button type="button" className="wms-btn small" onClick={() => setUnpacking(p)}>
                Unpack
              </button>
            ),
          },
        ]
      : []),
  ];

  const putBackColumns: Column<PutBackOrder>[] = [
    { key: 'order', header: 'Order', render: (o) => o.orderNo ?? o.orderId },
    { key: 'status', header: 'Status', render: (o) => <OutboundStatus status={o.status} /> },
    { key: 'why', header: 'Why', render: (o) => o.flagReason ?? 'Cancelled after picking' },
    {
      key: 'positions',
      header: 'Picked units',
      render: (o) =>
        o.positions.map((p) => `${formatQty(p.qty)} × ${p.skuCode} (${p.binCode})`).join(', '),
    },
    { key: 'units', header: 'Units', numeric: true, render: (o) => formatQty(o.units) },
    ...(canUnpack
      ? [
          {
            key: 'actions',
            header: '',
            render: (o: PutBackOrder) => (
              <button type="button" className="wms-btn small" onClick={() => setPuttingBack(o)}>
                Put back
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="wms-card">
        <h2>Packages to unpack</h2>
        <p className="wms-muted">
          OMS cancelled these orders after they were packed. Open the box and return the units.
        </p>
        <DataTable
          columns={packageColumns}
          rows={data?.packages}
          rowKey={(p) => p.id}
          loading={isFetching && !data}
          emptyTitle="No packages to unpack"
        />
      </div>
      <div className="wms-card">
        <h2>Picked units to put back</h2>
        <p className="wms-muted">
          OMS cancelled these orders after picking. Their picked units go back to stock.
        </p>
        <DataTable
          columns={putBackColumns}
          rows={data?.putBack}
          rowKey={(o) => o.outboundOrderId}
          loading={isFetching && !data}
          emptyTitle="Nothing to put back"
        />
      </div>
      {unpacking && <UnpackDialog pkg={unpacking} onClose={() => setUnpacking(null)} />}
      {puttingBack && (
        <PutBackDialog
          order={puttingBack}
          locationId={locationId}
          onClose={() => setPuttingBack(null)}
        />
      )}
    </>
  );
}

function WeightFlagsView({ locationId }: { locationId: string }): JSX.Element {
  const canClear = usePermission('wms.setup.manage');
  const { data, isFetching, error, refetch } = useWeightFlagsQuery(locationId || undefined);
  const [clear] = useClearWeightFlagMutation();
  const report = useResultToast();

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;

  const columns: Column<WeightFlag>[] = [
    {
      key: 'sku',
      header: 'SKU',
      render: (f) => (
        <>
          <Link to={`/warehouse/catalogue/skus/${f.skuId}`}>{f.skuCode}</Link>{' '}
          <span className="wms-muted">{f.skuName}</span>
        </>
      ),
    },
    { key: 'weight', header: 'Catalogue weight', render: (f) => formatGrams(f.weightG) },
    { key: 'overrides', header: 'Overrides', numeric: true, render: (f) => f.overrides },
    { key: 'flagged', header: 'Flagged', render: (f) => formatDateTime(f.flaggedAt) },
    ...(canClear
      ? [
          {
            key: 'actions',
            header: '',
            render: (f: WeightFlag) => (
              <button
                type="button"
                className="wms-btn small"
                onClick={async () =>
                  report(await clear(f.skuId), `Weight flag on ${f.skuCode} cleared`)
                }
              >
                Clear
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="wms-card">
      <p className="wms-muted">
        A SKU is flagged after 3 weight overrides: check its catalogue weight, then clear the flag.
      </p>
      <DataTable
        columns={columns}
        rows={data}
        rowKey={(f) => f.skuId}
        loading={isFetching && !data}
        emptyTitle="No flagged SKU weights"
      />
    </div>
  );
}
