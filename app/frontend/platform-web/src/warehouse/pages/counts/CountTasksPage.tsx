import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { CountTask } from '../../api/types';
import {
  useClaimCountTaskMutation,
  useCountTasksQuery,
  useCreateCountTasksMutation,
} from '../../api/warehouseApi';
import {
  Checkbox,
  Column,
  DataTable,
  Drawer,
  ErrorState,
  FilterBar,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Tabs,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { BinPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, useListParams } from '../page-utils';
import { ActionError, P9Status } from '../P9Kit';
import { P9_LABELS } from '../p9-utils';
import { RequireLocation } from '../RequireLocation';
import { CountsNav } from './CountsKit';

type View = 'open' | 'in_progress' | 'submitted' | 'recounts' | 'all';
const VIEWS: { value: View; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'recounts', label: 'Recounts' },
  { value: 'all', label: 'All' },
];

/**
 * Count tasks (spec §7.7): one bin each, from a plan, a short pick or created by hand. Claim a
 * task to count it at the desk; floor counters pull them on the device.
 */
export function CountTasksPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const navigate = useNavigate();
  const list = useListParams({ sort: 'created_at:desc' });
  const canManage = usePermission('wms.counts.manage');
  const canExecute = usePermission('wms.counts.execute');
  const view = (list.get('view') || 'open') as View;
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [claim, { isLoading: claiming }] = useClaimCountTaskMutation();
  const { data, isFetching, error, refetch } = useCountTasksQuery({
    ...list.query(['q', 'source', 'plan_id', 'assigned']),
    location_id: locationId || undefined,
    status: view === 'all' || view === 'recounts' ? undefined : view,
    recount: view === 'recounts' ? 'true' : undefined,
  });

  const doClaim = async (t: CountTask): Promise<void> => {
    const result = await claim(t.id);
    const err = resultError(result);
    setFailure(err);
    if (!err) navigate(`/warehouse/counts/tasks/${t.id}`);
  };

  const columns: Column<CountTask>[] = [
    {
      key: 'task_no',
      header: 'Task',
      render: (t) => (
        <>
          <Link to={`/warehouse/counts/tasks/${t.id}`}>{t.taskNo}</Link>
          {t.recountOfNo && <div className="wms-muted">Recount of {t.recountOfNo}</div>}
        </>
      ),
    },
    {
      key: 'bin',
      header: 'Bin',
      render: (t) => (
        <>
          {t.binCode}
          <div className="wms-muted">{t.zoneCode}</div>
        </>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      render: (t) => (
        <>
          {P9_LABELS[t.source] ?? (t.source === 'plan' ? 'Plan' : 'Manual')}
          <div className="wms-muted">{t.planName ?? t.sourceRef ?? ''}</div>
        </>
      ),
    },
    { key: 'mode', header: 'Mode', render: (t) => (t.blind ? 'Blind' : 'Informed') },
    {
      key: 'assigned',
      header: 'Counter',
      render: (t) => t.assignedToName ?? t.countedByName ?? <span className="wms-muted">—</span>,
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      render: (t) => formatDateTime(t.createdAt),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => (
        <>
          <P9Status status={t.status} />
          {t.varianceLines > 0 && <div className="wms-muted">{t.varianceLines} variance(s)</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (t) =>
        canExecute && t.status === 'open' ? (
          <button
            type="button"
            className="wms-btn"
            disabled={claiming}
            onClick={() => void doClaim(t)}
          >
            Claim
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Count tasks"
        subtitle="Bins to count. Over-tolerance variances on a first count get a recount by someone else."
        crumbs={[{ label: 'Counts' }, { label: 'Count tasks' }]}
        actions={
          canManage && (
            <button type="button" className="wms-btn primary" onClick={() => setCreating(true)}>
              Count bins now
            </button>
          )
        }
      />
      <CountsNav />
      <Tabs label="Task status" tabs={VIEWS} value={view} onChange={(v) => list.set({ view: v })} />
      <FilterBar
        activeCount={
          (list.get('q') ? 1 : 0) +
          (list.get('source') ? 1 : 0) +
          (list.get('assigned') ? 1 : 0) +
          (list.get('plan_id') ? 1 : 0)
        }
        onClear={() => list.set({ q: '', source: '', assigned: '', plan_id: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Task or bin"
        />
        <select
          aria-label="Source"
          value={list.get('source')}
          onChange={(e) => list.set({ source: e.target.value })}
        >
          <option value="">All sources</option>
          <option value="plan">Plan</option>
          <option value="manual">Manual</option>
          <option value="short_pick">Short pick</option>
        </select>
        <select
          aria-label="Counter"
          value={list.get('assigned')}
          onChange={(e) => list.set({ assigned: e.target.value })}
        >
          <option value="">Anyone</option>
          <option value="me">Mine</option>
          <option value="unassigned">Unassigned</option>
        </select>
      </FilterBar>
      {failure && <ActionError message={failure} />}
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
            emptyTitle="No count tasks"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {creating && (
        <Drawer open title="Count bins now" onClose={() => setCreating(false)}>
          <RequireLocation>
            {(loc) => <ManualTaskForm locationId={loc} onDone={() => setCreating(false)} />}
          </RequireLocation>
        </Drawer>
      )}
    </>
  );
}

function ManualTaskForm({
  locationId,
  onDone,
}: {
  locationId: string;
  onDone: () => void;
}): JSX.Element {
  const toast = useToast();
  const [create, { isLoading }] = useCreateCountTasksMutation();
  const [bins, setBins] = useState<{ id: string; code: string }[]>([]);
  const [pick, setPick] = useState('');
  const [blind, setBlind] = useState(true);
  const [tolerance, setTolerance] = useState('');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    const result = await create({
      locationId,
      binIds: bins.map((b) => b.id),
      blind,
      ...(tolerance ? { tolerancePct: Number(tolerance) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      toast(`${result.data.created} count task(s) created`, 'success');
      onDone();
    }
  };

  return (
    <form
      aria-label="Manual count"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {failure && <ActionError message={failure} />}
      <BinPicker
        locationId={locationId}
        label="Add bin"
        value={pick}
        onChange={(id, code) => {
          setPick('');
          if (id && !bins.some((b) => b.id === id))
            setBins((b) => [...b, { id, code: code ?? id.slice(0, 8) }]);
        }}
      />
      {bins.length > 0 && (
        <ul className="wms-trail" aria-label="Bins to count">
          {bins.map((b) => (
            <li key={b.id}>
              {b.code}{' '}
              <button
                type="button"
                className="wms-link"
                onClick={() => setBins((all) => all.filter((x) => x.id !== b.id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <Checkbox label="Blind count" checked={blind} onChange={(e) => setBlind(e.target.checked)} />
      <NumberInput
        label="Variance tolerance % (blank = warehouse default)"
        min={0}
        step="0.1"
        value={tolerance}
        onChange={(e) => setTolerance(e.target.value)}
      />
      <TextInput
        label="Note (optional)"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="wms-form-actions">
        <button type="button" className="wms-btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="wms-btn primary" disabled={!bins.length || isLoading}>
          Create {bins.length || ''} task(s)
        </button>
      </div>
    </form>
  );
}
