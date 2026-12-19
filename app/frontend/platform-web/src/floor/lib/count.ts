import type { FloorCountTask } from './types';

/**
 * Cycle count on the device (P9-FL-01, task.md §7.9 / §11 Count). The task is cached when it
 * is opened; counts then accumulate here per SKU and batch, fully offline, and "Bin done"
 * sends them as one `count.submit` (evaluated by the server as of the event's occurredAt).
 * Blind tasks never carry expected quantities, so nothing here can show them.
 */

export const countCacheKey = (taskId: string): string => `count:${taskId}`;

export interface CountEntry {
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  qty: number;
}

export interface CountWork {
  task: FloorCountTask;
  /** The bin label was scanned (every count starts at the bin). */
  binConfirmed: boolean;
  counts: CountEntry[];
}

export const entryKey = (e: { skuId: string; batchId?: string | null; batchNo?: string | null }) =>
  `${e.skuId}|${e.batchId ?? ''}|${(e.batchNo ?? '').toUpperCase()}`;

const round = (n: number) => +n.toFixed(3);

export function startCount(task: FloorCountTask, cached?: CountWork | null): CountWork {
  // A fresh copy of the task keeps whatever was already counted on this device.
  return cached && cached.task.id === task.id
    ? { ...cached, task }
    : { task, binConfirmed: false, counts: [] };
}

/** Adds counted units (`mode: 'add'`) or sets the count for that SKU / batch (`'set'`). */
export function applyCount(
  work: CountWork,
  entry: Omit<CountEntry, 'qty'>,
  qty: number,
  mode: 'add' | 'set' = 'add',
): CountWork {
  const key = entryKey(entry);
  const found = work.counts.find((c) => entryKey(c) === key);
  const counts = found
    ? work.counts.map((c) =>
        entryKey(c) === key ? { ...c, qty: round(mode === 'add' ? c.qty + qty : qty) } : c,
      )
    : [...work.counts, { ...entry, qty: round(qty) }];
  return { ...work, counts };
}

export function removeCount(work: CountWork, key: string): CountWork {
  return { ...work, counts: work.counts.filter((c) => entryKey(c) !== key) };
}

export const unitsCounted = (work: CountWork): number =>
  round(work.counts.reduce((s, c) => s + c.qty, 0));

/**
 * The batch a scan counts against: the GS1 batch when the label carries one (matched to an
 * expected batch for its id), else the only expected batch of that SKU; `ambiguous` when the
 * SKU sits in the bin under several batches and the label names none.
 */
export function resolveBatch(
  task: FloorCountTask,
  skuId: string,
  scannedBatch: string | undefined,
  batchTracked: boolean,
): { batchId: string | null; batchNo: string | null; ambiguous: boolean; options: string[] } {
  const batches = task.expected.filter((e) => e.skuId === skuId && (e.batchId || e.batchNo));
  const options = batches.map((b) => b.batchNo ?? '').filter(Boolean);
  if (scannedBatch) {
    const hit = batches.find((b) => (b.batchNo ?? '').toUpperCase() === scannedBatch.toUpperCase());
    return {
      batchId: hit?.batchId ?? null,
      batchNo: hit?.batchNo ?? scannedBatch,
      ambiguous: false,
      options,
    };
  }
  if (batches.length === 1)
    return {
      batchId: batches[0].batchId,
      batchNo: batches[0].batchNo,
      ambiguous: false,
      options,
    };
  return {
    batchId: null,
    batchNo: null,
    ambiguous: batchTracked && batches.length > 1,
    options,
  };
}

export interface CountRow {
  key: string;
  skuCode: string;
  skuName: string;
  batchNo: string | null;
  counted: number;
  /** Only on informed tasks. */
  expected: number | null;
  variance: number | null;
}

/**
 * What the screen lists. Blind: only what was counted. Informed: every expected position and
 * every counted one, expected vs counted.
 */
export function countRows(work: CountWork): CountRow[] {
  const rows = new Map<string, CountRow>();
  if (!work.task.blind)
    for (const e of work.task.expected) {
      const expected = e.expectedQty ?? 0;
      rows.set(entryKey(e), {
        key: entryKey(e),
        skuCode: e.skuCode,
        skuName: e.skuName,
        batchNo: e.batchNo,
        counted: 0,
        expected,
        variance: round(-expected),
      });
    }
  for (const c of work.counts) {
    // A count with no batch id but a batch no. matches the expected row by batch no.
    const key =
      [...rows.keys()].find(
        (k) =>
          k === entryKey(c) ||
          (!c.batchId &&
            c.batchNo &&
            k.startsWith(`${c.skuId}|`) &&
            k.endsWith(`|${c.batchNo.toUpperCase()}`)),
      ) ?? entryKey(c);
    const row = rows.get(key);
    if (row) {
      const counted = round(row.counted + c.qty);
      rows.set(key, {
        ...row,
        counted,
        variance: row.expected === null ? null : round(counted - row.expected),
      });
    } else
      rows.set(key, {
        key,
        skuCode: c.skuCode,
        skuName: c.skuName,
        batchNo: c.batchNo,
        counted: c.qty,
        expected: work.task.blind ? null : 0,
        variance: work.task.blind ? null : c.qty,
      });
  }
  return [...rows.values()];
}

/** `count.submit` payload. Nothing counted means an empty bin (confirmed on the screen). */
export function countSubmitPayload(work: CountWork): {
  lines: { skuId: string; batchId?: string; batchNo?: string; countedQty: number }[];
  emptyBin?: boolean;
} {
  const lines = work.counts.map((c) => ({
    skuId: c.skuId,
    ...(c.batchId ? { batchId: c.batchId } : {}),
    ...(c.batchNo && !c.batchId ? { batchNo: c.batchNo } : {}),
    countedQty: c.qty,
  }));
  return unitsCounted(work) > 0 ? { lines } : { lines: [], emptyBin: true };
}
