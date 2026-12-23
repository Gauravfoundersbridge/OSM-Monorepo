import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from './api';
import { signal } from './feedback';
import type { FloorTask, FloorTaskKind } from './types';

/** Permission behind each queue (same map as the server's TASK_PERMISSION / EVENT_PERMISSION). */
export const QUEUE_PERMISSION: Record<FloorTaskKind | 'move', string> = {
  receive: 'wms.inbound.receive',
  qc: 'wms.inbound.qc',
  putaway: 'wms.putaway.execute',
  pick: 'wms.picking.execute',
  pack: 'wms.packing.execute',
  dispatch: 'wms.dispatch.scan',
  count: 'wms.counts.execute',
  return: 'wms.returns.grade',
  move: 'wms.stock.move',
};

/** Queues that need more than one permission (a return is received and graded in one go). */
const EXTRA_PERMISSIONS: Partial<Record<FloorTaskKind | 'move', string[]>> = {
  return: ['wms.returns.receive'],
};

export const canUseQueue = (kind: FloorTaskKind | 'move', permissions: string[]): boolean =>
  [QUEUE_PERMISSION[kind], ...(EXTRA_PERMISSIONS[kind] ?? [])].every((p) =>
    permissions.includes(p),
  );

/**
 * Claim and release (task.md §7.9: the first server-accepted claim wins). Offline, a task can
 * still be started; the server settles any clash when the events sync.
 */
export function useTaskActions() {
  const f = useFloor();
  const navigate = useNavigate();

  const start = useCallback(
    async (task: FloorTask) => {
      if (f.blocked) {
        signal('error');
        f.setNotice({
          kind: 'error',
          text: `No sync for ${f.policy.offlineBlockHours} hours: connect and sync before starting new tasks.`,
        });
        return;
      }
      if (task.claimedBy && !task.claimedBy.mine) {
        signal('error');
        f.setNotice({ kind: 'error', text: `${task.ref} is already taken by someone else.` });
        return;
      }
      try {
        await f.api.claim(task.kind, task.id);
      } catch (error) {
        if (!isOffline(error)) {
          signal('error');
          f.handleError(error);
          f.setNotice({ kind: 'error', text: floorErrorMessage(error) });
          void f.syncNow(true);
          return;
        }
        f.handleError(error);
      }
      signal('success');
      navigate(`/floor/task/${task.kind}/${task.id}`);
    },
    [f, navigate],
  );

  /**
   * Pause (the only way out of a task) or finish. Finishing releases the claim too: the server
   * closes claims on finished GRNs, QC lines and put-aways itself, but not on expected receipts.
   * Offline, the release is skipped and the claim is closed when the work syncs or is released.
   */
  const leave = useCallback(
    async (task: FloorTask | undefined, reason: 'done' | 'paused' | 'problem') => {
      if (task)
        try {
          await f.api.release(task.kind, task.id, reason);
        } catch (error) {
          f.handleError(error);
        }
      navigate('/floor');
    },
    [f, navigate],
  );

  return { start, leave };
}
