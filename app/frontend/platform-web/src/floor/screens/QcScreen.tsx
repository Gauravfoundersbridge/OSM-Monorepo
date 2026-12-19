import { useState } from 'react';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { findSku } from '../lib/barcode';
import { skuCodeOf, useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useTaskActions } from '../lib/use-task';

/**
 * QC (task.md §11): scan the item to confirm it → accepted / rejected → reason → Done.
 * Sent as `qc.result` for the GRN line (P6-BE-04). Checklists and photos stay on the web QC
 * queue for now: the floor API has no photo upload yet.
 */
export function QcScreen() {
  const f = useFloor();
  const { task } = useCurrentTask('qc');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const [confirmed, setConfirmed] = useState(false);
  const received = task?.qty ?? 0;
  const [accepted, setAccepted] = useState(received);
  const [reasonCode, setReasonCode] = useState('');
  const [rejectedTo, setRejectedTo] = useState<'damaged' | 'vendor_return'>('damaged');
  const [holdBatch, setHoldBatch] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (!task)
    return (
      <Screen title="QC" onBack={() => void leave(undefined, 'paused')}>
        <p className="fl-empty">This QC line is no longer waiting. Go back and pick another.</p>
      </Screen>
    );

  const code = skuCodeOf(task.title);
  const rejected = Math.max(0, +(received - accepted).toFixed(3));
  const reasons = (f.boot?.masters.reasons ?? []).filter((r) => r.kind === 'damage');
  const reason = reasons.find((r) => r.code === reasonCode);

  const onScan = (scanned: string) => {
    const hit = findSku(f.boot?.masters.skus ?? [], scanned);
    if (!hit || hit.sku.code.toUpperCase() !== code.toUpperCase()) {
      fb.give('error', `That is ${hit ? hit.sku.code : 'not a known item'}; this line is ${code}.`);
      return;
    }
    fb.give('success');
    setConfirmed(true);
  };

  const problem =
    accepted > received
      ? `At most ${received} can be accepted`
      : rejected > 0 && !reasonCode
        ? 'Choose a reason for the rejected units'
        : rejected > 0 && reason?.requiresPhoto
          ? 'This reason needs a photo: record this rejection in the web QC queue'
          : null;

  const submit = async () => {
    if (problem) {
      fb.give('error', problem);
      return;
    }
    setBusy(true);
    try {
      await f.record({
        kind: 'qc.result',
        taskKind: 'qc',
        taskId: task.id,
        payload: {
          grnLineId: task.id,
          acceptedQty: accepted,
          rejectedQty: rejected,
          ...(rejected > 0 ? { reasonCode, rejectedTo } : {}),
          ...(holdBatch ? { holdBatch: true } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        summary: `QC ${task.ref}: ${accepted} accepted, ${rejected} rejected`,
      });
      fb.give('success');
      await leave(task, 'done');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={`QC ${task.ref}`}
      onBack={() => void leave(task, 'paused')}
      backLabel="Pause"
      flash={fb.flash}
    >
      <div className="fl-card">
        <h2>{task.title}</h2>
        <p className="fl-hint">
          {received} received{task.detail ? ` · batch ${task.detail}` : ''}
        </p>
      </div>
      {!confirmed ? (
        <>
          <ScanInput prompt={`Scan ${code} to confirm`} onScan={onScan} />
          {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
          <button className="fl-btn block ghost" type="button" onClick={() => setConfirmed(true)}>
            Label unreadable: confirm by eye
          </button>
        </>
      ) : (
        <div className="fl-card">
          <QtyInput value={accepted} onChange={setAccepted} label="Accepted" />
          <p className="fl-big">Rejected: {rejected}</p>
          {rejected > 0 && (
            <>
              <label className="fl-field">
                <span>Reason</span>
                <select
                  className="fl-input"
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value)}
                >
                  <option value="">Choose…</option>
                  {reasons.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                      {r.requiresPhoto ? ' (photo)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fl-field">
                <span>Rejected units go to</span>
                <select
                  className="fl-input"
                  value={rejectedTo}
                  onChange={(e) => setRejectedTo(e.target.value as 'damaged' | 'vendor_return')}
                >
                  <option value="damaged">Damaged stock</option>
                  <option value="vendor_return">Return to vendor</option>
                </select>
              </label>
              <label className="fl-check">
                <input
                  type="checkbox"
                  checked={holdBatch}
                  onChange={(e) => setHoldBatch(e.target.checked)}
                />
                Hold this whole batch everywhere in the warehouse
              </label>
            </>
          )}
          <label className="fl-field">
            <span>Note (optional)</span>
            <input
              className="fl-input"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {problem && <p className="fl-error-text">{problem}</p>}
          {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
          <button
            className="fl-btn primary block"
            type="button"
            disabled={busy || !!problem}
            onClick={() => void submit()}
          >
            Done
          </button>
        </div>
      )}
    </Screen>
  );
}
