import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useAssignPutawayMutation,
  useCompletePutawayMutation,
  usePutawayTasksQuery,
  useResuggestPutawayMutation,
} from '../../api/warehouseApi';
import type { PutawayTaskRow } from '../../api/types';
import {
  Checkbox,
  Column,
  DataTable,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  Modal,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  Tabs,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { BinPicker } from '../inventory/InventoryKit';
import { useReasonOptions, useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { InboundNav, InboundStatus } from './InboundKit';
import { clientEventId } from './inbound-utils';

type View = 'mine' | 'unassigned' | 'open' | 'ageing' | 'done';

const VIEWS: { value: View; label: string }[] = [
  { value: 'mine', label: 'My tasks' },
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'open', label: 'All open' },
  { value: 'ageing', label: 'Ageing' },
  { value: 'done', label: 'Done' },
];

/** Put-away tasks: received → available in the bin the rules suggest (spec §6.4). */
export function PutawayPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:asc' });
  const canExecute = usePermission('wms.putaway.execute');
  const view = (list.get('view') || (canExecute ? 'mine' : 'open')) as View;
  const [working, setWorking] = useState<PutawayTaskRow | null>(null);
  const [assign] = useAssignPutawayMutation();
  const [resuggest] = useResuggestPutawayMutation();
  const report = useResultToast();
  const { data, isFetching, error, refetch } = usePutawayTasksQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    state_group: view === 'done' ? undefined : 'open',
    status: view === 'done' ? 'done' : undefined,
    assigned: view === 'mine' ? 'me' : view === 'unassigned' ? 'unassigned' : undefined,
    ageing: view === 'ageing' ? 'true' : undefined,
  });

  const columns: Column<PutawayTaskRow>[] = [
    {
      key: 'task_no',
      header: 'Task',
      sortable: true,
      render: (t) => (
        <>
          {t.taskNo}
          <div className="wms-muted">
            {t.labelNo} · <Link to={`/warehouse/inbound/grns/${t.grnId}`}>{t.grnNo}</Link>
          </div>
        </>
      ),
    },
    {
      key: 'sku',
      header: 'SKU',
      render: (t) => (
        <>
          {t.skuCode} <span className="wms-muted">{t.skuName}</span>
          {t.batchNo && (
            <div className="wms-muted">
              {t.batchNo} {t.expiresOn && <ExpiryBadge expiresOn={t.expiresOn} />}
            </div>
          )}
        </>
      ),
    },
    {
      key: 'qty',
      header: 'To put away',
      numeric: true,
      render: (t) => (
        <>
          {formatQty(t.remaining)}
          {t.qtyDone > 0 && <div className="wms-muted">of {formatQty(t.qty)}</div>}
        </>
      ),
    },
    {
      key: 'route',
      header: 'From → suggested bin',
      render: (t) => (
        <>
          {t.fromBinCode} → <strong>{t.suggestedBinCode ?? 'no bin found'}</strong>
          {t.suggestions[0] && (
            <div className="wms-muted">
              {t.suggestions[0].ruleName}
              {!t.suggestions[0].fits && ' · does not fit in one bin'}
            </div>
          )}
        </>
      ),
    },
    { key: 'assigned', header: 'Assigned', render: (t) => t.assignedToName ?? '—' },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      render: (t) => (
        <>
          {formatDateTime(t.createdAt)}
          {t.ageing && (
            <div>
              <StatusBadge status="ageing" tone="red" label="Ageing" />
            </div>
          )}
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (t) => <InboundStatus status={t.status} />,
    },
    ...(canExecute
      ? [
          {
            key: 'actions',
            header: '',
            render: (t: PutawayTaskRow) =>
              ['open', 'in_progress', 'exception'].includes(t.status) ? (
                <span className="wms-row-actions">
                  {!t.assignedTo && (
                    <button
                      type="button"
                      className="wms-btn small"
                      onClick={async () =>
                        report(await assign({ id: t.id }), `${t.taskNo} is yours`)
                      }
                    >
                      Take
                    </button>
                  )}
                  <button
                    type="button"
                    className="wms-btn small primary"
                    onClick={() => setWorking(t)}
                  >
                    Put away
                  </button>
                  <button
                    type="button"
                    className="wms-btn small"
                    title="Bins fill up: ask the rules again"
                    onClick={async () => report(await resuggest(t.id), 'Suggestions refreshed')}
                  >
                    Re-suggest
                  </button>
                </span>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Put-away"
        subtitle="Scan the label, take the units to the suggested bin and confirm. A different bin needs a reason."
        crumbs={[{ label: 'Inbound' }, { label: 'Put-away' }]}
        actions={
          <Link className="wms-btn" to="/warehouse/setup/putaway-rules">
            Put-away rules
          </Link>
        }
      />
      <InboundNav />
      <Tabs
        label="Put-away view"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Task, label, SKU, GRN or bin"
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
            emptyTitle={view === 'mine' ? 'No tasks assigned to you' : 'No put-away tasks'}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {working && <CompleteModal task={working} onClose={() => setWorking(null)} />}
    </>
  );
}

interface Split {
  binId: string;
  qty: string;
  overrideReason: string;
}

const OTHER = '__other__';

/** Confirm put-away, optionally split across bins; non-suggested bins need a reason. */
function CompleteModal({
  task,
  onClose,
}: {
  task: PutawayTaskRow;
  onClose: () => void;
}): JSX.Element {
  const report = useResultToast();
  const canForce = usePermission('wms.stock.adjust');
  const [complete, { isLoading }] = useCompletePutawayMutation();
  const overrideReasons = useReasonOptions(['override']);
  // One id per confirmation: a retried click is answered from the first result.
  const eventId = useMemo(() => clientEventId(task.taskNo), [task.taskNo]);
  const [splits, setSplits] = useState<Split[]>([
    { binId: task.suggestedBinId ?? '', qty: String(task.remaining), overrideReason: '' },
  ]);
  const [picking, setPicking] = useState<Record<number, boolean>>({});
  const [force, setForce] = useState(false);

  const total = splits.reduce((s, l) => s + (Number(l.qty) || 0), 0);
  const set = (i: number, patch: Partial<Split>): void =>
    setSplits(splits.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const problems = [
    splits.some((l) => !l.binId) ? 'Choose a bin on every line.' : null,
    splits.some((l) => !(Number(l.qty) > 0)) ? 'Quantity above 0 on every line.' : null,
    total > task.remaining + 1e-9 ? `Only ${formatQty(task.remaining)} left to put away.` : null,
    new Set(splits.map((l) => l.binId)).size !== splits.length ? 'Use each bin once.' : null,
    splits.some((l) => l.binId && l.binId !== task.suggestedBinId && !l.overrideReason)
      ? 'A bin other than the suggestion needs a reason.'
      : null,
  ].filter(Boolean) as string[];

  const submit = async (): Promise<void> => {
    if (problems.length) return;
    const result = await complete({
      id: task.id,
      lines: splits.map((l) => ({
        toBinId: l.binId,
        qty: Number(l.qty),
        overrideReason: l.binId !== task.suggestedBinId ? l.overrideReason : undefined,
      })),
      forceCapacity: force || undefined,
      clientEventId: eventId,
    });
    const r = 'data' in result ? result.data : undefined;
    const done = r?.grnPosted
      ? `${task.taskNo} done; ${task.grnNo} is fully put away`
      : r && r.remaining > 0
        ? `${formatQty(total)} put away, ${formatQty(r.remaining)} still to go`
        : `${task.taskNo} done`;
    if (report(result, done)) onClose();
  };

  return (
    <Modal
      open
      title={`Put away ${task.skuCode} · ${task.taskNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={isLoading || problems.length > 0}
            onClick={submit}
          >
            Confirm put-away
          </button>
        </>
      }
    >
      <p>
        {formatQty(task.remaining)} units from {task.fromBinCode}
        {task.batchNo ? `, batch ${task.batchNo}` : ''}.
      </p>
      {splits.map((l, i) => (
        <div key={i} className="wms-form-grid three">
          {picking[i] ? (
            <BinPicker
              locationId={task.locationId}
              label={`Bin ${i + 1}`}
              value={l.binId}
              onChange={(binId) => set(i, { binId })}
            />
          ) : (
            <Select
              label={`Bin ${i + 1}`}
              value={l.binId}
              placeholder="Choose a bin"
              options={[
                ...task.suggestions.map((s) => ({
                  value: s.binId,
                  label: `${s.binCode} · ${formatQty(s.freeUnits)} free${s.binId === task.suggestedBinId ? ' (suggested)' : ''}`,
                })),
                { value: OTHER, label: 'Another bin…' },
              ]}
              onChange={(e) =>
                e.target.value === OTHER
                  ? (setPicking({ ...picking, [i]: true }), set(i, { binId: '' }))
                  : set(i, { binId: e.target.value })
              }
            />
          )}
          <NumberInput
            label={`Units ${i + 1}`}
            value={l.qty}
            onChange={(e) => set(i, { qty: e.target.value })}
          />
          {l.binId && l.binId !== task.suggestedBinId ? (
            <Select
              label={`Reason ${i + 1}`}
              value={l.overrideReason}
              placeholder="Why not the suggested bin?"
              options={overrideReasons.map((r) => ({ value: r.code, label: r.label }))}
              onChange={(e) => set(i, { overrideReason: e.target.value })}
            />
          ) : (
            <span />
          )}
        </div>
      ))}
      {splits.length < 20 && total < task.remaining && (
        <button
          type="button"
          className="wms-btn"
          onClick={() =>
            setSplits([
              ...splits,
              { binId: '', qty: String(task.remaining - total), overrideReason: '' },
            ])
          }
        >
          Split into another bin
        </button>
      )}
      {canForce && (
        <Checkbox
          label="Allow overfilling a bin (supervisor)"
          checked={force}
          onChange={(e) => setForce(e.target.checked)}
        />
      )}
      {problems.length > 0 && (
        <ul className="wms-problems" aria-label="Before confirming">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
