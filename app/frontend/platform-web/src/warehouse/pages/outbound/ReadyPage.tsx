import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ReadyOrderRow, StockCheck } from '../../api/types';
import { useReadyOrdersQuery, useReturnToOmsMutation } from '../../api/warehouseApi';
import {
  Column,
  ConfirmDialog,
  DataTable,
  ErrorState,
  FilterBar,
  KpiCard,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  TextInput,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useReasonOptions, useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { OutboundNav, OutboundStatus, StockCheckBadge } from './OutboundKit';

const CUTOFF_OPTIONS = [
  { value: '0', label: 'Cut-off passed' },
  { value: '2', label: 'Within 2 hours' },
  { value: '4', label: 'Within 4 hours' },
  { value: '8', label: 'Within 8 hours' },
  { value: '24', label: 'Within 24 hours' },
];
const STOCK_OPTIONS: { value: StockCheck; label: string }[] = [
  { value: 'ok', label: 'Stock OK' },
  { value: 'at_risk', label: 'At risk' },
  { value: 'not_reserved', label: 'Not reserved' },
];
const STATUS_OPTIONS = [
  { value: 'ready', label: 'Ready' },
  { value: 'waved', label: 'In a wave' },
  { value: 'picking', label: 'Picking' },
  { value: 'picked', label: 'Picked' },
  { value: 'returned_to_oms', label: 'Returned to OMS' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];
const FILTERS = [
  'q',
  'status',
  'courier_account_id',
  'channel_id',
  'cutoff_within_hours',
  'line_mode',
  'stock',
];

/**
 * Ready to pick (spec §7.1, task.md P7-FE-01): OMS orders allocated to this warehouse with a
 * live stock check. Plan a wave from the filter or a hand-picked selection; send an order back
 * to OMS with a reason (its reservations are released).
 */
export function ReadyPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const navigate = useNavigate();
  const list = useListParams({ sort: 'cutoff_at:asc' });
  const canManage = usePermission('wms.waves.manage');
  const report = useResultToast();
  const returnReasons = useReasonOptions(['return_to_oms']);
  const [returnToOms, { isLoading: returning }] = useReturnToOmsMutation();
  const [returning_, setReturning] = useState<ReadyOrderRow | null>(null);
  const [note, setNote] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const { data, isFetching, error, refetch } = useReadyOrdersQuery({
    ...list.query(FILTERS),
    location_id: locationId || undefined,
  });
  const status = list.get('status') || 'ready';
  const rows = data?.data ?? [];
  const summary = data?.summary;
  const activeFilters = FILTERS.filter((k) => k !== 'status' && list.get(k)).length;

  const toggle = (orderId: string): void =>
    setSelected((s) => (s.includes(orderId) ? s.filter((x) => x !== orderId) : [...s, orderId]));

  const planWave = (): void => {
    const params = new URLSearchParams();
    if (selected.length) params.set('orders', selected.join(','));
    else {
      if (list.get('cutoff_within_hours'))
        params.set('cutoff_within_hours', list.get('cutoff_within_hours'));
      if (list.get('line_mode')) params.set('line_mode', list.get('line_mode'));
      if (list.get('courier_account_id')) params.set('courier', list.get('courier_account_id'));
      if (list.get('channel_id')) params.set('channel', list.get('channel_id'));
    }
    navigate(`/warehouse/outbound/waves/new${params.toString() ? `?${params}` : ''}`);
  };

  const columns: Column<ReadyOrderRow>[] = [
    ...(canManage && status === 'ready'
      ? [
          {
            key: 'select',
            header: '',
            render: (o: ReadyOrderRow) => (
              <input
                type="checkbox"
                aria-label={`Select ${o.orderNo ?? o.orderId}`}
                checked={selected.includes(o.orderId)}
                onChange={() => toggle(o.orderId)}
              />
            ),
          },
        ]
      : []),
    {
      key: 'order_id',
      header: 'Order',
      sortable: true,
      render: (o) => (
        <>
          <strong>{o.orderNo ?? o.orderId}</strong>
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
      key: 'channel',
      header: 'Channel · courier',
      render: (o) => (
        <>
          {o.channelId ?? '—'}
          <div className="wms-muted">
            {o.courierAccountId ?? 'No courier'}
            {o.courierMode ? ` (${o.courierMode})` : ''}
          </div>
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
        </>
      ),
    },
    {
      key: 'priority',
      header: 'Priority',
      sortable: true,
      render: (o) =>
        o.priority > 0 ? <StatusBadge status="priority" tone="orange" label="Priority" /> : '—',
    },
    {
      key: 'lines',
      header: 'Lines · units',
      numeric: true,
      render: (o) => (
        <>
          {o.lineCount} <span className="wms-muted">· {formatQty(o.unitCount)}</span>
        </>
      ),
    },
    { key: 'stock', header: 'Stock', render: (o) => <StockCheckBadge check={o.stockCheck} /> },
    {
      key: 'status',
      header: 'Status',
      render: (o) => (
        <>
          <OutboundStatus status={o.status} />
          {o.waveId && (
            <div className="wms-muted">
              <Link to={`/warehouse/outbound/waves/${o.waveId}`}>{o.waveNo}</Link>
            </div>
          )}
          {o.closedReason && <div className="wms-muted">{o.closedReason}</div>}
        </>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '',
            render: (o: ReadyOrderRow) =>
              o.status === 'ready' ? (
                <button
                  type="button"
                  className="wms-btn small"
                  onClick={() => {
                    setNote('');
                    setReturning(o);
                  }}
                >
                  Return to OMS
                </button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Ready to pick"
        subtitle="Orders OMS allocated to this warehouse. Check stock, then plan a wave from the filter or a selection."
        crumbs={[{ label: 'Outbound' }, { label: 'Ready to pick' }]}
        actions={
          canManage && (
            <button type="button" className="wms-btn primary" onClick={planWave}>
              {selected.length ? `Plan wave with ${selected.length} order(s)` : 'Plan wave'}
            </button>
          )
        }
      />
      <OutboundNav />
      {summary && (
        <div className="wms-grid">
          <KpiCard
            label="Orders"
            value={formatQty(summary.orders)}
            hint={`${formatQty(summary.units)} units`}
          />
          <KpiCard label="Stock OK" value={formatQty(summary.ok)} />
          <KpiCard
            label="At risk / not reserved"
            value={`${formatQty(summary.atRisk)} / ${formatQty(summary.notReserved)}`}
          />
          <KpiCard label="Cut-off passed" value={formatQty(summary.cutoffMissed)} />
        </div>
      )}
      <FilterBar
        activeCount={activeFilters}
        onClear={() =>
          list.set({
            q: '',
            courier_account_id: '',
            channel_id: '',
            cutoff_within_hours: '',
            line_mode: '',
            stock: '',
          })
        }
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Order id or number"
        />
        <Select
          label="Status"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(e) => {
            setSelected([]);
            list.set({ status: e.target.value === 'ready' ? '' : e.target.value });
          }}
        />
        <Select
          label="Cut-off"
          value={list.get('cutoff_within_hours')}
          placeholder="Any time"
          options={CUTOFF_OPTIONS}
          onChange={(e) => list.set({ cutoff_within_hours: e.target.value })}
        />
        <Select
          label="Lines"
          value={list.get('line_mode')}
          placeholder="Single and multi"
          options={[
            { value: 'single', label: 'Single-line' },
            { value: 'multi', label: 'Multi-line' },
          ]}
          onChange={(e) => list.set({ line_mode: e.target.value })}
        />
        <Select
          label="Stock check"
          value={list.get('stock')}
          placeholder="Any"
          options={STOCK_OPTIONS}
          onChange={(e) => list.set({ stock: e.target.value })}
        />
        <TextInput
          label="Courier"
          value={list.get('courier_account_id')}
          placeholder="Courier account"
          onChange={(e) => list.set({ courier_account_id: e.target.value })}
        />
        <TextInput
          label="Channel"
          value={list.get('channel_id')}
          placeholder="Channel"
          onChange={(e) => list.set({ channel_id: e.target.value })}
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
            emptyTitle={status === 'ready' ? 'Nothing ready to pick' : 'No orders'}
            emptyHint="Orders appear here when OMS allocates them to this warehouse."
            renderExpanded={(o) => (
              <ul className="wms-trail" aria-label={`Lines of ${o.orderNo ?? o.orderId}`}>
                {o.lines.map((l) => (
                  <li key={l.orderLineId}>
                    {formatQty(l.qty)} × {l.skuCode}
                  </li>
                ))}
              </ul>
            )}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {rows.length > 0 && selected.length > 0 && (
        <p className="wms-muted">
          {selected.length} selected ·{' '}
          <button type="button" className="wms-link" onClick={() => setSelected([])}>
            Clear selection
          </button>
        </p>
      )}
      <ConfirmDialog
        open={Boolean(returning_)}
        title={`Return ${returning_?.orderNo ?? returning_?.orderId ?? ''} to OMS`}
        message={
          <>
            <p>
              The order leaves the ready list and its reservations are released. OMS decides whether
              to re-allocate or hold it.
            </p>
            <TextInput
              label="Note (optional)"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          </>
        }
        confirmLabel={returning ? 'Returning…' : 'Return to OMS'}
        danger
        reasons={returnReasons}
        onCancel={() => setReturning(null)}
        onConfirm={async (reasonCode) => {
          if (!returning_ || !reasonCode) return;
          const result = await returnToOms({
            orderId: returning_.orderId,
            reasonCode,
            note: note.trim() || undefined,
          });
          if (report(result, `${returning_.orderNo ?? returning_.orderId} returned to OMS`)) {
            setSelected((s) => s.filter((x) => x !== returning_.orderId));
            setReturning(null);
          }
        }}
      />
    </>
  );
}
