import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ScanInput } from '../components/ScanInput';
import { Screen } from '../components/Shell';
import { locallyFinished, useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from '../lib/api';
import { signal } from '../lib/feedback';
import { canUseQueue, useTaskActions } from '../lib/use-task';
import type { DispatchCourier, FloorTask, FloorTaskKind } from '../lib/types';

const QUEUES: { kind: FloorTaskKind | 'move'; label: string; hint: string }[] = [
  { kind: 'receive', label: 'Receive', hint: 'Expected receipts and open GRNs' },
  { kind: 'qc', label: 'QC', hint: 'Lines waiting for quality check' },
  { kind: 'putaway', label: 'Put-away', hint: 'Received stock to shelve' },
  { kind: 'pick', label: 'Pick', hint: 'Released pick lists' },
  { kind: 'pack', label: 'Pack', hint: 'Orders ready to box' },
  { kind: 'dispatch', label: 'Dispatch', hint: 'Courier manifests' },
  { kind: 'count', label: 'Count', hint: 'Bins to count' },
  { kind: 'return', label: 'Return', hint: 'Returns and RTOs to grade' },
  { kind: 'move', label: 'Move', hint: 'Bin to bin' },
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
          {QUEUES.filter((q) => canUseQueue(q.kind, perms)).map((q) => {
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
  pack: 'Pack',
  dispatch: 'Dispatch',
  count: 'Count',
  return: 'Return',
};

/** A task row for work opened by scan or from the courier list rather than the task list. */
function adHocTask(kind: FloorTaskKind, id: string, ref: string, known: FloorTask[]): FloorTask {
  return (
    known.find((t) => t.kind === kind && t.id === id) ?? {
      kind,
      id,
      ref,
      title: '',
      detail: '',
      qty: null,
      open: true,
      claimedBy: null,
      updatedAt: new Date().toISOString(),
    }
  );
}

/** Pack queue: scan a tote or order to open it (online: any order; offline: the cached tasks). */
function PackOpener({ tasks }: { tasks: FloorTask[] }) {
  const f = useFloor();
  const { start } = useTaskActions();
  const [error, setError] = useState<string | null>(null);

  const open = async (code: string) => {
    setError(null);
    const c = code.trim().toUpperCase();
    const local = tasks.find(
      (t) =>
        t.kind === 'pack' &&
        (t.id.toUpperCase() === c ||
          t.ref.toUpperCase() === c ||
          t.detail
            .toUpperCase()
            .split(/[\s,·]+/)
            .includes(c)),
    );
    try {
      const s = await f.api.packSession(code.trim());
      await start(adHocTask('pack', s.order.id, s.order.orderNo ?? s.order.orderId, tasks));
      return;
    } catch (e) {
      f.handleError(e);
      if (!isOffline(e)) {
        signal('error');
        setError(floorErrorMessage(e));
        return;
      }
    }
    if (local) return void start(local);
    signal('error');
    setError(`${code.trim()} is not in the pack queue on this device (offline).`);
  };

  return (
    <>
      <ScanInput prompt="Scan tote or order" onScan={(c) => void open(c)} />
      {error && <p className="fl-error-text">{error}</p>}
    </>
  );
}

/** Dispatch queue: open (or create) the courier's manifest; needs a connection. */
function CourierList({ tasks }: { tasks: FloorTask[] }) {
  const f = useFloor();
  const { start } = useTaskActions();
  const [couriers, setCouriers] = useState<DispatchCourier[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    f.api
      .dispatchCouriers()
      .then((res) => live && setCouriers(res))
      .catch((e) => {
        f.handleError(e);
        if (live)
          setError(isOffline(e) ? 'Offline: courier list unavailable.' : floorErrorMessage(e));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = async (c: DispatchCourier) => {
    setError(null);
    try {
      const m = c.openManifestId
        ? { id: c.openManifestId, manifestNo: c.openManifestNo ?? c.openManifestId }
        : await f.api.openManifest(c.courierAccountId);
      await start(adHocTask('dispatch', m.id, m.manifestNo, tasks));
    } catch (e) {
      f.handleError(e);
      signal('error');
      setError(floorErrorMessage(e));
    }
  };

  return (
    <section>
      <h2>Couriers</h2>
      {error && <p className="fl-error-text">{error}</p>}
      {couriers && !couriers.length && <p className="fl-empty">No packed packages waiting.</p>}
      <ul className="fl-tasks">
        {(couriers ?? []).map((c) => (
          <li key={c.courierAccountId}>
            <button type="button" className="fl-task" onClick={() => void open(c)}>
              <span className="fl-task-ref">{c.courierAccountId}</span>
              <span className="fl-task-title">
                {c.openManifestNo ? `Open manifest ${c.openManifestNo}` : 'Start a manifest'}
              </span>
              <span className="fl-task-detail">{c.packedPackages} packed package(s)</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Return queue: scan any parcel (AWB / order) to receive it, expected or not. */
function ReturnOpener() {
  const f = useFloor();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const open = (code: string) => {
    if (f.blocked) {
      signal('error');
      setError(
        `No sync for ${f.policy.offlineBlockHours} hours: connect and sync before starting new tasks.`,
      );
      return;
    }
    navigate(`/floor/task/return/new?code=${encodeURIComponent(code.trim())}`);
  };
  return (
    <>
      <ScanInput prompt="Scan AWB or order" onScan={open} />
      {error && <p className="fl-error-text">{error}</p>}
    </>
  );
}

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
      {kind === 'pack' && <PackOpener tasks={tasks} />}
      {kind === 'return' && <ReturnOpener />}
      <TaskList tasks={tasks} onPick={(t) => void start(t)} />
      {kind === 'dispatch' && <CourierList tasks={tasks} />}
    </Screen>
  );
}
