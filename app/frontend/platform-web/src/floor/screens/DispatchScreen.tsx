import { useEffect, useRef, useState } from 'react';
import { Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { SignaturePad } from '../components/SignaturePad';
import { SupervisorOverride } from '../components/SupervisorOverride';
import { useFloor } from '../floor-state';
import { floorErrorMessage, isOffline } from '../lib/api';
import { canvasToPng } from '../lib/media';
import { applyDispatchScan, dispatchCacheKey, matchDispatch } from '../lib/pack';
import type { FloorTask, ManifestDetail } from '../lib/types';
import { useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useFlushTask } from '../lib/use-flush';
import { useTaskActions } from '../lib/use-task';

const CLOSE_PERMISSION = 'wms.dispatch.close';

/**
 * Dispatch (task.md §11, P8-FL-01): courier manifest → scan each AWB (`dispatch.scan`, works
 * offline against the cached pending list) → running count → Close (online; supervisor PIN
 * when the user lacks `wms.dispatch.close`; packages left unscanned need "accept exceptions"
 * and a reason) → courier signature on the screen → `dispatch.signature`.
 */
export function DispatchScreen() {
  const f = useFloor();
  const { id = '', task } = useCurrentTask('dispatch');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const flush = useFlushTask('dispatch', id);
  const [detail, setDetail] = useState<ManifestDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [accept, setAccept] = useState(false);
  const [reason, setReason] = useState('');
  const [supervisor, setSupervisor] = useState(false);
  const [repName, setRepName] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [inked, setInked] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pendingAtOpen = useRef(f.pending.some((e) => e.taskKind === 'dispatch' && e.taskId === id));
  const detailRef = useRef<ManifestDetail | null>(null);
  detailRef.current = detail;

  useEffect(() => {
    let live = true;
    void (async () => {
      const cached = await f.store.get<ManifestDetail>(dispatchCacheKey(id));
      if (!pendingAtOpen.current)
        try {
          const fresh = await f.api.manifest(id);
          await f.store.set(dispatchCacheKey(id), fresh);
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
      else setLoadError('This manifest is not on the device yet. Open it once while online.');
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const save = (next: ManifestDetail) => {
    detailRef.current = next;
    setDetail(next);
    void f.store.set(dispatchCacheKey(id), next);
  };

  const releaseTask: FloorTask = task ?? {
    kind: 'dispatch',
    id,
    ref: detail?.manifestNo ?? id,
    title: '',
    detail: '',
    qty: null,
    open: true,
    claimedBy: null,
    updatedAt: '',
  };
  const ref = task?.ref ?? detail?.manifestNo ?? '';
  const pause = () => void leave(releaseTask, 'paused');

  if (!detail)
    return (
      <Screen title={`Dispatch ${ref}`} onBack={pause} backLabel="Pause">
        {loadError ? (
          <p className="fl-error-text">{loadError}</p>
        ) : (
          <p className="fl-empty">Loading the manifest…</p>
        )}
      </Screen>
    );

  const perms = f.session?.user.permissions ?? [];

  // ------------------------------------------------------------ scanning
  const onScan = async (code: string) => {
    const current = detailRef.current!;
    if (current.status !== 'open') return fb.give('error', 'This manifest is closed');
    const match = matchDispatch(current, code);
    if (match.kind === 'scanned')
      return fb.give('warning', `${match.pkg.awb ?? match.pkg.ref} is already scanned`);
    if (match.kind === 'unknown')
      return fb.give(
        'error',
        `${code.trim()} is not waiting on this manifest (another courier, not packed, or already dispatched)`,
      );
    await f.record({
      kind: 'dispatch.scan',
      taskKind: 'dispatch',
      taskId: id,
      payload: { code: code.trim() },
      summary: `Scan ${match.pkg.awb ?? match.pkg.ref} onto ${current.manifestNo}`,
    });
    fb.give(
      'success',
      `${match.pkg.awb ?? match.pkg.ref} · ${match.pkg.orderNo ?? match.pkg.orderId}`,
    );
    save(
      applyDispatchScan(
        detailRef.current!,
        match.pkg.id,
        new Date().toISOString(),
        f.session?.user.displayName ?? null,
      ),
    );
  };

  // ------------------------------------------------------------ close
  const exceptions = detail.pending.length > 0;
  const canClose = !exceptions || (accept && reason.trim().length > 0);

  const close = async (token?: string) => {
    setBusy(true);
    try {
      if (!(await flush())) {
        fb.give('error', 'Could not send the scans to the server. Check the connection.');
        return;
      }
      const res = await f.api.closeManifest(
        id,
        exceptions ? { acceptExceptions: true, reason: reason.trim() } : {},
        token,
      );
      save(res);
      setClosing(false);
      fb.give('success', `${res.manifestNo} closed: get the courier's signature`);
    } catch (error) {
      f.handleError(error);
      fb.give('error', floorErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const startClose = () => {
    if (!f.online) return fb.give('error', 'Closing a manifest needs a connection');
    if (!canClose) return fb.give('error', 'Accept the exceptions and give a reason');
    if (perms.includes(CLOSE_PERMISSION)) void close();
    else setSupervisor(true);
  };

  // ------------------------------------------------------------ signature
  const sign = async () => {
    if (!f.online) return fb.give('error', 'Saving the signature needs a connection');
    if (!repName.trim()) return fb.give('error', "Enter the courier representative's name");
    if (!inked || !canvas.current) return fb.give('error', 'Ask the courier to sign on the screen');
    setBusy(true);
    try {
      const png = await canvasToPng(canvas.current);
      if (!png) {
        fb.give('error', 'This device cannot save the signature image');
        return;
      }
      const file = await f.api.uploadFile(png, {
        kind: 'signature',
        ownerKind: 'manifest',
        ownerId: id,
      });
      await f.record({
        kind: 'dispatch.signature',
        taskKind: 'dispatch',
        taskId: id,
        payload: {
          courierRepName: repName.trim(),
          signatureFileId: file.id,
          ...(vehicleNo.trim() ? { vehicleNo: vehicleNo.trim() } : {}),
        },
        summary: `Dispatch ${detail.manifestNo}: signed by ${repName.trim()}`,
      });
      fb.give('success', `${detail.manifestNo} handed to the courier`);
      await f.store.remove(dispatchCacheKey(id));
      await leave(releaseTask, 'done');
    } catch (error) {
      f.handleError(error);
      fb.give('error', floorErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------ render
  const counts = (
    <p className="fl-big">
      <b>{detail.packages.length}</b> scanned · <b>{detail.pending.length}</b> to scan
    </p>
  );

  let body: JSX.Element;
  if (detail.status === 'dispatched' || detail.signature) {
    body = (
      <div className="fl-card">
        <h2>Dispatched</h2>
        {counts}
        <p>
          Signed by {detail.signature?.courierRepName ?? detail.courierRepName ?? 'the courier'}
          {detail.signature?.vehicleNo ? ` · vehicle ${detail.signature.vehicleNo}` : ''}
        </p>
      </div>
    );
  } else if (detail.status === 'closed') {
    body = (
      <div className="fl-card">
        <h2>Courier signature</h2>
        {counts}
        {detail.exceptionCount > 0 && (
          <p className="fl-warn-text">
            {detail.exceptionCount} exception(s) accepted
            {detail.exceptionsAcceptedByName ? ` by ${detail.exceptionsAcceptedByName}` : ''}
            {detail.exceptionReason ? `: ${detail.exceptionReason}` : ''}
          </p>
        )}
        <label className="fl-field">
          <span>Courier representative</span>
          <input
            className="fl-input"
            value={repName}
            onChange={(e) => setRepName(e.target.value)}
          />
        </label>
        <label className="fl-field">
          <span>Vehicle number</span>
          <input
            className="fl-input"
            autoCapitalize="characters"
            value={vehicleNo}
            onChange={(e) => setVehicleNo(e.target.value)}
          />
        </label>
        <SignaturePad
          canvasRef={canvas}
          onInk={() => setInked(true)}
          onClear={() => setInked(false)}
        />
        <button
          className="fl-btn primary block"
          type="button"
          disabled={busy || !repName.trim() || !inked || !f.online}
          onClick={() => void sign()}
        >
          Save signature and dispatch
        </button>
        {!f.online && <p className="fl-hint">Saving the signature needs a connection.</p>}
      </div>
    );
  } else {
    body = (
      <>
        <div className="fl-card">
          <h2>{detail.courierAccountId}</h2>
          {counts}
        </div>
        {!closing && <ScanInput prompt="Scan AWB" onScan={(c) => void onScan(c)} />}
        {closing && (
          <div className="fl-card">
            <h2>Close {detail.manifestNo}</h2>
            {exceptions ? (
              <>
                <p className="fl-warn-text">
                  {detail.pending.length} packed package(s) of this courier are not scanned:
                </p>
                <ul className="fl-lines">
                  {detail.pending.map((p) => (
                    <li key={p.id}>
                      {p.awb ?? p.ref} · {p.orderNo ?? p.orderId} · box {p.packageNo} of{' '}
                      {p.packageCount}
                    </li>
                  ))}
                </ul>
                <label className="fl-check">
                  <input
                    type="checkbox"
                    checked={accept}
                    onChange={(e) => setAccept(e.target.checked)}
                  />
                  Accept exceptions (they stay packed for the next manifest)
                </label>
                <label className="fl-field">
                  <span>Exception reason</span>
                  <input
                    className="fl-input"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <p>Every packed package of this courier is scanned.</p>
            )}
            <div className="fl-row">
              <button
                className="fl-btn primary"
                type="button"
                disabled={busy || !canClose || !f.online}
                onClick={startClose}
              >
                Close manifest
              </button>
              <button className="fl-btn" type="button" onClick={() => setClosing(false)}>
                Back to scanning
              </button>
            </div>
            {!f.online && <p className="fl-hint">Closing needs a connection.</p>}
          </div>
        )}
        {detail.packages.length > 0 && (
          <div className="fl-card">
            <h2>Scanned</h2>
            <ul className="fl-lines">
              {[...detail.packages].reverse().map((p) => (
                <li key={p.id}>
                  {p.awb ?? p.ref} · {p.orderNo ?? p.orderId}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  }

  return (
    <Screen
      title={`Dispatch ${ref}`}
      onBack={pause}
      backLabel="Pause"
      flash={fb.flash}
      footer={
        detail.status === 'open' && !closing ? (
          <button className="fl-btn primary" type="button" onClick={() => setClosing(true)}>
            Close manifest…
          </button>
        ) : undefined
      }
    >
      <p className="fl-hint">
        {detail.manifestNo} · {detail.status}
      </p>
      {body}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
      {supervisor && (
        <SupervisorOverride
          permission={CLOSE_PERMISSION}
          reason={`Close manifest ${detail.manifestNo}${exceptions ? ` with ${detail.pending.length} exception(s)` : ''}.`}
          onGranted={(o) => {
            setSupervisor(false);
            void close(o.supervisorToken);
          }}
          onCancel={() => setSupervisor(false)}
        />
      )}
    </Screen>
  );
}
