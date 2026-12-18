import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { CountTaskRow, PicklistRow } from '../../api/types';
import {
  useAssignPicklistMutation,
  useCountTasksQuery,
  usePicklistsQuery,
  useUsersQuery,
} from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Tabs,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { OutboundNav, OutboundStatus, PickProgress } from './OutboundKit';

type View = 'mine' | 'unassigned' | 'open' | 'closed' | 'counts';

const VIEWS: { value: View; label: string }[] = [
  { value: 'mine', label: 'My lists' },
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'open', label: 'All open' },
  { value: 'closed', label: 'Done' },
  { value: 'counts', label: 'Short picks · count tasks' },
];

/**
 * Pick lists (spec §7.3, task.md P7-FE-01): assignment, progress, and the count tasks short
 * picks open on their bins. Picking itself happens on the handheld (`/floor`, Pick).
 */
export function PicklistsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:asc' });
  const canExecute = usePermission('wms.picking.execute');
  const canAssign = usePermission('wms.picking.assign');
  const view = (list.get('view') || (canExecute ? 'mine' : 'open')) as View;
  const [assigning, setAssigning] = useState<PicklistRow | null>(null);
  const [assign] = useAssignPicklistMutation();
  const report = useResultToast();
  const counts = view === 'counts';
  const picklists = usePicklistsQuery(
    {
      ...list.query(['q', 'kind']),
      location_id: locationId || undefined,
      state_group: view === 'closed' ? 'closed' : 'open',
      assigned: view === 'mine' ? 'me' : view === 'unassigned' ? 'unassigned' : undefined,
    },
    { skip: counts },
  );
  const countTasks = useCountTasksQuery(
    {
      ...list.query(['q']),
      sort: 'created_at:desc',
      location_id: locationId || undefined,
      source: 'short_pick',
    },
    { skip: !counts },
  );

  const columns: Column<PicklistRow>[] = [
    {
      key: 'picklist_no',
      header: 'Pick list',
      sortable: true,
      render: (p) => (
        <>
          <Link to={`/warehouse/outbound/picklists/${p.id}`}>{p.picklistNo}</Link>
          <div className="wms-muted">
            <Link to={`/warehouse/outbound/waves/${p.waveId}`}>{p.waveNo}</Link>
          </div>
        </>
      ),
    },
    { key: 'kind', header: 'Mode', sortable: true, render: (p) => humanise(p.kind) },
    {
      key: 'size',
      header: 'Orders · bins',
      numeric: true,
      render: (p) => (
        <>
          {formatQty(p.orderCount)} <span className="wms-muted">· {formatQty(p.binCount)}</span>
        </>
      ),
    },
    {
      key: 'progress',
      header: 'Picked',
      render: (p) => (
        <PickProgress units={p.unitCount} picked={p.unitsPicked} short={p.unitsShort} />
      ),
    },
    {
      key: 'totes',
      header: 'Totes',
      render: (p) => (p.toteCodes?.length ? p.toteCodes.join(', ') : '—'),
    },
    {
      key: 'assigned',
      header: 'Picker',
      render: (p) => (
        <>
          {p.assignedToName ?? 'Unassigned'}
          {p.startedAt && <div className="wms-muted">started {formatDateTime(p.startedAt)}</div>}
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (p) => <OutboundStatus status={p.status} />,
    },
    ...(canExecute || canAssign
      ? [
          {
            key: 'actions',
            header: '',
            render: (p: PicklistRow) =>
              ['open', 'assigned', 'in_progress'].includes(p.status) ? (
                <span className="wms-row-actions">
                  {canExecute && !p.assignedTo && (
                    <button
                      type="button"
                      className="wms-btn small"
                      onClick={async () =>
                        report(await assign({ id: p.id }), `${p.picklistNo} is yours`)
                      }
                    >
                      Take
                    </button>
                  )}
                  {canAssign && (
                    <button type="button" className="wms-btn small" onClick={() => setAssigning(p)}>
                      {p.assignedTo ? 'Reassign' : 'Assign'}
                    </button>
                  )}
                </span>
              ) : null,
          },
        ]
      : []),
  ];

  const countColumns: Column<CountTaskRow>[] = [
    { key: 'task_no', header: 'Count task', render: (c) => c.taskNo },
    { key: 'bin', header: 'Bin', render: (c) => c.binCode },
    { key: 'reason', header: 'Short-pick reason', render: (c) => c.reasonCode ?? '—' },
    { key: 'note', header: 'Note', render: (c) => c.note ?? '—' },
    { key: 'created_at', header: 'Opened', render: (c) => formatDateTime(c.createdAt) },
    { key: 'status', header: 'Status', render: (c) => <OutboundStatus status={c.status} /> },
  ];

  const active = counts ? countTasks : picklists;

  return (
    <>
      <PageHeader
        title="Pick lists"
        subtitle="Assign lists to pickers and follow progress. Short picks hold the missing units and open a count task on the bin."
        crumbs={[{ label: 'Outbound' }, { label: 'Pick lists' }]}
      />
      <OutboundNav />
      <Tabs
        label="Pick list view"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar
        activeCount={(list.get('q') ? 1 : 0) + (list.get('kind') ? 1 : 0)}
        onClear={() => list.set({ q: '', kind: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder={counts ? 'Task or bin' : 'Pick list or wave'}
        />
        {!counts && (
          <Select
            label="Mode"
            value={list.get('kind')}
            placeholder="Any"
            options={[
              { value: 'single', label: 'Single' },
              { value: 'batch', label: 'Batch' },
              { value: 'cluster', label: 'Cluster' },
            ]}
            onChange={(e) => list.set({ kind: e.target.value })}
          />
        )}
      </FilterBar>
      {active.error ? (
        <ErrorState
          message={(active.error as { message?: string }).message ?? 'Request failed'}
          onRetry={active.refetch}
        />
      ) : (
        <>
          {counts ? (
            <DataTable
              columns={countColumns}
              rows={countTasks.data?.data}
              rowKey={(c) => c.id}
              loading={countTasks.isFetching && !countTasks.data}
              emptyTitle="No count tasks from short picks"
              emptyHint="A short pick opens one count task per bin; counting arrives in P9."
            />
          ) : (
            <DataTable
              columns={columns}
              rows={picklists.data?.data}
              rowKey={(p) => p.id}
              loading={picklists.isFetching && !picklists.data}
              sort={list.sort}
              onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
              emptyTitle={view === 'mine' ? 'No pick lists assigned to you' : 'No pick lists'}
              emptyHint="Pick lists are created when a wave is released."
            />
          )}
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={active.data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {assigning && <AssignModal picklist={assigning} onClose={() => setAssigning(null)} />}
    </>
  );
}

/**
 * Assign a pick list to a picker (supervisor). The people list needs `wms.setup.manage`
 * (`/wms/users`); without it a supervisor can still take the list themselves.
 */
export function AssignModal({
  picklist,
  onClose,
}: {
  picklist: Pick<PicklistRow, 'id' | 'picklistNo' | 'locationId' | 'assignedTo'>;
  onClose: () => void;
}): JSX.Element {
  const canListUsers = usePermission('wms.setup.manage');
  const { data: users } = useUsersQuery(undefined, { skip: !canListUsers });
  const [assign, { isLoading }] = useAssignPicklistMutation();
  const report = useResultToast();
  const [userId, setUserId] = useState('');
  const options = (users ?? [])
    .filter(
      (u) =>
        u.isActive &&
        u.assignments.some(
          (a) => a.isActive && (a.locationId === null || a.locationId === picklist.locationId),
        ),
    )
    .map((u) => ({ value: u.userId, label: `${u.displayName} (${u.employeeCode})` }));

  const submit = async (id?: string): Promise<void> => {
    const res = await assign({ id: picklist.id, userId: id });
    const name = 'data' in res && res.data ? res.data.assignedToName : '';
    if (report(res, `${picklist.picklistNo} assigned to ${name}`)) onClose();
  };

  return (
    <Modal
      open
      title={`Assign ${picklist.picklistNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn"
            disabled={isLoading}
            onClick={() => void submit()}
          >
            Assign to me
          </button>
          {canListUsers && (
            <button
              type="button"
              className="wms-btn primary"
              disabled={!userId || isLoading}
              onClick={() => void submit(userId)}
            >
              Assign
            </button>
          )}
        </>
      }
    >
      {canListUsers ? (
        <Select
          label="Picker"
          value={userId}
          placeholder="Choose a person"
          options={options}
          onChange={(e) => setUserId(e.target.value)}
        />
      ) : (
        <p className="wms-muted">
          Choosing another person needs access to Users &amp; roles. You can take the list yourself.
        </p>
      )}
    </Modal>
  );
}
