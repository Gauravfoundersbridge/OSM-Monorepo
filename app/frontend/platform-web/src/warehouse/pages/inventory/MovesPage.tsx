import { useState } from 'react';
import {
  useCancelMoveMutation,
  useExecuteMoveMutation,
  useMovesQuery,
} from '../../api/warehouseApi';
import type { MoveTaskRow } from '../../api/types';
import {
  Checkbox,
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  Modal,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  Tabs,
  TextInput,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { ListParams, formatDateTime, formatQty, options, useListParams } from '../page-utils';
import { MoveDialog, MovePreset } from './OperationDialogs';
import { BinPicker, DocStatus, InventoryNav } from './InventoryKit';
import { useResultToast } from './inventory-utils';

/** Confirm (and optionally adjust) a move before it is posted to the ledger. */
function ExecuteDialog({
  task,
  onClose,
}: {
  task: MoveTaskRow | null;
  onClose: () => void;
}): JSX.Element {
  const canForce = usePermission('wms.stock.adjust');
  const [execute, { isLoading }] = useExecuteMoveMutation();
  const report = useResultToast();
  const [qty, setQty] = useState('');
  const [toBinId, setToBinId] = useState('');
  const [force, setForce] = useState(false);
  const [lastTask, setLastTask] = useState<string | null>(null);
  if (task && task.id !== lastTask) {
    setLastTask(task.id);
    setQty(String(task.qty));
    setToBinId('');
    setForce(false);
  }
  const qtyNum = Number(qty);
  const valid = task && qtyNum > 0 && qtyNum <= task.qty;
  return (
    <Modal
      open={task !== null}
      title={task ? `Execute ${task.taskNo}` : ''}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={!valid || isLoading}
            onClick={async () => {
              if (!task) return;
              const result = await execute({
                id: task.id,
                qty: qtyNum !== task.qty ? qtyNum : undefined,
                toBinId: toBinId || undefined,
                forceCapacity: force || undefined,
              });
              if (report(result, `${task.taskNo} done`)) onClose();
            }}
          >
            Confirm move
          </button>
        </>
      }
    >
      {task && (
        <>
          <p>
            Move <strong>{task.skuCode}</strong>
            {task.batchNo ? ` (batch ${task.batchNo})` : ''} from{' '}
            <strong>{task.fromBinCode}</strong> to <strong>{task.toBinCode}</strong>. The source bin
            holds {formatQty(task.fromBinQty)}.
          </p>
          <NumberInput
            label="Quantity moved"
            min={1}
            max={task.qty}
            value={qty}
            hint={`Planned ${formatQty(task.qty)}; less closes the task short`}
            onChange={(e) => setQty(e.target.value)}
          />
          <BinPicker
            locationId={task.locationId}
            label="Put in a different bin (optional)"
            value={toBinId}
            onChange={setToBinId}
          />
          {canForce && (
            <Checkbox
              label="Allow over capacity (supervisor override)"
              checked={force}
              onChange={(e) => setForce(e.target.checked)}
            />
          )}
        </>
      )}
    </Modal>
  );
}

/** Move / replenishment task list with execute and cancel (shared by both screens). */
export function MoveTasksTable({
  list,
  kind,
}: {
  list: ListParams;
  kind: 'move' | 'replenishment' | undefined;
}): JSX.Element {
  const { locationId } = useWmsLocation();
  const group = list.get('state_group') || 'open';
  const { data, isFetching, error, refetch } = useMovesQuery({
    ...list.query(['q', 'status']),
    kind,
    state_group: list.get('status') ? undefined : group,
    location_id: locationId || undefined,
  });
  const canMove = usePermission('wms.stock.move');
  const [cancel, { isLoading }] = useCancelMoveMutation();
  const report = useResultToast();
  const [executing, setExecuting] = useState<MoveTaskRow | null>(null);
  const [cancelling, setCancelling] = useState<MoveTaskRow | null>(null);
  const [reason, setReason] = useState('');

  const columns: Column<MoveTaskRow>[] = [
    { key: 'task_no', header: 'Task', sortable: true, render: (t) => t.taskNo },
    {
      key: 'source',
      header: 'Source',
      render: (t) => (
        <StatusBadge
          status={t.source}
          tone={t.source === 'quarantine' ? 'red' : t.source === 'manual' ? 'grey' : 'blue'}
          label={t.source === 'min_max' ? 'Min / max' : humanise(t.source)}
        />
      ),
    },
    {
      key: 'sku',
      header: 'SKU',
      render: (t) => (
        <>
          {t.skuCode} <span className="wms-muted">{t.skuName}</span>
          {t.batchNo && <div className="wms-muted">Batch {t.batchNo}</div>}
        </>
      ),
    },
    {
      key: 'route',
      header: 'From → to',
      render: (t) => (
        <>
          {t.fromBinCode} → {t.toBinCode}
          {t.toBinStatus !== 'active' && (
            <>
              {' '}
              <StatusBadge status={t.toBinStatus} tone="amber" />
            </>
          )}
        </>
      ),
    },
    {
      key: 'qty',
      header: 'Qty',
      numeric: true,
      render: (t) =>
        t.movedQty !== null && t.movedQty !== t.qty
          ? `${formatQty(t.movedQty)} of ${formatQty(t.qty)}`
          : formatQty(t.qty),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (t) => (
        <>
          <DocStatus status={t.status} />
          {t.cancelledReason && <div className="wms-muted">{t.cancelledReason}</div>}
        </>
      ),
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      render: (t) => (
        <>
          {formatDateTime(t.createdAt)}
          <div className="wms-muted">{t.createdByName ?? 'System'}</div>
        </>
      ),
    },
    {
      key: 'executed_at',
      header: 'Done',
      sortable: true,
      render: (t) =>
        t.executedAt ? (
          <>
            {formatDateTime(t.executedAt)}
            <div className="wms-muted">{t.executedByName ?? '—'}</div>
          </>
        ) : (
          '—'
        ),
    },
    {
      key: 'actions',
      header: '',
      render: (t) =>
        canMove && ['open', 'in_progress'].includes(t.status) ? (
          <span className="wms-row-actions">
            <button type="button" className="wms-btn primary" onClick={() => setExecuting(t)}>
              Execute
            </button>
            <button
              type="button"
              className="wms-btn"
              onClick={() => {
                setReason('');
                setCancelling(t);
              }}
            >
              Cancel
            </button>
          </span>
        ) : null,
    },
  ];

  return (
    <>
      <Tabs
        label="Task status"
        tabs={[
          { value: 'open', label: 'Open' },
          { value: 'closed', label: 'Done / cancelled' },
        ]}
        value={group as 'open' | 'closed'}
        onChange={(state_group) => list.set({ state_group })}
      />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Task no., SKU or bin"
        />
        <Select
          label="Status"
          value={list.get('status')}
          placeholder="Any"
          options={options(['open', 'in_progress', 'done', 'cancelled'])}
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
            rowKey={(t) => t.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={group === 'open' ? 'No open tasks' : 'No finished tasks'}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      <ExecuteDialog task={executing} onClose={() => setExecuting(null)} />
      <Modal
        open={cancelling !== null}
        title={cancelling ? `Cancel ${cancelling.taskNo}` : ''}
        onClose={() => setCancelling(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setCancelling(null)}>
              Back
            </button>
            <button
              type="button"
              className="wms-btn danger"
              disabled={!reason.trim() || isLoading}
              onClick={async () => {
                if (!cancelling) return;
                if (
                  report(
                    await cancel({ id: cancelling.id, reason: reason.trim() }),
                    'Task cancelled',
                  )
                )
                  setCancelling(null);
              }}
            >
              Cancel task
            </button>
          </>
        }
      >
        <TextInput label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </>
  );
}

/** Bin-to-bin moves (P4-FE-05). Floor staff execute tasks; supervisors may move directly. */
export function MovesPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const canMove = usePermission('wms.stock.move');
  const [preset, setPreset] = useState<MovePreset | null>(null);
  return (
    <>
      <PageHeader
        title="Moves"
        subtitle="Bin-to-bin move tasks. Stock stays reserved-safe: only the moved position changes."
        crumbs={[{ label: 'Inventory' }, { label: 'Moves' }]}
        actions={
          canMove && locationId ? (
            <button
              type="button"
              className="wms-btn primary"
              onClick={() => setPreset({ locationId })}
            >
              New move
            </button>
          ) : undefined
        }
      />
      <InventoryNav />
      <MoveTasksTable list={list} kind="move" />
      <MoveDialog preset={preset} onClose={() => setPreset(null)} />
    </>
  );
}
