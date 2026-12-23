import { useEffect, useRef, useState } from 'react';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from '../lib/api';
import { findBin, findSku } from '../lib/barcode';
import {
  applyCount,
  countCacheKey,
  countRows,
  countSubmitPayload,
  entryKey,
  removeCount,
  resolveBatch,
  startCount,
  unitsCounted,
  type CountEntry,
  type CountWork,
} from '../lib/count';
import type { FloorCountTask } from '../lib/types';
import { useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useTaskActions } from '../lib/use-task';

type Step =
  | { kind: 'count' }
  | {
      kind: 'qty';
      entry: Omit<CountEntry, 'qty'>;
      qty: number;
      mode: 'add' | 'set';
      batchOptions: string[];
      needsBatch: boolean;
    }
  | { kind: 'empty' };

/**
 * Count (task.md §11, P9-FL-01): scan bin → scan item → qty → next item → Bin done (an empty
 * bin is confirmed). The task is cached on the device and counts build up there, so the whole
 * bin can be counted offline; "Bin done" queues one `count.submit` (the server evaluates it as
 * of the moment it was done). Blind tasks never show expected quantities.
 */
export function CountScreen() {
  const f = useFloor();
  const { id = '', task } = useCurrentTask('count');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const [work, setWork] = useState<CountWork | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'count' });
  const [busy, setBusy] = useState(false);
  const workRef = useRef<CountWork | null>(null);
  workRef.current = work;

  useEffect(() => {
    let live = true;
    void (async () => {
      const cached = (await f.store.get<CountWork>(countCacheKey(id))) ?? null;
      try {
        const fresh: FloorCountTask = await f.api.countTask(id);
        const next = startCount(fresh, cached);
        await f.store.set(countCacheKey(id), next);
        if (live) setWork(next);
        return;
      } catch (error) {
        f.handleError(error);
        if (!isOffline(error) && !cached) {
          if (live) setLoadError(floorErrorMessage(error));
          return;
        }
      }
      if (!live) return;
      if (cached) setWork(cached);
      else setLoadError('This count is not on the device yet. Open it once while online.');
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const save = (next: CountWork) => {
    workRef.current = next;
    setWork(next);
    void f.store.set(countCacheKey(id), next);
  };

  if (!task)
    return (
      <Screen title="Count" onBack={() => void leave(undefined, 'paused')}>
        <p className="fl-empty">This count is no longer open. Go back and pick another.</p>
      </Screen>
    );

  const pause = () => void leave(task, 'paused');
  if (!work)
    return (
      <Screen title={`Count ${task.ref}`} onBack={pause} backLabel="Pause">
        {loadError ? (
          <p className="fl-error-text">{loadError}</p>
        ) : (
          <p className="fl-empty">Loading the count…</p>
        )}
      </Screen>
    );

  const t = work.task;
  const skus = f.boot?.masters.skus ?? [];

  const onScanBin = (code: string) => {
    const hit = findBin(f.boot?.masters.bins ?? [], code);
    const ok = hit ? hit.id === t.binId : code.trim().toUpperCase() === t.binCode.toUpperCase();
    if (!ok) return fb.give('error', `Wrong bin: count ${t.binCode}`);
    fb.give('success');
    save({ ...work, binConfirmed: true });
  };

  /** Puts the open quantity into the device copy. */
  const commit = (s: Extract<Step, { kind: 'qty' }>): boolean => {
    if (s.needsBatch && !s.entry.batchNo) {
      fb.give('error', `Choose the batch of ${s.entry.skuCode}`);
      return false;
    }
    if (!(s.qty >= 0)) {
      fb.give('error', 'Enter a quantity');
      return false;
    }
    save(applyCount(workRef.current!, s.entry, s.qty, s.mode));
    return true;
  };

  const onScanItem = (code: string) => {
    const hit = findSku(skus, code);
    if (!hit) return fb.give('error', `Unknown item ${code}`);
    const batch = resolveBatch(t, hit.sku.id, hit.scan.gs1?.batch, hit.sku.isBatchTracked);
    const entry = {
      skuId: hit.sku.id,
      skuCode: hit.sku.code,
      skuName: hit.sku.name,
      batchId: batch.batchId,
      batchNo: batch.batchNo,
    };
    if (step.kind === 'qty') {
      const same =
        step.entry.skuId === entry.skuId &&
        (!hit.scan.gs1?.batch ||
          (step.entry.batchNo ?? '').toUpperCase() === hit.scan.gs1.batch.toUpperCase());
      if (same) {
        fb.give('success');
        setStep({ ...step, qty: +(step.qty + hit.qtyPer).toFixed(3) });
        return;
      }
      // A different item: the one being counted is done.
      if (!commit(step)) return;
    }
    // Informed counts warn about an item the bin should not hold (blind counts don't tell).
    const known = t.expected.some((e) => e.skuId === entry.skuId);
    if (!t.blind && !known) fb.give('warning', `${entry.skuCode} is not expected in ${t.binCode}`);
    else fb.give('success');
    setStep({
      kind: 'qty',
      entry,
      qty: hit.qtyPer,
      mode: 'add',
      batchOptions: batch.options,
      needsBatch: batch.ambiguous,
    });
  };

  const next = () => {
    if (step.kind !== 'qty') return;
    if (commit(step)) {
      fb.give('success', `${step.mode === 'set' ? 'Set' : 'Counted'} ${step.entry.skuCode}`);
      setStep({ kind: 'count' });
    }
  };

  const edit = (c: CountEntry) =>
    setStep({
      kind: 'qty',
      entry: {
        skuId: c.skuId,
        skuCode: c.skuCode,
        skuName: c.skuName,
        batchId: c.batchId,
        batchNo: c.batchNo,
      },
      qty: c.qty,
      mode: 'set',
      batchOptions: [],
      needsBatch: false,
    });

  const binDone = async (confirmedEmpty = false) => {
    let current = workRef.current!;
    if (step.kind === 'qty') {
      if (!commit(step)) return;
      current = workRef.current!;
    }
    if (unitsCounted(current) <= 0 && !confirmedEmpty) {
      fb.give('warning');
      setStep({ kind: 'empty' });
      return;
    }
    setBusy(true);
    try {
      const payload = countSubmitPayload(current);
      await f.record({
        kind: 'count.submit',
        taskKind: 'count',
        taskId: id,
        payload,
        summary: payload.emptyBin
          ? `Count ${t.taskNo}: ${t.binCode} empty`
          : `Count ${t.taskNo}: ${unitsCounted(current)} unit(s) in ${t.binCode}`,
      });
      fb.give('success');
      await f.store.remove(countCacheKey(id));
      await leave(task, 'done');
    } finally {
      setBusy(false);
    }
  };

  const rows = countRows(work);
  const total = unitsCounted(work);

  let body: JSX.Element;
  if (!work.binConfirmed) {
    body = (
      <>
        <div className="fl-card">
          <p className="fl-big">
            Go to <b>{t.binCode}</b>
          </p>
          <p className="fl-hint">
            {t.blind ? 'Blind count: count everything in the bin.' : 'Informed count.'}
            {t.recountOf ? ' Recount.' : ''}
          </p>
        </div>
        <ScanInput prompt={`Scan bin ${t.binCode}`} onScan={onScanBin} />
      </>
    );
  } else if (step.kind === 'empty') {
    body = (
      <div className="fl-card" role="alertdialog" aria-label="Empty bin">
        <h2>Nothing counted</h2>
        <p className="fl-big">
          Is <b>{t.binCode}</b> empty?
        </p>
        <div className="fl-row">
          <button
            className="fl-btn primary"
            type="button"
            disabled={busy}
            onClick={() => void binDone(true)}
          >
            Yes, the bin is empty
          </button>
          <button className="fl-btn ghost" type="button" onClick={() => setStep({ kind: 'count' })}>
            Back to counting
          </button>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        <div className="fl-card">
          <p className="fl-big">
            Counting <b>{t.binCode}</b>
          </p>
          <p className="fl-hint">
            {t.blind ? 'Blind count' : 'Informed count'}
            {t.recountOf ? ' · recount' : ''} · {total} unit(s) counted
          </p>
        </div>
        <ScanInput
          prompt={step.kind === 'qty' ? `Scan more ${step.entry.skuCode}, or Next` : 'Scan item'}
          onScan={onScanItem}
        />
        {step.kind === 'qty' && (
          <div className="fl-card">
            <h2>
              {step.entry.skuCode} <small className="fl-muted">{step.entry.skuName}</small>
            </h2>
            {step.needsBatch ? (
              <label className="fl-field">
                <span>Batch</span>
                <select
                  className="fl-input"
                  value={step.entry.batchNo ?? ''}
                  onChange={(e) => {
                    const no = e.target.value || null;
                    const exp = t.expected.find(
                      (x) => x.skuId === step.entry.skuId && x.batchNo === no,
                    );
                    setStep({
                      ...step,
                      entry: { ...step.entry, batchNo: no, batchId: exp?.batchId ?? null },
                    });
                  }}
                >
                  <option value="">Choose…</option>
                  {step.batchOptions.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              step.entry.batchNo && <p className="fl-hint">Batch {step.entry.batchNo}</p>
            )}
            <QtyInput
              value={step.qty}
              onChange={(qty) => setStep({ ...step, qty })}
              label={step.mode === 'set' ? 'Units in the bin' : 'Units counted'}
            />
            <div className="fl-row">
              <button className="fl-btn primary" type="button" onClick={next}>
                Next
              </button>
              {step.mode === 'set' && (
                <button
                  className="fl-btn ghost"
                  type="button"
                  onClick={() => {
                    save(removeCount(work, entryKey(step.entry)));
                    setStep({ kind: 'count' });
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        )}
        {rows.length > 0 && (
          <table className="fl-table" aria-label="Counted">
            <thead>
              <tr>
                <th>Item</th>
                <th>Counted</th>
                {!t.blind && <th>Expected</th>}
                {!t.blind && <th>Diff</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const entry = work.counts.find((c) => entryKey(c) === r.key);
                return (
                  <tr key={r.key}>
                    <td>
                      {entry ? (
                        <button className="fl-link" type="button" onClick={() => edit(entry)}>
                          {r.skuCode}
                        </button>
                      ) : (
                        r.skuCode
                      )}
                      {r.batchNo ? <small> · {r.batchNo}</small> : null}
                    </td>
                    <td>{r.counted}</td>
                    {!t.blind && <td>{r.expected}</td>}
                    {!t.blind && (
                      <td>{r.variance && r.variance > 0 ? `+${r.variance}` : r.variance}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </>
    );
  }

  return (
    <Screen
      title={`Count ${task.ref}`}
      onBack={pause}
      backLabel="Pause"
      flash={fb.flash}
      footer={
        work.binConfirmed && step.kind !== 'empty' ? (
          <button
            className="fl-btn primary"
            type="button"
            disabled={busy}
            onClick={() => void binDone()}
          >
            Bin done
          </button>
        ) : undefined
      }
    >
      {body}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
    </Screen>
  );
}
