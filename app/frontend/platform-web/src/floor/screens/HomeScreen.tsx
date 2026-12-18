import { Link, useNavigate, useParams } from 'react-router-dom';
import { Screen } from '../components/Shell';
import { locallyFinished, useFloor } from '../floor-state';
import { QUEUE_PERMISSION, useTaskActions } from '../lib/use-task';
import type { FloorTask, FloorTaskKind } from '../lib/types';

const QUEUES: { kind: FloorTaskKind | 'move'; label: string; hint: string }[] = [
  { kind: 'receive', label: 'Receive', hint: 'Expected receipts and open GRNs' },
  { kind: 'qc', label: 'QC', hint: 'Lines waiting for quality check' },
  { kind: 'putaway', label: 'Put-away', hint: 'Received stock to shelve' },
  { kind: 'pick', label: 'Pick', hint: 'Released pick lists' },
  { kind: 'move', label: 'Move', hint: 'Bin to bin' },
];

/** Arrive with later phases (task.md §11): shown so the floor knows they are coming. */
const LATER = [
  { label: 'Pack', phase: 'P8' },
  { label: 'Count', phase: 'P9' },
  { label: 'Return', phase: 'P9' },
];

function useVisibleTasks(): FloorTask[] {
  const f = useFloor();
  const done = locallyFinished(f.pending);
  return (f.boot?.tasks ?? []).filter((t) => t.open && !done.has(t.id));
}

/** Home (task.md §11): my tasks, pullable queues with counts, sync status. */
export function HomeScreen() {
  const f = useFloor();
  const navigate = useNavigate();
  const { start } = useTaskActions();
  const tasks = useVisibleTasks();
  const perms = f.session?.user.permissions ?? [];
  const mine = tasks.filter((t) => t.claimedBy?.mine);

  return (
    <Screen
      title="Home"
      footer={
        <>
          <Link className="fl-btn" to="/floor/lookup">
            Lookup
          </Link>
          <Link className="fl-btn" to="/floor/exceptions">
            Exceptions{f.exceptions.length ? ` (${f.exceptions.length})` : ''}
          </Link>
          <Link className="fl-btn" to="/floor/settings">
            Settings
          </Link>
        </>
      }
    >
      {f.blocked && (
        <div className="fl-block" role="alert">
          <b>Sync needed.</b> This device has not synced for {f.policy.offlineBlockHours} hours or
          more. New tasks are blocked until it does.
          <button className="fl-btn primary" type="button" onClick={() => void f.syncNow()}>
            Sync now
          </button>
        </div>
      )}
      {!f.persistent && (
        <p className="fl-warn-text">
          This browser has no offline storage: unsent work is lost if the app is closed.
        </p>
      )}

      {mine.length > 0 && (
        <section>
          <h2>My tasks</h2>
          <TaskList tasks={mine} onPick={(t) => void start(t)} />
        </section>
      )}

      <section>
        <h2>Queues</h2>
        <div className="fl-tiles">
          {QUEUES.filter((q) => perms.includes(QUEUE_PERMISSION[q.kind])).map((q) => {
            const count = q.kind === 'move' ? null : tasks.filter((t) => t.kind === q.kind).length;
            return (
              <button
                key={q.kind}
                type="button"
                className="fl-tile"
                disabled={q.kind === 'move' && f.blocked}
                onClick={() =>
                  navigate(q.kind === 'move' ? '/floor/move' : `/floor/queue/${q.kind}`)
                }
              >
                <span className="fl-tile-label">{q.label}</span>
                {count !== null && <span className="fl-tile-count">{count}</span>}
                <span className="fl-tile-hint">{q.hint}</span>
              </button>
            );
          })}
          {LATER.map((q) => (
            <button key={q.label} type="button" className="fl-tile" disabled>
              <span className="fl-tile-label">{q.label}</span>
              <span className="fl-tile-hint">Coming in {q.phase}</span>
            </button>
          ))}
        </div>
      </section>
      <button
        className="fl-btn block"
        type="button"
        disabled={f.syncing}
        onClick={() => void f.syncNow()}
      >
        {f.syncing ? 'Syncing…' : 'Sync now'}
      </button>
    </Screen>
  );
}

function TaskList({ tasks, onPick }: { tasks: FloorTask[]; onPick(task: FloorTask): void }) {
  if (!tasks.length) return <p className="fl-empty">Nothing waiting here.</p>;
  return (
    <ul className="fl-tasks">
      {tasks.map((t) => (
        <li key={`${t.kind}|${t.id}`}>
          <button type="button" className="fl-task" onClick={() => onPick(t)}>
            <span className="fl-task-ref">{t.ref}</span>
            <span className="fl-task-title">{t.title}</span>
            <span className="fl-task-detail">
              {t.detail}
              {t.qty !== null ? ` · ${t.qty} units` : ''}
            </span>
            {t.claimedBy && (
              <span className={`fl-chip ${t.claimedBy.mine ? 'mine' : 'taken'}`}>
                {t.claimedBy.mine ? 'Mine' : 'Taken'}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

const QUEUE_TITLE: Record<FloorTaskKind, string> = {
  receive: 'Receive',
  qc: 'QC',
  putaway: 'Put-away',
  pick: 'Pick',
};

/** One queue; every task starts with a tap or a scan of its reference. */
export function QueueScreen() {
  const f = useFloor();
  const navigate = useNavigate();
  const { kind = 'receive' } = useParams<{ kind: FloorTaskKind }>();
  const { start } = useTaskActions();
  const tasks = useVisibleTasks().filter((t) => t.kind === kind);

  return (
    <Screen title={QUEUE_TITLE[kind] ?? 'Queue'} onBack={() => navigate('/floor')}>
      {kind === 'receive' && (
        <button
          className="fl-btn block"
          type="button"
          disabled={f.blocked}
          onClick={() => navigate('/floor/receive/blind')}
        >
          Blind receipt (no expected receipt)
        </button>
      )}
      <TaskList tasks={tasks} onPick={(t) => void start(t)} />
    </Screen>
  );
}
