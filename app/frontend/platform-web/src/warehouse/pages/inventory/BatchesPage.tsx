import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useBatchActionMutation, useBatchesQuery } from '../../api/warehouseApi';
import type { BatchRow } from '../../api/types';
import {
  Column,
  ConfirmDialog,
  DataTable,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Tabs,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatQty, options, useListParams } from '../page-utils';
import { DocStatus, InventoryNav } from './InventoryKit';
import { formatDate, useReasonOptions, useResultToast } from './inventory-utils';

type Window = 'all' | 'expired' | '30' | '60' | '90';
const WINDOWS: { value: Window; label: string }[] = [
  { value: 'expired', label: 'Expired' },
  { value: '30', label: '≤ 30 days' },
  { value: '60', label: '≤ 60 days' },
  { value: '90', label: '≤ 90 days' },
  { value: 'all', label: 'All batches' },
];
type Action = 'block' | 'recall' | 'unblock';
const ACTION_COPY: Record<Action, { title: string; message: string; label: string }> = {
  block: {
    title: 'Block batch',
    message: 'Blocked stock stays in its bins but is not sellable or pickable anywhere.',
    label: 'Block',
  },
  recall: {
    title: 'Recall batch',
    message:
      'Recall blocks the batch at every location, creates quarantine move tasks and drafts a write-off adjustment for approval.',
    label: 'Recall',
  },
  unblock: {
    title: 'Unblock batch',
    message: 'The batch becomes sellable again (or expired, if its date has passed).',
    label: 'Unblock',
  },
};

/** Batches & expiry (P4-FE-03, spec §5.8): expiry windows and block / recall / unblock. */
export function BatchesPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'expiry:asc' });
  const win = (list.get('window') || '90') as Window;
  const query = {
    ...list.query(['q', 'status']),
    location_id: locationId || undefined,
    in_stock: 'true',
    bucket: win === 'expired' ? 'expired' : undefined,
    expiring_within: ['30', '60', '90'].includes(win) ? win : undefined,
  };
  const { data, isFetching, error, refetch } = useBatchesQuery(query);
  const canControl = usePermission('wms.batches.block');
  const reasons = useReasonOptions(['block', 'hold', 'damage']);
  const [act, { isLoading }] = useBatchActionMutation();
  const report = useResultToast();
  const [pending, setPending] = useState<{ batch: BatchRow; action: Action } | null>(null);
  const showCost = data?.data.some((b) => b.unitCostPaise !== undefined) ?? false;

  const confirm = async (reasonCode?: string): Promise<void> => {
    if (!pending || !reasonCode || isLoading) return;
    const result = await act({ id: pending.batch.id, action: pending.action, reasonCode });
    if ('data' in result && result.data?.sweep) {
      const s = result.data.sweep;
      report(
        result,
        `Batch ${pending.batch.batchNo} recalled: ${s.moveTasks} quarantine moves, ${s.drafts} write-off drafts`,
      );
    } else report(result, `Batch ${pending.batch.batchNo}: ${pending.action} done`);
    setPending(null);
  };

  const columns: Column<BatchRow>[] = [
    { key: 'batch', header: 'Batch', sortable: true, render: (b) => b.batchNo },
    {
      key: 'sku',
      header: 'SKU',
      render: (b) => (
        <>
          <Link to={`/warehouse/catalogue/skus/${b.skuId}`}>{b.skuCode}</Link>{' '}
          <span className="wms-muted">{b.skuName}</span>
        </>
      ),
    },
    { key: 'mfg', header: 'Mfg', render: (b) => formatDate(b.manufacturedOn) },
    {
      key: 'expiry',
      header: 'Expiry',
      sortable: true,
      render: (b) =>
        b.expiresOn ? (
          <>
            {formatDate(b.expiresOn)} <ExpiryBadge expiresOn={b.expiresOn} />
          </>
        ) : (
          '—'
        ),
    },
    {
      key: 'on_hand',
      header: 'On hand',
      sortable: true,
      numeric: true,
      render: (b) => formatQty(b.onHand),
    },
    {
      key: 'states',
      header: 'By state',
      render: (b) =>
        Object.entries(b.qtyByState ?? {})
          .map(([state, qty]) => `${humanise(state)} ${formatQty(qty)}`)
          .join(' · ') || '—',
    },
    {
      key: 'where',
      header: 'Locations / bins',
      render: (b) => `${b.locationCount} / ${b.binCount}`,
    },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Unit cost',
            numeric: true,
            render: (b: BatchRow) =>
              b.unitCostPaise ? `₹${(Number(b.unitCostPaise) / 100).toFixed(2)}` : '—',
          },
        ]
      : []),
    {
      key: 'status',
      header: 'Status',
      render: (b) => (
        <>
          <DocStatus status={b.status} />
          {b.statusReason && <div className="wms-muted">{humanise(b.statusReason)}</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (b) =>
        canControl ? (
          <span className="wms-row-actions">
            {['active', 'expired'].includes(b.status) && (
              <button
                type="button"
                className="wms-btn"
                onClick={() => setPending({ batch: b, action: 'block' })}
              >
                Block
              </button>
            )}
            {b.status !== 'recalled' && (
              <button
                type="button"
                className="wms-btn danger"
                onClick={() => setPending({ batch: b, action: 'recall' })}
              >
                Recall
              </button>
            )}
            {['blocked', 'recalled'].includes(b.status) && (
              <button
                type="button"
                className="wms-btn"
                onClick={() => setPending({ batch: b, action: 'unblock' })}
              >
                Unblock
              </button>
            )}
          </span>
        ) : null,
    },
  ];

  const copy = pending ? ACTION_COPY[pending.action] : null;
  return (
    <>
      <PageHeader
        title="Batches & expiry"
        subtitle="Expired, recalled and blocked batches never count as sellable. The daily sweep quarantines them and drafts write-offs."
        crumbs={[{ label: 'Inventory' }, { label: 'Batches & expiry' }]}
      />
      <InventoryNav />
      <Tabs
        label="Expiry window"
        tabs={WINDOWS.map((w) => ({
          ...w,
          count:
            w.value === 'expired'
              ? data?.buckets.find((b) => b.bucket === 'expired')?.batches
              : undefined,
        }))}
        value={win}
        onChange={(window) => list.set({ window })}
      />
      <FilterBar
        activeCount={['q', 'status'].filter((k) => list.get(k)).length}
        onClear={() => list.set({ q: '', status: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Batch no. or SKU"
        />
        <Select
          label="Status"
          value={list.get('status')}
          placeholder="Any"
          options={options(['active', 'expired', 'blocked', 'recalled'])}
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
            rowKey={(b) => b.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No batches in this window"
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
        open={pending !== null}
        title={copy ? `${copy.title} ${pending!.batch.batchNo}` : ''}
        message={copy?.message ?? ''}
        confirmLabel={copy?.label}
        danger={pending?.action !== 'unblock'}
        reasons={reasons}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
