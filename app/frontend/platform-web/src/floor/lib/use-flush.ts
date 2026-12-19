import { useCallback } from 'react';
import { useFloor } from '../floor-state';
import type { FloorTaskKind } from './types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends this task's waiting outbox events before an online-only step (label printing, weight
 * override, manifest close), so the server has every scan first. Resolves true when nothing of
 * the task is left pending; false when the server could not be reached in time.
 */
export function useFlushTask(taskKind: FloorTaskKind, taskId: string) {
  const f = useFloor();
  return useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 8; attempt++) {
      await f.syncNow(true);
      const left = (await f.store.listEvents()).filter(
        (e) => e.status === 'pending' && e.taskKind === taskKind && e.taskId === taskId,
      );
      if (!left.length) return true;
      await sleep(150);
    }
    return false;
  }, [f, taskKind, taskId]);
}
