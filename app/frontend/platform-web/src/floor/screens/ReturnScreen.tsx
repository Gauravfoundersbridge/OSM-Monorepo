import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from '../lib/api';
import { findBin, findSku } from '../lib/barcode';
import { compressImage, dataUrlToBlob } from '../lib/media';
import {
  codeMatches,
  GRADE_LABEL,
  gradeRules,
  matchLine,
  missingLines,
  photoRequired,
  remainingByLine,
  returnBlockers,
  returnCompletePayload,
  returnWorkKey,
  SCAN_GRADES,
  suggestedBin,
  type ReturnItemEntry,
  type ReturnWork,
} from '../lib/returns';
import type { BinRef, FloorBin, ReturnGrade, ReturnLookup } from '../lib/types';
import { ulid } from '../lib/ulid';
import { useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useTaskActions } from '../lib/use-task';

type Draft = Omit<ReturnItemEntry, 'id' | 'grade' | 'photoFileIds' | 'toBinId' | 'toBinCode'> & {
  grade: ReturnGrade | null;
  photoFileIds: string[];
};

type Step =
  | { kind: 'parcel' }
  | { kind: 'unexpected'; code: string; offline: boolean; lookup: ReturnLookup | null }
  | { kind: 'item' }
  | { kind: 'qty'; draft: Draft }
  | { kind: 'grade'; draft: Draft }
  | { kind: 'photo'; draft: Draft }
  | { kind: 'bin'; draft: Draft; suggested: BinRef; wrong: FloorBin | null };

/**
 * Return (task.md §11, §7.8, P9-FL-01): scan the AWB / order → expected items → scan item →
 * grade → photo (B–E) → suggested bin → scan bin → … → Done, sent as one `return.complete`.
 * Looking the parcel up and uploading photos need a connection; offline, a parcel can still be
 * received as an unexpected return (everything to quarantine) with grade A scans.
 */
export function ReturnScreen({ adHoc = false }: { adHoc?: boolean }) {
  const f = useFloor();
  const { id = '', task } = useCurrentTask('return');
  const [params] = useSearchParams();
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const key = adHoc ? 'new' : id;
  const [work, setWork] = useState<ReturnWork | null>(null);
  const [preloaded, setPreloaded] = useState<ReturnLookup | null>(null);
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'parcel' });
  const [busy, setBusy] = useState(false);
  const workRef = useRef<ReturnWork | null>(null);
  workRef.current = work;
  const rules = gradeRules(f.boot?.returns?.gradeRules);

  // Resume work saved on this device; for a queued return, look its parcel up ahead of the scan.
  useEffect(() => {
    let live = true;
    void (async () => {
      const cached = (await f.store.get<ReturnWork>(returnWorkKey(key))) ?? null;
      if (cached) {
        if (live) {
          setWork(cached);
          setStep({ kind: 'item' });
          setReady(true);
        }
        return;
      }
      if (!adHoc && task) {
        const lookupKey = `return-lookup:${id}`;
        try {
          const res = await f.api.returnLookup(task.ref);
          await f.store.set(lookupKey, res);
          if (live) setPreloaded(res);
        } catch (error) {
          f.handleError(error);
          const saved = (await f.store.get<ReturnLookup>(lookupKey)) ?? null;
          if (live) setPreloaded(saved);
        }
      }
      if (live) setReady(true);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Opened from the Return queue by a scan: that scan is the parcel.
  const scannedOnOpen = useRef(false);
  useEffect(() => {
    const code = params.get('code');
    if (!adHoc || !ready || work || scannedOnOpen.current || !code) return;
    scannedOnOpen.current = true;
    void onScanParcel(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const save = (next: ReturnWork) => {
    workRef.current = next;
    setWork(next);
    void f.store.set(returnWorkKey(key), next);
  };

  const pause = () => void leave(task, 'paused');
  if (!adHoc && !task)
    return (
      <Screen title="Return" onBack={() => void leave(undefined, 'paused')}>
        <p className="fl-empty">This return is no longer expected. Go back and pick another.</p>
      </Screen>
    );
  const title = `Return${work ? ` ${work.lookup?.expected?.awb ?? work.code}` : task ? ` ${task.ref}` : ''}`;

  // ------------------------------------------------------------ parcel
  const begin = (
    code: string,
    lookup: ReturnLookup | null,
    unexpected: boolean,
    offline: boolean,
  ) => {
    fb.give(unexpected ? 'warning' : 'success');
    save({ code, lookup, unexpected, offline, items: [], missingPhotoFileIds: [] });
    setStep({ kind: 'item' });
  };

  async function onScanParcel(raw: string) {
    const code = raw.trim();
    let lookup: ReturnLookup | null = null;
    try {
      lookup = await f.api.returnLookup(code);
    } catch (error) {
      f.handleError(error);
      if (!isOffline(error)) return fb.give('error', floorErrorMessage(error));
      // Offline: a queued return looked up earlier can still be checked against its copy.
      if (preloaded?.expected && codeMatches(preloaded.expected, code)) lookup = preloaded;
      else {
        fb.give('warning');
        setStep({ kind: 'unexpected', code, offline: true, lookup: null });
        return;
      }
    }
    const expected = lookup.expected;
    if (lookup.receipt && lookup.receipt.status !== 'open')
      return fb.give('error', `Already received as ${lookup.receipt.receiptNo}`);
    if (!adHoc && task && expected?.id !== task.id)
      return fb.give('error', `This parcel is not ${task.ref}: scan the AWB of ${task.ref}`);
    if (!expected) {
      fb.give('warning');
      setStep({ kind: 'unexpected', code, offline: false, lookup });
      return;
    }
    if (expected.status !== 'expected')
      return fb.give('error', `${expected.awb ?? expected.orderNo ?? code} is ${expected.status}`);
    begin(code, lookup, false, false);
  }

  // ------------------------------------------------------------ items
  const onScanItem = (code: string) => {
    if (!work) return;
    const hit = findSku(f.boot?.masters.skus ?? [], code);
    if (!hit) return fb.give('error', `Unknown item ${code}`);
    if (step.kind === 'qty') {
      if (step.draft.skuId !== hit.sku.id)
        return fb.give('warning', `Grade ${step.draft.skuCode} before the next item`);
      fb.give('success');
      setStep({
        ...step,
        draft: { ...step.draft, qty: +(step.draft.qty + hit.qtyPer).toFixed(3) },
      });
      return;
    }
    const line = work.unexpected
      ? null
      : matchLine(work.lookup?.expected ?? null, work.items, hit.sku.id);
    const scannedBatch = hit.scan.gs1?.batch ?? null;
    const unexpected = work.unexpected || !line;
    if (unexpected && !work.unexpected)
      fb.give('warning', `${hit.sku.code} is not in this return: grade it E (wrong item)`);
    else fb.give('success');
    setStep({
      kind: 'qty',
      draft: {
        skuId: hit.sku.id,
        skuCode: hit.sku.code,
        skuName: hit.sku.name,
        qty: hit.qtyPer,
        batchId:
          line?.batchId && (!scannedBatch || scannedBatch === line.batchNo) ? line.batchId : null,
        batchNo: scannedBatch ?? line?.batchNo ?? null,
        orderLineId: line?.orderLineId ?? null,
        unexpected,
        grade: null,
        photoFileIds: [],
      },
    });
  };

  const toBin = (draft: Draft) => {
    const suggested = suggestedBin(
      draft.grade!,
      draft.skuId,
      !!work?.unexpected,
      work?.lookup ?? null,
      f.boot?.returns?.suggestions,
    );
    setStep({ kind: 'bin', draft, suggested, wrong: null });
  };

  const chooseGrade = (draft: Draft, grade: ReturnGrade) => {
    const next = { ...draft, grade };
    if (photoRequired(grade, rules)) setStep({ kind: 'photo', draft: next });
    else toBin(next);
  };

  /** Photos go straight to the server (they need a connection); returns the file id. */
  const upload = async (file: File | undefined): Promise<string | null> => {
    if (!file) return null;
    if (!f.online) {
      fb.give('error', 'Photos need a connection. Connect to upload, or Pause and come back.');
      return null;
    }
    setBusy(true);
    try {
      const image = await compressImage(file);
      const res = await f.api.uploadFile(dataUrlToBlob(image.dataUrl), {
        kind: 'photo',
        ownerKind: 'return_receipt',
        ...(work?.lookup?.receipt ? { ownerId: work.lookup.receipt.id } : {}),
      });
      fb.give('success', `Photo uploaded (${Math.round(image.sizeBytes / 1024)} KB)`);
      return res.id;
    } catch (error) {
      f.handleError(error);
      fb.give(
        'error',
        isOffline(error)
          ? 'Photos need a connection. Connect to upload, or Pause and come back.'
          : `Photo upload failed: ${floorErrorMessage(error)}`,
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const place = (draft: Draft, bin: { id: string; code: string } | null) => {
    const current = workRef.current!;
    const entry: ReturnItemEntry = {
      ...draft,
      id: ulid(),
      grade: draft.grade!,
      toBinId: bin?.id ?? null,
      toBinCode: bin?.code ?? null,
    };
    save({ ...current, items: [...current.items, entry] });
    fb.give(
      'success',
      `${draft.qty} × ${draft.skuCode} grade ${draft.grade}${bin ? ` → ${bin.code}` : ''}`,
    );
    setStep({ kind: 'item' });
  };

  const onScanBin = (code: string) => {
    if (step.kind !== 'bin') return;
    const hit = findBin(f.boot?.masters.bins ?? [], code);
    if (!hit) return fb.give('error', `Unknown bin ${code}`);
    if (step.suggested && hit.id !== step.suggested.binId) {
      fb.give('warning', `Suggested bin is ${step.suggested.binCode}, you scanned ${hit.code}`);
      setStep({ ...step, wrong: hit });
      return;
    }
    place(step.draft, { id: hit.id, code: hit.code });
  };

  const done = async () => {
    const current = workRef.current;
    if (!current) return;
    setBusy(true);
    try {
      const payload = returnCompletePayload(current);
      const expected = current.unexpected ? null : current.lookup?.expected;
      const units = current.items.reduce((s, it) => s + it.qty, 0);
      await f.record({
        kind: 'return.complete',
        ...(expected ? { taskKind: 'return' as const, taskId: expected.id } : {}),
        payload,
        summary: `${current.unexpected ? 'Unexpected return' : 'Return'} ${expected?.awb ?? current.code}: ${units} unit(s) graded${
          payload.items.some((i) => i.missing) ? ', some missing' : ''
        }`,
      });
      fb.give('success');
      await f.store.remove(returnWorkKey(key));
      if (!adHoc) await f.store.remove(`return-lookup:${id}`);
      await leave(task, 'done');
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------ render
  let body: JSX.Element;
  if (!ready) body = <p className="fl-empty">Loading…</p>;
  else if (step.kind === 'parcel') {
    const exp = preloaded?.expected;
    body = (
      <>
        <div className="fl-card">
          <p className="fl-big">Scan the AWB or order number on the parcel</p>
          {exp && (
            <p className="fl-hint">
              {exp.kind === 'rto' ? 'RTO' : 'Customer return'} · order {exp.orderNo ?? exp.orderId}
              {exp.awb ? ` · AWB ${exp.awb}` : ''} · {exp.unitCount} unit(s)
            </p>
          )}
        </div>
        <ScanInput prompt="Scan AWB or order" onScan={(c) => void onScanParcel(c)} />
      </>
    );
  } else if (step.kind === 'unexpected') {
    body = (
      <div className="fl-card" role="alertdialog" aria-label="Unexpected return">
        <h2>{step.offline ? 'Offline' : 'Not an expected return'}</h2>
        <p>
          {step.offline
            ? `The server can't be asked about ${step.code} now. Receive it as an unexpected return (everything goes to quarantine), or connect and scan again.`
            : `${step.code} is not expected here. Receive it as an unexpected return? Everything goes to quarantine.`}
        </p>
        <div className="fl-row">
          <button
            className="fl-btn primary"
            type="button"
            onClick={() => begin(step.code, step.lookup, true, step.offline)}
          >
            Receive as unexpected
          </button>
          <button
            className="fl-btn ghost"
            type="button"
            onClick={() => setStep({ kind: 'parcel' })}
          >
            Scan again
          </button>
        </div>
      </div>
    );
  } else if (work) {
    const expected = work.unexpected ? null : (work.lookup?.expected ?? null);
    const lines = remainingByLine(expected, work.items);
    const missing = missingLines(work);
    const blockers = returnBlockers(work, rules);
    body = (
      <>
        <div className="fl-card">
          {expected ? (
            <>
              <p className="fl-hint">
                {expected.kind === 'rto' ? 'RTO' : 'Customer return'} · order{' '}
                {expected.orderNo ?? expected.orderId}
              </p>
              <h2>Expected items</h2>
              <ul className="fl-lines">
                {lines.map((l, i) => (
                  <li key={`${l.orderLineId ?? i}`}>
                    <b>
                      {l.scanned}/{l.qty}
                    </b>{' '}
                    × {l.skuCode} <small>{l.skuName}</small>
                    {l.batchNo ? ` · batch ${l.batchNo}` : ''}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="fl-warn-text">
              Unexpected return{work.offline ? ' (received offline)' : ''}: everything goes to
              quarantine.
            </p>
          )}
        </div>

        {step.kind === 'item' && <ScanInput prompt="Scan item" onScan={onScanItem} />}

        {step.kind === 'qty' && (
          <>
            <ScanInput prompt={`Scan more ${step.draft.skuCode}, or Next`} onScan={onScanItem} />
            <div className="fl-card">
              <h2>
                {step.draft.skuCode} <small className="fl-muted">{step.draft.skuName}</small>
              </h2>
              {step.draft.batchNo && <p className="fl-hint">Batch {step.draft.batchNo}</p>}
              <QtyInput
                value={step.draft.qty}
                onChange={(qty) => setStep({ ...step, draft: { ...step.draft, qty } })}
                label="Units"
              />
              <div className="fl-row">
                <button
                  className="fl-btn primary"
                  type="button"
                  disabled={!(step.draft.qty > 0)}
                  onClick={() => setStep({ kind: 'grade', draft: step.draft })}
                >
                  Next: grade
                </button>
                <button
                  className="fl-btn ghost"
                  type="button"
                  onClick={() => setStep({ kind: 'item' })}
                >
                  Cancel
                </button>
              </div>
            </div>
          </>
        )}

        {step.kind === 'grade' && (
          <div className="fl-card">
            <h2>
              Grade {step.draft.qty} × {step.draft.skuCode}
            </h2>
            {step.draft.unexpected && !work.unexpected && (
              <p className="fl-warn-text">Not in this return: usually E (wrong item).</p>
            )}
            <div className="fl-grades">
              {SCAN_GRADES.map((g) => (
                <button
                  key={g}
                  type="button"
                  className="fl-btn block"
                  aria-label={`Grade ${g}`}
                  onClick={() => chooseGrade(step.draft, g)}
                >
                  <b>{g}</b> · {GRADE_LABEL[g]}
                  {photoRequired(g, rules) ? ' · photo' : ''}
                </button>
              ))}
            </div>
          </div>
        )}

        {step.kind === 'photo' && (
          <div className="fl-card">
            <h2>
              Photo · grade {step.draft.grade} {step.draft.skuCode}
            </h2>
            <p className="fl-hint">
              Grade {step.draft.grade} needs at least one photo.
              {step.draft.photoFileIds.length ? ` ${step.draft.photoFileIds.length} uploaded.` : ''}
            </p>
            {!f.online && (
              <p className="fl-warn-text">
                Photos need a connection: connect to take it, or choose grade A.
              </p>
            )}
            <label className="fl-btn">
              {step.draft.photoFileIds.length ? 'Add photo' : 'Take photo'}
              <input
                className="fl-file"
                type="file"
                accept="image/*"
                capture="environment"
                aria-label="Take photo"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void upload(file).then((fileId) => {
                    if (fileId)
                      setStep({
                        ...step,
                        draft: {
                          ...step.draft,
                          photoFileIds: [...step.draft.photoFileIds, fileId],
                        },
                      });
                  });
                }}
              />
            </label>
            <div className="fl-row">
              <button
                className="fl-btn primary"
                type="button"
                disabled={!step.draft.photoFileIds.length}
                onClick={() => toBin(step.draft)}
              >
                Next: bin
              </button>
              <button
                className="fl-btn ghost"
                type="button"
                onClick={() =>
                  setStep({ kind: 'grade', draft: { ...step.draft, photoFileIds: [] } })
                }
              >
                Change grade
              </button>
            </div>
          </div>
        )}

        {step.kind === 'bin' && (
          <>
            <div className="fl-card">
              <h2>
                {step.draft.qty} × {step.draft.skuCode} · grade {step.draft.grade}
              </h2>
              <p className="fl-big">
                {step.suggested ? (
                  <>
                    Put it in <b>{step.suggested.binCode}</b>
                  </>
                ) : (
                  'No suggested bin: scan the bin you put it in'
                )}
              </p>
              {step.wrong && (
                <button
                  className="fl-btn block"
                  type="button"
                  onClick={() => place(step.draft, { id: step.wrong!.id, code: step.wrong!.code })}
                >
                  Use {step.wrong.code} anyway
                </button>
              )}
            </div>
            <ScanInput
              prompt={step.suggested ? `Scan bin ${step.suggested.binCode}` : 'Scan bin'}
              onScan={onScanBin}
            />
          </>
        )}

        {work.items.length > 0 && (
          <table className="fl-table" aria-label="Graded items">
            <thead>
              <tr>
                <th>Item</th>
                <th>Grade</th>
                <th>Bin</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {work.items.map((it) => (
                <tr key={it.id}>
                  <td>
                    {it.qty} × {it.skuCode}
                  </td>
                  <td>
                    {it.grade}
                    {it.photoFileIds.length ? ' · photo' : ''}
                  </td>
                  <td>{it.toBinCode ?? '—'}</td>
                  <td>
                    <button
                      className="fl-link"
                      type="button"
                      aria-label={`Remove ${it.skuCode}`}
                      onClick={() =>
                        save({ ...work, items: work.items.filter((x) => x.id !== it.id) })
                      }
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {step.kind === 'item' && missing.length > 0 && (
          <div className="fl-card">
            <h2>Not in the parcel yet</h2>
            <p className="fl-hint">
              Units not scanned are recorded missing (grade D, a claim) and need a photo of the
              opened parcel: {missing.map((l) => `${l.remaining} × ${l.skuCode}`).join(', ')}.
            </p>
            {work.missingPhotoFileIds.length ? (
              <p className="fl-ok-text">Parcel photo uploaded</p>
            ) : null}
            <label className="fl-btn">
              {work.missingPhotoFileIds.length ? 'Add parcel photo' : 'Photo of opened parcel'}
              <input
                className="fl-file"
                type="file"
                accept="image/*"
                capture="environment"
                aria-label="Photo of opened parcel"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void upload(file).then((fileId) => {
                    const current = workRef.current;
                    if (fileId && current)
                      save({
                        ...current,
                        missingPhotoFileIds: [...current.missingPhotoFileIds, fileId],
                      });
                  });
                }}
              />
            </label>
          </div>
        )}
        {step.kind === 'item' && blockers.length > 0 && (
          <p className="fl-hint">Before Done: {blockers.join('; ')}.</p>
        )}
      </>
    );
  } else body = <p className="fl-empty">Loading…</p>;

  const canFinish =
    !!work && step.kind === 'item' && returnBlockers(work, rules).length === 0 && !busy;
  return (
    <Screen
      title={title}
      onBack={pause}
      backLabel="Pause"
      flash={fb.flash}
      footer={
        work ? (
          <button
            className="fl-btn primary"
            type="button"
            disabled={!canFinish}
            onClick={() => void done()}
          >
            Done
          </button>
        ) : undefined
      }
    >
      {body}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
    </Screen>
  );
}
