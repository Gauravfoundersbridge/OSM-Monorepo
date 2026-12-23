import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PackageDetail, PackageStatus } from '../../api/types';
import {
  openStoredFile,
  useDispatchExceptionsQuery,
  usePackageQuery,
  usePackagesQuery,
  useRunDispatchExceptionsMutation,
} from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  Drawer,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Skeleton,
  StatusBadge,
  Tabs,
  TextInput,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { formatGrams, packageOf } from './outbound-utils';
import { OutboundNav, PackageStatusBadge, WeightStatusBadge, WeightValue } from './OutboundKit';

type View = 'closed' | 'manifested' | 'dispatched' | 'unpacked' | 'exceptions';

const VIEWS: { value: View; label: string }[] = [
  { value: 'closed', label: 'Packed, awaiting manifest' },
  { value: 'manifested', label: 'Manifested' },
  { value: 'dispatched', label: 'Dispatched' },
  { value: 'unpacked', label: 'Unpacked' },
  { value: 'exceptions', label: '24 h exceptions' },
];

const FILTERS = ['q', 'courier_account_id'];

/**
 * Packed (spec §7.4–7.5, task.md P8-FE-01): packages by stage with their weight evidence, and
 * the packages still in the warehouse 24 hours after packing (dispatch exceptions).
 */
export function PackedPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'closed_at:desc' });
  const view = (list.get('view') || 'closed') as View;
  const exceptions = view === 'exceptions';
  const canRun = usePermission('wms.dispatch.close');
  const report = useResultToast();
  const [run, runState] = useRunDispatchExceptionsMutation();
  const [openId, setOpenId] = useState<string | null>(null);

  const packages = usePackagesQuery(
    {
      ...list.query(FILTERS),
      location_id: locationId || undefined,
      status: view as PackageStatus,
    },
    { skip: exceptions },
  );
  const late = useDispatchExceptionsQuery(
    { page: list.page, page_size: list.pageSize, location_id: locationId || undefined },
    { skip: !exceptions },
  );
  const active = exceptions ? late : packages;

  const columns: Column<PackageDetail>[] = [
    {
      key: 'ref',
      header: 'Package',
      sortable: !exceptions,
      render: (p) => (
        <button type="button" className="wms-link" onClick={() => setOpenId(p.id)}>
          {p.ref}
        </button>
      ),
    },
    {
      key: 'order',
      header: 'Order',
      render: (p) => (
        <Link to={`/warehouse/outbound/pack/${encodeURIComponent(p.orderId)}`}>
          {p.orderNo ?? p.orderId}
        </Link>
      ),
    },
    { key: 'of', header: 'Box', render: (p) => packageOf(p) },
    {
      key: 'awb',
      header: 'AWB · courier',
      render: (p) => (
        <>
          {p.awb ?? '—'}
          <div className="wms-muted">{p.courierAccountId ?? 'No courier'}</div>
        </>
      ),
    },
    {
      key: 'weight',
      header: 'Weight',
      render: (p) => <WeightValue weightG={p.weightG} source={p.weightSource} />,
    },
    {
      key: 'weight_status',
      header: 'Weight check',
      render: (p) => <WeightStatusBadge status={p.weightStatus} />,
    },
    { key: 'photos', header: 'Photos', numeric: true, render: (p) => p.photoFileIds.length },
    {
      key: 'closed_at',
      header: 'Closed',
      sortable: !exceptions,
      render: (p) => (
        <>
          {formatDateTime(p.closedAt)}
          {p.manifestNo && <div className="wms-muted">{p.manifestNo}</div>}
          {p.dispatchExceptionAt && (
            <div>
              <StatusBadge status="late" tone="red" label="Not dispatched in 24 h" />
            </div>
          )}
        </>
      ),
    },
    { key: 'status', header: 'Status', render: (p) => <PackageStatusBadge status={p.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Packed"
        subtitle="Closed packages with their weight and photo evidence, through manifest and dispatch."
        crumbs={[{ label: 'Outbound' }, { label: 'Packed' }]}
        actions={
          exceptions &&
          canRun && (
            <button
              type="button"
              className="wms-btn"
              disabled={runState.isLoading}
              onClick={async () => {
                const result = await run();
                const n = 'data' in result && result.data ? result.data.flagged : 0;
                report(result, `Check done: ${n} new exception(s)`);
              }}
            >
              Run check
            </button>
          )
        }
      />
      <OutboundNav />
      <Tabs
        label="Package stage"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v === 'closed' ? '' : v })}
      />
      {exceptions ? (
        <p className="wms-muted">
          Packed more than 24 hours ago and still not dispatched. The check runs every 15 minutes.
        </p>
      ) : (
        <FilterBar
          activeCount={FILTERS.filter((k) => list.get(k)).length}
          onClear={() => list.set({ q: '', courier_account_id: '' })}
        >
          <SearchInput
            value={list.get('q')}
            onSearch={(q) => list.set({ q })}
            placeholder="Package, AWB or order"
          />
          <TextInput
            label="Courier"
            value={list.get('courier_account_id')}
            placeholder="Courier account"
            onChange={(e) => list.set({ courier_account_id: e.target.value })}
          />
        </FilterBar>
      )}
      {active.error ? (
        <ErrorState
          message={(active.error as { message?: string }).message ?? 'Request failed'}
          onRetry={active.refetch}
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={active.data?.data}
            rowKey={(p) => p.id}
            loading={active.isFetching && !active.data}
            sort={exceptions ? undefined : list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={exceptions ? 'No dispatch exceptions' : 'No packages'}
            emptyHint={
              exceptions
                ? 'Every package left within 24 hours of packing.'
                : 'Nothing at this stage.'
            }
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={active.data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {openId && <PackageDrawer id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

/** One package: contents, weight evidence, photos, label and manifest trail. */
export function PackageDrawer({ id, onClose }: { id: string; onClose: () => void }): JSX.Element {
  const { data: p, error, refetch } = usePackageQuery(id);
  return (
    <Drawer open title={p ? `Package ${p.ref}` : 'Package'} onClose={onClose}>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : !p ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <dl className="wms-dl">
            <dt>Status</dt>
            <dd>
              <PackageStatusBadge status={p.status} />
            </dd>
            <dt>Order</dt>
            <dd>
              {p.orderNo ?? p.orderId} · box {packageOf(p)}
            </dd>
            <dt>Box</dt>
            <dd>
              {p.boxCode ?? '—'}
              {p.lengthMm ? ` · ${p.lengthMm}×${p.widthMm}×${p.heightMm} mm` : ''}
            </dd>
            <dt>Weight</dt>
            <dd>
              <WeightValue weightG={p.weightG} source={p.weightSource} /> · expected{' '}
              {formatGrams(p.expectedWeightG)} ({formatGrams(p.expectedWeightMinG)} –{' '}
              {formatGrams(p.expectedWeightMaxG)})
            </dd>
            <dt>Weight check</dt>
            <dd>
              <WeightStatusBadge status={p.weightStatus} />
              {p.weightOverrideByName && (
                <div className="wms-muted">
                  Overridden by {p.weightOverrideByName} · {p.weightOverrideReason}
                  {p.weightOverrideNote ? ` · ${p.weightOverrideNote}` : ''}
                </div>
              )}
            </dd>
            <dt>AWB</dt>
            <dd>
              {p.awb ?? '—'} <span className="wms-muted">{p.courierAccountId}</span>
            </dd>
            <dt>Manifest</dt>
            <dd>
              {p.manifestId ? (
                <Link to={`/warehouse/outbound/manifests/${p.manifestId}`}>{p.manifestNo}</Link>
              ) : (
                '—'
              )}
            </dd>
            <dt>Packed by</dt>
            <dd>
              {p.packedByName ?? '—'} · closed {formatDateTime(p.closedAt)}
            </dd>
            {p.dispatchedAt && (
              <>
                <dt>Dispatched</dt>
                <dd>{formatDateTime(p.dispatchedAt)}</dd>
              </>
            )}
            {p.unpackedAt && (
              <>
                <dt>Unpacked</dt>
                <dd>
                  {formatDateTime(p.unpackedAt)} · {p.unpackReason ?? '—'}
                </dd>
              </>
            )}
          </dl>
          <h3>Items</h3>
          <ul className="wms-trail" aria-label="Package items">
            {p.items.map((i) => (
              <li key={i.id}>
                {formatQty(i.qty)} × {i.skuCode} {i.skuName}
                {i.batchNo ? ` · batch ${i.batchNo}` : ''} · from {i.binCode}
                {i.serials.length > 0 && ` · serials ${i.serials.join(', ')}`}
              </li>
            ))}
          </ul>
          <h3>Files</h3>
          <ul className="wms-trail">
            {p.photoFileIds.map((f, n) => (
              <li key={f}>
                <button type="button" className="wms-link" onClick={() => void openStoredFile(f)}>
                  Photo {n + 1}
                </button>
              </li>
            ))}
            {p.labelFileId && (
              <li>
                <button
                  type="button"
                  className="wms-link"
                  onClick={() => void openStoredFile(p.labelFileId!)}
                >
                  Label
                </button>
              </li>
            )}
            {p.invoiceFileId && (
              <li>
                <button
                  type="button"
                  className="wms-link"
                  onClick={() => void openStoredFile(p.invoiceFileId!)}
                >
                  Invoice
                </button>
              </li>
            )}
            {!p.photoFileIds.length && !p.labelFileId && !p.invoiceFileId && (
              <li className="wms-muted">No files</li>
            )}
          </ul>
        </>
      )}
    </Drawer>
  );
}
