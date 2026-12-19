import { useParams } from 'react-router-dom';
import { useFloor } from '../floor-state';
import type { FloorTask, FloorTaskKind } from './types';

/** The task named in `/floor/task/:kind/:id`, from the cached task list. */
export function useCurrentTask(kind: FloorTaskKind): {
  id: string | undefined;
  task: FloorTask | undefined;
} {
  const f = useFloor();
  const { id } = useParams<{ id: string }>();
  const task = f.boot?.tasks.find((t) => t.kind === kind && t.id === id);
  return { id, task };
}

/** `"SKU-01 · Name"` → `"SKU-01"` (QC and put-away task titles). */
export const skuCodeOf = (title: string): string => title.split(' · ')[0]?.trim() ?? '';

/** `"to A-01-01"` → `"A-01-01"`; `"no suggestion"` → null (put-away task detail). */
export const suggestedBinOf = (detail: string): string | null =>
  detail.startsWith('to ') ? detail.slice(3).trim() : null;

/** Expected receipts show `expected <date>`; open GRNs show their status. */
export const isExpectation = (task: FloorTask): boolean => task.detail.startsWith('expected ');
