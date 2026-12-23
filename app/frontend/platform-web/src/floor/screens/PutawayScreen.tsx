import { useState } from 'react';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { findBin, readBarcode } from '../lib/barcode';
import type { FloorBin } from '../lib/types';
import { suggestedBinOf, useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useTaskActions } from '../lib/use-task';

/** Zones stock is never put away into (same rule as PutawayService.complete). */
const NOT_STORAGE = new Set(['receiving', 'qc', 'packing', 'staging']);
const MAX_LINES = 20;

interface Placed {
  bin: FloorBin;
  qty: number;
  overrideReason?: string;
}

/**
 * Put-away (task.md §11): scan label → suggested bin → scan bin → confirm qty (or split across
 * bins) → Done. Sent as one `putaway.complete`; a bin that filled up while offline is accepted
 * by the server with a warning (§7.9).
 */
export function PutawayScreen() {
  const f = useFloor();
  const { task } = useCurrentTask('putaway');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const [labelOk, setLabelOk] = useState(false);
  const [bin, setBin] = useState<FloorBin | null>(null);
  const [qty, setQty] = useState(0);
  const [overrideReason, setOverrideReason] = useState('');
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [busy, setBusy] = useState(false);

  if (!task)
    return (
      <Screen title="Put-away" onBack={() => void leave(undefined, 'paused')}>
        <p className="fl-empty">This put-away is no longer open. Go back and pick another.</p>
      </Screen>
    );

  const total = task.qty ?? 0;
  const done = +placed.reduce((s, p) => s + p.qty, 0).toFixed(3);
  const left = +(total - done).toFixed(3);
  const suggested = suggestedBinOf(task.detail);
  const overridden = !!bin && !!suggested && bin.code.toUpperCase() !== suggested.toUpperCase();
  const overrideReasons = (f.boot?.masters.reasons ?? []).filter((r) => r.kind === 'override');

  const onScanLabel = (code: string) => {
    if (readBarcode(code).raw.toUpperCase() !== task.ref.toUpperCase()) {
      fb.give('error', `That is not label ${task.ref}`);
      return;
    }
    fb.give('success');
    setLabelOk(true);
  };

  const onScanBin = (code: string) => {
    const hit = findBin(f.boot?.masters.bins ?? [], code);
    if (!hit) return fb.give('error', `Unknown bin ${code}`);
    if (NOT_STORAGE.has(hit.zoneKind))
      return fb.give('error', `${hit.code} is in a ${hit.zoneKind} zone`);
    if (hit.status === 'blocked') return fb.give('error', `${hit.code} is blocked`);
    const isOverride = !!suggested && hit.code.toUpperCase() !== suggested.toUpperCase();
    fb.give(
      isOverride ? 'warning' : 'success',
      isOverride ? `Not the suggested bin ${suggested}: give a reason` : '',
    );
    setBin(hit);
    setQty(left);
    setOverrideReason('');
  };

  const confirmQty = () => {
    if (!bin) return;
    if (!(qty > 0) || qty > left) return fb.give('error', `Quantity must be between 0 and ${left}`);
    if (overridden && !overrideReason) return fb.give('error', 'Choose why you used another bin');
    if (placed.length >= MAX_LINES)
      return fb.give('error', `At most ${MAX_LINES} bins per put-away`);
    fb.give('success');
    setPlaced((p) => [...p, { bin, qty, ...(overridden ? { overrideReason } : {}) }]);
    setBin(null);
  };

  const finish = async () => {
    setBusy(true);
    try {
      await f.record({
        kind: 'putaway.complete',
        taskKind: 'putaway',
        taskId: task.id,
        payload: {
          lines: placed.map((p) => ({
            toBinId: p.bin.id,
            qty: p.qty,
            ...(p.overrideReason ? { overrideReason: p.overrideReason } : {}),
          })),
        },
        summary: `Put away ${task.ref}: ${placed.map((p) => `${p.qty} → ${p.bin.code}`).join(', ')}`,
      });
      fb.give('success');
      await leave(task, 'done');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={`Put-away ${task.ref}`}
      onBack={() => void leave(task, 'paused')}
      backLabel="Pause"
      flash={fb.flash}
      footer={
        <button
          className="fl-btn primary"
          type="button"
          disabled={busy || left > 0 || placed.length === 0}
          onClick={() => void finish()}
        >
          Done
        </button>
      }
    >
      <div className="fl-card">
        <h2>{task.title}</h2>
        <p className="fl-big">
          {suggested ? (
            <>
              Go to <b>{suggested}</b>
            </>
          ) : (
            'No suggested bin: scan any storage bin'
          )}
        </p>
        <p className="fl-hint">
          {done} of {total} placed · {left} left
        </p>
      </div>

      {!labelOk ? (
        <ScanInput prompt={`Scan label ${task.ref}`} onScan={onScanLabel} />
      ) : !bin ? (
        left > 0 && (
          <ScanInput
            prompt={suggested ? `Scan bin ${suggested}` : 'Scan a bin'}
            onScan={onScanBin}
          />
        )
      ) : (
        <div className="fl-card">
          <h2>Into {bin.code}</h2>
          <QtyInput value={qty} onChange={setQty} label="Units" />
          {qty < left && qty > 0 && (
            <p className="fl-hint">The other {+(left - qty).toFixed(3)} go to another bin.</p>
          )}
          {overridden && (
            <label className="fl-field">
              <span>Why not {suggested}?</span>
              <select
                className="fl-input"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              >
                <option value="">Choose…</option>
                {overrideReasons.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="fl-row">
            <button className="fl-btn primary" type="button" onClick={confirmQty}>
              Confirm
            </button>
            <button className="fl-btn" type="button" onClick={() => setBin(null)}>
              Other bin
            </button>
          </div>
        </div>
      )}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}

      {placed.length > 0 && (
        <ul className="fl-lines">
          {placed.map((p, i) => (
            <li key={i}>
              {p.qty} → {p.bin.code}
              {p.overrideReason ? ` (${p.overrideReason})` : ''}
              <button
                className="fl-link"
                type="button"
                onClick={() => setPlaced((all) => all.filter((_, j) => j !== i))}
              >
                Undo
              </button>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
