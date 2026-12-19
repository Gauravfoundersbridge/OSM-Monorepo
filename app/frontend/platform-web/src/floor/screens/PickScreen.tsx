import { useEffect, useRef, useState } from 'react';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from '../lib/api';
import { findBin, findSku } from '../lib/barcode';
import {
  applyPick,
  applyRelocate,
  applyShort,
  applySkip,
  applyTotes,
  nextStop,
  openQty,
  pickCacheKey,
  portions,
  slotCount,
  unitsLeft,
  type Stop,
} from '../lib/pick';
import type { FloorBin, PickAlternatives, PickLine, PickListDetail } from '../lib/types';
import { useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useTaskActions } from '../lib/use-task';

/** Zones that are drop-off points for picked totes (packing comes in P8). */
const DROP_OFF_ZONES = new Set(['packing', 'staging']);
const TOTE_CODE = /^[A-Z0-9-]{1,32}$/;

type Step =
  | { kind: 'bin' }
  | { kind: 'item' }
  | { kind: 'qty'; lines: PickLine[]; skuCode: string; qty: number }
  | { kind: 'tote'; lines: PickLine[]; skuCode: string; qty: number }
  | { kind: 'short'; lineId: string };

/**
 * Pick (task.md §11, P7-FL-01): pull a list → (totes) → go to the bin → scan bin → scan item
 * → qty → (cluster: scan the slot's tote) → next bin → … → Complete → scan drop-off. Short
 * pick needs a reason and offers the nearest other bin when online; "Skip bin" sends the bin
 * to the end of the path. The list is cached on the device and every action goes through the
 * outbox (`pick.*` events), so the whole path can be walked offline.
 */
export function PickScreen() {
  const f = useFloor();
  const { id = '', task } = useCurrentTask('pick');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const [detail, setDetail] = useState<PickListDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'bin' });
  const [totes, setTotes] = useState<string[]>([]);
  const [dropOff, setDropOff] = useState<FloorBin | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingAtOpen = useRef(f.pending.some((e) => e.taskKind === 'pick' && e.taskId === id));

  // Load: the server's copy when online and nothing of ours is waiting to be sent; otherwise
  // the copy this device saved (with our unsent actions already applied to it).
  useEffect(() => {
    let live = true;
    void (async () => {
      const cached = await f.store.get<PickListDetail>(pickCacheKey(id));
      if (!pendingAtOpen.current)
        try {
          const fresh = await f.api.picklist(id);
          await f.store.set(pickCacheKey(id), fresh);
          if (live) setDetail(fresh);
          return;
        } catch (error) {
          f.handleError(error);
          if (!isOffline(error) && !cached) {
            if (live) setLoadError(floorErrorMessage(error));
            return;
          }
        }
      if (!live) return;
      if (cached) setDetail(cached);
      else setLoadError('This pick list is not on the device yet. Open it once while online.');
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const save = (next: PickListDetail) => {
    setDetail(next);
    void f.store.set(pickCacheKey(id), next);
  };

  if (!task)
    return (
      <Screen title="Pick" onBack={() => void leave(undefined, 'paused')}>
        <p className="fl-empty">This pick list is no longer open. Go back and pick another.</p>
      </Screen>
    );

  const pause = () => void leave(task, 'paused');
  if (!detail)
    return (
      <Screen title={`Pick ${task.ref}`} onBack={pause} backLabel="Pause">
        {loadError ? (
          <p className="fl-error-text">{loadError}</p>
        ) : (
          <p className="fl-empty">Loading the pick list…</p>
        )}
      </Screen>
    );

  const stop = nextStop(detail.lines);
  const total = +detail.lines
    .filter((l) => l.status !== 'cancelled')
    .reduce((s, l) => s + l.qtyToPick, 0)
    .toFixed(3);
  const left = unitsLeft(detail);
  const needsTotes = !detail.toteCodes?.length;
  const slots = slotCount(detail);
  const shortReasons = (f.boot?.masters.reasons ?? []).filter((r) => r.kind === 'short_pick');
  const bins = f.boot?.masters.bins ?? [];

  // ------------------------------------------------------------ totes
  const onScanTote = async (code: string) => {
    const tote = code.trim().toUpperCase();
    if (!TOTE_CODE.test(tote)) return fb.give('error', `${code} is not a tote label`);
    if (totes.includes(tote)) return fb.give('error', `${tote} is already on this cart`);
    const next = [...totes, tote];
    if (next.length < slots) {
      fb.give('success');
      setTotes(next);
      return;
    }
    await f.record({
      kind: 'pick.totes',
      taskKind: 'pick',
      taskId: id,
      payload: { toteCodes: next },
      summary: `Totes for ${task.ref}: ${next.join(', ')}`,
    });
    fb.give('success');
    setTotes([]);
    save(applyTotes(detail, next));
  };

  // ------------------------------------------------------------ bin and item
  const onScanBin = (s: Stop, code: string) => {
    const hit = findBin(bins, code);
    const ok = hit ? hit.id === s.binId : code.trim().toUpperCase() === s.binCode.toUpperCase();
    if (!ok) return fb.give('error', `Wrong bin: go to ${s.binCode}`);
    fb.give('success');
    setStep({ kind: 'item' });
  };

  const onScanItem = (s: Stop, code: string) => {
    const hit = findSku(f.boot?.masters.skus ?? [], code);
    if (!hit) return fb.give('error', `Unknown item ${code}`);
    const here = s.lines.filter((l) => l.skuId === hit.sku.id);
    if (!here.length)
      return fb.give(
        'error',
        `${hit.sku.code} is not picked here: pick ${[...new Set(s.lines.map((l) => l.skuCode))].join(', ')}`,
      );
    const scannedBatch = hit.scan.gs1?.batch;
    if (scannedBatch && here[0].batchNo && scannedBatch !== here[0].batchNo)
      return fb.give(
        'error',
        `Batch ${scannedBatch} is not the batch on the list (${here[0].batchNo}). Pick ${here[0].batchNo} or short-pick.`,
      );
    if (step.kind === 'qty') {
      if (step.lines[0].skuId !== hit.sku.id)
        return fb.give('warning', `Picking ${step.skuCode}: confirm it before the next item`);
      const max = step.lines.reduce((sum, l) => sum + openQty(l), 0);
      const qty = +(step.qty + hit.qtyPer).toFixed(3);
      if (qty > max + 1e-9) return fb.give('error', `Only ${max} to pick here`);
      fb.give('success');
      setStep({ ...step, qty });
      return;
    }
    // Batch lists take the whole SKU in one go; single and cluster lists go line by line.
    const lines = detail.kind === 'batch' ? here : [here[0]];
    const max = lines.reduce((sum, l) => sum + openQty(l), 0);
    fb.give('success');
    setStep({ kind: 'qty', lines, skuCode: hit.sku.code, qty: Math.min(hit.qtyPer, max) });
  };

  const skipBin = async (s: Stop) => {
    const at = new Date().toISOString();
    for (const l of s.lines)
      await f.record({
        kind: 'pick.skip',
        taskKind: 'pick',
        taskId: id,
        payload: { lineId: l.id },
        summary: `Skip ${l.skuCode} in ${s.binCode} (${task.ref})`,
      });
    fb.give('warning', `${s.binCode} skipped: it comes back at the end`);
    save(
      applySkip(
        detail,
        s.lines.map((l) => l.id),
        at,
      ),
    );
    setStep({ kind: 'bin' });
  };

  // ------------------------------------------------------------ confirm
  const confirm = async (s: Stop, lines: PickLine[], skuCode: string, qty: number) => {
    const slot = detail.kind === 'cluster' ? (lines[0].toteSlot ?? 1) : null;
    const batch = detail.kind === 'batch';
    await f.record({
      kind: 'pick.confirm',
      taskKind: 'pick',
      taskId: id,
      payload: {
        ...(batch ? {} : { lineId: lines[0].id }),
        binId: s.binId,
        skuId: lines[0].skuId,
        qty,
        ...(slot ? { toteSlot: slot } : {}),
      },
      summary: `Pick ${qty} × ${skuCode} from ${s.binCode}${slot ? ` → slot ${slot}` : ''} (${task.ref})`,
    });
    fb.give('success', `Picked ${qty} × ${skuCode}`);
    save(applyPick(detail, batch ? portions(lines, qty) : [{ lineId: lines[0].id, qty }]));
    setStep({ kind: 'bin' });
  };

  const confirmQty = (s: Stop) => {
    if (step.kind !== 'qty') return;
    const max = step.lines.reduce((sum, l) => sum + openQty(l), 0);
    if (!(step.qty > 0) || step.qty > max + 1e-9)
      return fb.give('error', `Quantity must be between 0 and ${max}`);
    if (detail.kind === 'cluster') {
      fb.give('success');
      setStep({ ...step, kind: 'tote' });
      return;
    }
    void confirm(s, step.lines, step.skuCode, step.qty);
  };

  const onScanSlotTote = (s: Stop, code: string) => {
    if (step.kind !== 'tote') return;
    const slot = step.lines[0].toteSlot ?? 1;
    const expected = detail.toteCodes?.[slot - 1];
    if (expected && code.trim().toUpperCase() !== expected)
      return fb.give('error', `Wrong tote: put it in slot ${slot}, tote ${expected}`);
    void confirm(s, step.lines, step.skuCode, step.qty);
  };

  // ------------------------------------------------------------ short pick
  const startShort = async (
    s: Stop,
    picked?: { lines: PickLine[]; skuCode: string; qty: number },
  ) => {
    let current = detail;
    if (picked && picked.qty > 0) {
      // What was found is picked first; the rest of the line is the short.
      await confirm(s, picked.lines, picked.skuCode, picked.qty);
      current = applyPick(
        detail,
        detail.kind === 'batch'
          ? portions(picked.lines, picked.qty)
          : [{ lineId: picked.lines[0].id, qty: picked.qty }],
      );
    }
    const line =
      current.lines.find((l) => l.id === picked?.lines[0].id && openQty(l) > 0) ??
      s.lines.find((l) => current.lines.some((c) => c.id === l.id && openQty(c) > 0));
    if (!line) return setStep({ kind: 'bin' });
    setStep({ kind: 'short', lineId: line.id });
  };

  // ------------------------------------------------------------ complete
  const onScanDropOff = (code: string) => {
    const hit = findBin(bins, code);
    if (!hit) return fb.give('error', `Unknown drop-off point ${code}`);
    fb.give(
      DROP_OFF_ZONES.has(hit.zoneKind) ? 'success' : 'warning',
      DROP_OFF_ZONES.has(hit.zoneKind) ? '' : `${hit.code} is not a packing or staging point`,
    );
    setDropOff(hit);
  };

  const complete = async () => {
    setBusy(true);
    try {
      await f.record({
        kind: 'pick.complete',
        taskKind: 'pick',
        taskId: id,
        payload: dropOff ? { dropOffBinId: dropOff.id } : {},
        summary: `Complete ${task.ref}${dropOff ? `, dropped at ${dropOff.code}` : ''}`,
      });
      fb.give('success');
      await f.store.remove(pickCacheKey(id));
      await leave(task, 'done');
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------ render
  const picked = +detail.lines.reduce((s, l) => s + l.qtyPicked, 0).toFixed(3);
  const shorted = +detail.lines.reduce((s, l) => s + l.qtyShort, 0).toFixed(3);
  const progress = (
    <p className="fl-hint">
      {picked} of {total} picked{shorted ? ` · ${shorted} short` : ''} · {left} left
    </p>
  );

  let body: JSX.Element;
  if (needsTotes && detail.status !== 'completed' && stop) {
    body = (
      <>
        <div className="fl-card">
          <h2>{detail.kind === 'cluster' ? `Cart with ${slots} totes` : 'Tote'}</h2>
          <p className="fl-big">
            {detail.kind === 'cluster' ? (
              <>
                Scan the tote for slot <b>{totes.length + 1}</b> of {slots}
              </>
            ) : (
              'Scan an empty tote'
            )}
          </p>
          {totes.length > 0 && <p className="fl-hint">On the cart: {totes.join(', ')}</p>}
        </div>
        <ScanInput
          prompt={
            detail.kind === 'cluster' ? `Scan tote for slot ${totes.length + 1}` : 'Scan a tote'
          }
          onScan={(c) => void onScanTote(c)}
        />
      </>
    );
  } else if (!stop) {
    body = (
      <>
        <div className="fl-card">
          <h2>All lines done</h2>
          {progress}
          <p>
            {dropOff ? (
              <>
                Drop-off: <b>{dropOff.code}</b>
              </>
            ) : (
              'Take the totes to the packing drop-off and scan it.'
            )}
          </p>
        </div>
        <ScanInput prompt="Scan the drop-off point" onScan={onScanDropOff} />
      </>
    );
  } else if (step.kind === 'short') {
    const line = detail.lines.find((l) => l.id === step.lineId);
    body = line ? (
      <ShortPanel
        key={line.id}
        picklistId={id}
        line={line}
        stop={stop}
        reasons={shortReasons}
        onCancel={() => setStep({ kind: 'item' })}
        onDone={(next, message) => {
          fb.give('warning', message);
          save(next(detail));
          setStep({ kind: 'bin' });
        }}
      />
    ) : (
      <p className="fl-empty">That line is no longer open.</p>
    );
  } else {
    const atBin = step.kind !== 'bin';
    const otherBins = detail.lines.some(
      (l) => l.status === 'open' && openQty(l) > 0 && l.binId !== stop.binId,
    );
    body = (
      <>
        <div className="fl-card">
          <p className="fl-big">
            {atBin ? 'At' : 'Go to'} <b>{stop.binCode}</b>{' '}
            <small className="fl-muted">zone {stop.zoneCode}</small>
          </p>
          <ul className="fl-lines">
            {stop.lines.map((l) => (
              <li key={l.id}>
                <b>{openQty(l)}</b> × {l.skuCode} <small>{l.skuName}</small>
                {l.batchNo ? ` · batch ${l.batchNo}` : ''}
                {detail.kind === 'cluster' && l.toteSlot
                  ? ` · slot ${l.toteSlot}${l.toteCode ? ` (${l.toteCode})` : ''}`
                  : ''}
              </li>
            ))}
          </ul>
          {progress}
        </div>
        {step.kind === 'bin' && (
          <ScanInput prompt={`Scan bin ${stop.binCode}`} onScan={(c) => onScanBin(stop, c)} />
        )}
        {(step.kind === 'item' || step.kind === 'qty') && (
          <ScanInput
            prompt={step.kind === 'qty' ? `Scan more ${step.skuCode}, or confirm` : 'Scan item'}
            onScan={(c) => onScanItem(stop, c)}
          />
        )}
        {step.kind === 'qty' && (
          <div className="fl-card">
            <h2>{step.skuCode}</h2>
            <QtyInput
              value={step.qty}
              onChange={(qty) => setStep({ ...step, qty })}
              label="Units picked"
            />
            <div className="fl-row">
              <button className="fl-btn primary" type="button" onClick={() => confirmQty(stop)}>
                Confirm
              </button>
              <button
                className="fl-btn"
                type="button"
                onClick={() =>
                  void startShort(stop, { lines: step.lines, skuCode: step.skuCode, qty: step.qty })
                }
              >
                Short pick
              </button>
            </div>
          </div>
        )}
        {step.kind === 'tote' && (
          <>
            <p className="fl-big">
              Put {step.qty} × {step.skuCode} in slot <b>{step.lines[0].toteSlot ?? 1}</b>
              {detail.toteCodes?.[(step.lines[0].toteSlot ?? 1) - 1]
                ? ` (${detail.toteCodes[(step.lines[0].toteSlot ?? 1) - 1]})`
                : ''}
            </p>
            <ScanInput
              prompt={`Scan tote for slot ${step.lines[0].toteSlot ?? 1}`}
              onScan={(c) => onScanSlotTote(stop, c)}
            />
          </>
        )}
        <div className="fl-row">
          {step.kind === 'item' && (
            <button className="fl-btn" type="button" onClick={() => void startShort(stop)}>
              Short pick
            </button>
          )}
          {otherBins && (step.kind === 'bin' || step.kind === 'item') && (
            <button className="fl-btn ghost" type="button" onClick={() => void skipBin(stop)}>
              Skip bin
            </button>
          )}
        </div>
      </>
    );
  }

  return (
    <Screen
      title={`Pick ${task.ref}`}
      onBack={pause}
      backLabel="Pause"
      flash={fb.flash}
      footer={
        !stop ? (
          <button
            className="fl-btn primary"
            type="button"
            disabled={busy}
            onClick={() => void complete()}
          >
            Complete
          </button>
        ) : undefined
      }
    >
      <p className="fl-hint">
        {detail.kind} pick · {detail.orderCount} order(s) · {detail.waveNo}
      </p>
      {body}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
    </Screen>
  );
}

/**
 * Short pick (§7.7): a reason is required. Online, the nearest other bin holding the same SKU
 * and batch is offered first (for a whole, untouched line); taking it moves the line there.
 * Otherwise the short is recorded and the server opens a count task on the bin.
 */
function ShortPanel({
  picklistId,
  line,
  stop,
  reasons,
  onCancel,
  onDone,
}: {
  picklistId: string;
  line: PickLine;
  stop: Stop;
  reasons: { code: string; label: string }[];
  onCancel(): void;
  onDone(apply: (d: PickListDetail) => PickListDetail, message: string): void;
}) {
  const f = useFloor();
  const open = openQty(line);
  const [qty, setQty] = useState(open);
  const [reason, setReason] = useState('');
  const [offer, setOffer] = useState<PickAlternatives['offer']>(null);
  const [busy, setBusy] = useState(false);
  const whole = line.qtyPicked === 0 && line.qtyShort === 0;

  useEffect(() => {
    if (!whole || !f.online) return;
    let live = true;
    f.api
      .pickAlternatives(picklistId, line.id)
      .then((res) => live && setOffer(res.offer && res.offer.qty >= open ? res.offer : null))
      .catch((error) => f.handleError(error));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id]);

  const send = async (alternative?: NonNullable<PickAlternatives['offer']>) => {
    setBusy(true);
    try {
      await f.record({
        kind: 'pick.short',
        taskKind: 'pick',
        taskId: picklistId,
        payload: {
          lineId: line.id,
          reasonCode: reason,
          qty: alternative ? open : qty,
          ...(alternative ? { alternativeBinId: alternative.binId } : {}),
        },
        summary: alternative
          ? `Short ${line.skuCode} in ${stop.binCode}: pick from ${alternative.binCode} instead`
          : `Short ${qty} × ${line.skuCode} in ${stop.binCode} (${reason})`,
      });
      if (alternative) {
        const zone = f.boot?.masters.bins.find((b) => b.id === alternative.binId)?.zone;
        onDone(
          (d) =>
            applyRelocate(d, line.id, {
              binId: alternative.binId,
              binCode: alternative.binCode,
              zoneCode: zone,
            }),
          `Pick ${line.skuCode} from ${alternative.binCode} instead`,
        );
      } else
        onDone(
          (d) => applyShort(d, line.id, qty, reason),
          `${qty} × ${line.skuCode} recorded short; the bin will be counted`,
        );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-card">
      <h2>
        Short pick · {line.skuCode} in {stop.binCode}
      </h2>
      <p className="fl-hint">
        {open} open on this line
        {line.toteSlot ? ` · slot ${line.toteSlot}` : ''}
      </p>
      <label className="fl-field">
        <span>Reason</span>
        <select className="fl-input" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Choose…</option>
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      {offer ? (
        <>
          <p>
            <b>{offer.binCode}</b> holds {offer.qty} of the same item and batch.
          </p>
          <button
            className="fl-btn primary block"
            type="button"
            disabled={busy || !reason}
            onClick={() => void send(offer)}
          >
            Pick from {offer.binCode} instead
          </button>
        </>
      ) : null}
      <QtyInput value={qty} onChange={setQty} label="Units short" />
      <div className="fl-row">
        <button
          className="fl-btn"
          type="button"
          disabled={busy || !reason || !(qty > 0) || qty > open}
          onClick={() => void send()}
        >
          Record short
        </button>
        <button className="fl-btn ghost" type="button" onClick={onCancel}>
          Back
        </button>
      </div>
      {!f.online && whole && (
        <p className="fl-hint">Offline: other bins can't be checked, so the short is recorded.</p>
      )}
    </div>
  );
}
