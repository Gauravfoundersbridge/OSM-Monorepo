import { useState } from 'react';
import { useHoldsQuery, useReleaseHoldMutation } from '../../api/warehouseApi';
import type { HoldRow, HoldScope } from '../../api/types';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  Modal,
  PageHeader,
  Pagination,
  Select,
  TextInput,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatQty, options, useListParams } from '../page-utils';
import { HoldDialog, HoldTarget } from './OperationDialogs';
import { DocStatus, InventoryNav, SkuPicker } from './InventoryKit';
import { useResultToast } from './inventory-utils';

/** Pick what to hold when starting from the holds screen (SKU-wide at the selected location). */
function NewHold({
  locationId,
  onPick,
}: {
  locationId: string;
  onPick: (t: HoldTarget) => void;
}): JSX.Element {
  const [skuId, setSkuId] = useState('');
  return (
    <div className="wms-toolbar">
      <SkuPicker label="Hold a SKU" value={skuId} onChange={setSkuId} />
      <button
        type="button"
        className="wms-btn"
        disabled={!skuId}
        onClick={() =>
          onPick({ locationId, scopeKind: 'sku', scopeId: skuId, label: 'the selected SKU' })
        }
      >
        Hold SKU…
      </button>
      <span className="wms-muted">
        Bin, batch and single-position holds start from Stock by bin, Stock by SKU or Batches.
      </span>
    </div>
  );
}

/** Holds (P4-FE-05, spec §7.5): held stock stays in place but is not sellable. */
export function HoldsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'placed_at:desc' });
  const status = list.get('status') || 'active';
  const { data, isFetching, error, refetch } = useHoldsQuery({
    ...list.query(['scope_kind']),
    status,
    location_id: locationId || undefined,
  });
  const canHold = usePermission('wms.stock.hold');
  const [release, { isLoading }] = useReleaseHoldMutation();
  const report = useResultToast();
  const [target, setTarget] = useState<HoldRow | null>(null);
  const [reason, setReason] = useState('');
  const [placing, setPlacing] = useState<HoldTarget | null>(null);

  const columns: Column<HoldRow>[] = [
    {
      key: 'scope',
      header: 'Held',
      sortable: true,
      render: (h) => (
        <>
          <span className="wms-muted">{humanise(h.scopeKind)}</span> <strong>{h.scopeLabel}</strong>
        </>
      ),
    },
    { key: 'location', header: 'Location', render: (h) => h.locationCode ?? 'All locations' },
    { key: 'reason', header: 'Reason', render: (h) => h.reasonLabel ?? humanise(h.reasonCode) },
    { key: 'note', header: 'Note', render: (h) => h.note ?? '—' },
    {
      key: 'qty',
      header: 'Held qty',
      numeric: true,
      render: (h) => (h.releasedAt ? '—' : formatQty(h.heldQty)),
    },
    {
      key: 'placed_at',
      header: 'Placed',
      sortable: true,
      render: (h) => (
        <>
          {formatDateTime(h.placedAt)}
          <div className="wms-muted">{h.placedByName ?? '—'}</div>
        </>
      ),
    },
    {
      key: 'released_at',
      header: 'Status',
      sortable: true,
      render: (h) =>
        h.releasedAt ? (
          <>
            <DocStatus status="released" />
            <div className="wms-muted">
              {formatDateTime(h.releasedAt)} · {h.releasedByName ?? '—'}
              {h.releaseReason ? ` · ${h.releaseReason}` : ''}
            </div>
          </>
        ) : (
          <DocStatus status="active" />
        ),
    },
    {
      key: 'actions',
      header: '',
      render: (h) =>
        canHold && !h.releasedAt ? (
          <button
            type="button"
            className="wms-btn"
            onClick={() => {
              setReason('');
              setTarget(h);
            }}
          >
            Release
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Holds"
        subtitle="Holds take stock out of sellable at once without moving it. Releasing puts it back."
        crumbs={[{ label: 'Inventory' }, { label: 'Holds' }]}
      />
      <InventoryNav />
      {canHold && locationId && <NewHold locationId={locationId} onPick={setPlacing} />}
      <FilterBar
        activeCount={(list.get('scope_kind') ? 1 : 0) + (list.get('status') ? 1 : 0)}
        onClear={() => list.set({ scope_kind: '', status: '' })}
      >
        <Select
          label="Status"
          value={status}
          options={options(['active', 'released', 'all'])}
          onChange={(e) => list.set({ status: e.target.value })}
        />
        <Select
          label="Scope"
          value={list.get('scope_kind')}
          placeholder="Any"
          options={options(['bin', 'batch', 'sku', 'item'] satisfies HoldScope[])}
          onChange={(e) => list.set({ scope_kind: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(h) => h.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={status === 'active' ? 'No active holds' : 'No holds'}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      <Modal
        open={target !== null}
        title="Release hold"
        onClose={() => setTarget(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setTarget(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="wms-btn primary"
              disabled={!reason.trim() || isLoading}
              onClick={async () => {
                if (!target) return;
                if (
                  report(await release({ id: target.id, reason: reason.trim() }), 'Hold released')
                )
                  setTarget(null);
              }}
            >
              Release
            </button>
          </>
        }
      >
        <p>
          Release the hold on <strong>{target?.scopeLabel}</strong>? {formatQty(target?.heldQty)}{' '}
          units become sellable again.
        </p>
        <TextInput
          label="Why is it being released?"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Modal>
      <HoldDialog target={placing} onClose={() => setPlacing(null)} />
    </>
  );
}
