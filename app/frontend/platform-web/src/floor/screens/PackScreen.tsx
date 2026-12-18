import { useEffect, useRef, useState } from 'react';
import { Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { SupervisorOverride } from '../components/SupervisorOverride';
import { WeighPanel } from '../components/WeighPanel';
import { useFloor } from '../floor-state';
import { FloorApiError, floorErrorMessage, isOffline } from '../lib/api';
import { compressImage, dataUrlToBlob, downloadZpl, openPdf } from '../lib/media';
import { createdIdKey } from '../lib/outbox';
import {
  applyBox,
  applyClose,
  applyItems,
  applyLabel,
  applyOverride,
  applyPhoto,
  applyWeight,
  checkScan,
  expectedWeight,
  fromSession,
  incompleteBundles,
  lineGroups,
  markReprinted,
  packageRef,
  packCacheKey,
  photoKey,
  startPackage,
  unitsIn,
  unitsToPack,
  type PackWork,
} from '../lib/pack';
import type { BoxPreset, FloorTask, LabelResponse, PackSession, WeightSource } from '../lib/types';
import { useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useFlushTask } from '../lib/use-flush';
import { useTaskActions } from '../lib/use-task';
import { ulid } from '../lib/ulid';

const OVERRIDE_PERMISSION = 'wms.packing.override_weight';

/**
 * Pack (task.md §11, P8-FL-01): scan tote / order → scan each unit (bundle components listed
 * under their bundle) → box → weight (scale or typed, flagged manual) → photo → Print (online:
 * the AWB comes from the courier) → scan the printed AWB → Close → Add box or Done.
 * Every scan is checked against the cached pack session first (wrong item, batch or too many
 * are refused with the error buzz) and then goes to the outbox as a `pack.*` event.
 */
export function PackScreen() {
  const f = useFloor();
  const { id = '', task } = useCurrentTask('pack');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const flush = useFlushTask('pack', id);
  const [work, setWork] = useState<PackWork | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [itemsDone, setItemsDone] = useState(false);
  const [label, setLabel] = useState<LabelResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [override, setOverride] = useState<null | { packageId: string }>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideNote, setOverrideNote] = useState('');
  const pendingAtOpen = useRef(f.pending.some((e) => e.taskKind === 'pack' && e.taskId === id));
  const workRef = useRef<PackWork | null>(null);
  workRef.current = work;
  const uploading = useRef(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const cached = (await f.store.get<PackWork>(packCacheKey(id))) ?? null;
      if (!pendingAtOpen.current)
        try {
          const fresh = fromSession(await f.api.packSession(id), cached);
          await f.store.set(packCacheKey(id), fresh);
          if (live) {
            setWork(fresh);
            setItemsDone(!!fresh.pkg && (!!fresh.pkg.boxPresetId || fresh.pkg.weightG !== null));
          }
          return;
        } catch (error) {
          f.handleError(error);
          if (!isOffline(error) && !cached) {
            if (live) setLoadError(floorErrorMessage(error));
            return;
          }
        }
      if (!live) return;
      if (cached) {
        setWork(cached);
        setItemsDone(!!cached.pkg && (!!cached.pkg.boxPresetId || cached.pkg.weightG !== null));
      } else setLoadError('This order is not on the device yet. Open it once while online.');
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const save = (next: PackWork) => {
    workRef.current = next;
    setWork(next);
    void f.store.set(packCacheKey(id), next);
  };

  // A photo taken offline goes up as soon as the device is back online.
  useEffect(() => {
    if (f.online && work?.pkg?.photo && !work.pkg.photo.fileId) void uploadPhoto();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.online, work?.pkg?.photo?.key]);

  const releaseTask: FloorTask = task ?? {
    kind: 'pack',
    id,
    ref: work?.session.order.orderNo ?? id,
    title: '',
    detail: '',
    qty: null,
    open: true,
    claimedBy: null,
    updatedAt: '',
  };
  const ref = task?.ref ?? work?.session.order.orderNo ?? work?.session.order.orderId ?? '';
  const pause = () => void leave(releaseTask, 'paused');

  if (!work)
    return (
      <Screen title={`Pack ${ref}`} onBack={pause} backLabel="Pause">
        {loadError ? (
          <p className="fl-error-text">{loadError}</p>
        ) : (
          <p className="fl-empty">Loading the order…</p>
        )}
      </Screen>
    );

  const session = work.session;
  const pkg = work.pkg;
  const boxes: BoxPreset[] = session.boxes.length ? session.boxes : (f.boot?.packing?.boxes ?? []);
  const settings = session.settings;
  const left = unitsToPack(session);
  const flagged = !!session.order.flaggedAt;
  const orderLabel = session.order.orderNo ?? session.order.orderId;
  const perms = f.session?.user.permissions ?? [];
  const overrideReasons = (f.boot?.masters.reasons ?? []).filter((r) => r.kind === 'override');
  const packing = f.boot?.packing;
  const scale =
    packing?.scales.find((s) => s.id === packing.station?.scaleId) ?? packing?.scales[0] ?? null;

  const record = (
    kind: Parameters<typeof f.record>[0]['kind'],
    payload: Record<string, unknown>,
    summary: string,
  ) => f.record({ kind, taskKind: 'pack', taskId: id, payload, summary });

  // ------------------------------------------------------------ scanning
  const onScanItem = async (code: string) => {
    const current = workRef.current;
    if (!current) return;
    if (flagged)
      return fb.give('error', `Order flagged: ${session.order.flagReason ?? 'ask a supervisor'}`);
    if (current.pkg?.labelPrintedAt)
      return fb.give('error', 'The label is printed: close this box, then add another');
    const check = checkScan(current.session, code, f.boot?.masters.skus ?? []);
    if (!check.ok) return fb.give('error', check.message);
    let next = current;
    if (!next.pkg) {
      const clientEventId = ulid();
      const stationId = packing?.station?.id ?? f.device?.stationId ?? null;
      await f.record({
        clientEventId,
        kind: 'pack.start',
        taskKind: 'pack',
        taskId: id,
        payload: stationId ? { stationId } : {},
        summary: `Start box ${next.closed.length + 1} for ${orderLabel}`,
      });
      next = startPackage(next, clientEventId);
    }
    await record(
      'pack.item',
      {
        ...packageRef(next.pkg!),
        barcode: code.trim(),
        skuId: check.skuId,
        ...(check.batchNo ? { batchNo: check.batchNo } : {}),
      },
      `Pack ${check.qty} × ${check.skuCode} (${orderLabel}, box ${next.pkg!.packageNo})`,
    );
    fb.give('success', `${check.qty} × ${check.skuCode} in box ${next.pkg!.packageNo}`);
    save(applyItems(next, check.allocations));
  };

  // ------------------------------------------------------------ server id for online steps
  const serverPackageId = async (): Promise<string | null> => {
    const current = workRef.current;
    if (!current?.pkg) return null;
    if (!(await flush())) {
      fb.give('error', 'Could not reach the server to send this box. Check the connection.');
      return null;
    }
    const p = workRef.current?.pkg ?? current.pkg;
    if (p.id) return p.id;
    let found = p.clientEventId
      ? ((await f.store.get<string>(createdIdKey(p.clientEventId))) ?? null)
      : null;
    if (!found) {
      try {
        const fresh: PackSession = await f.api.packSession(id);
        found =
          fresh.packages.find((x) => x.clientEventId && x.clientEventId === p.clientEventId)?.id ??
          fresh.packages.find((x) => x.status === 'open')?.id ??
          null;
      } catch (error) {
        f.handleError(error);
        fb.give('error', floorErrorMessage(error));
        return null;
      }
    }
    if (!found) {
      fb.give('error', 'The server has no open box for this order. See Exceptions.');
      return null;
    }
    const latest = workRef.current!;
    save({ ...latest, pkg: latest.pkg ? { ...latest.pkg, id: found } : latest.pkg });
    return found;
  };

  // ------------------------------------------------------------ box and weight
  const chooseBox = async (box: BoxPreset) => {
    if (!pkg) return;
    await record(
      'pack.box',
      { ...packageRef(pkg), boxPresetId: box.id },
      `Box ${box.code} for ${orderLabel} box ${pkg.packageNo}`,
    );
    fb.give('success');
    save(applyBox(workRef.current!, box));
  };

  const onWeight = async (weightG: number, source: WeightSource, scaleId: string | null) => {
    const current = workRef.current;
    if (!current?.pkg) return;
    await record(
      'pack.weight',
      { ...packageRef(current.pkg), weightG, source, ...(scaleId ? { scaleId } : {}) },
      `Weight ${weightG} g (${source}) for ${orderLabel} box ${current.pkg.packageNo}`,
    );
    const next = applyWeight(current, weightG, source);
    save(next);
    if (next.pkg?.weightStatus === 'out_of_tolerance')
      fb.give('error', 'Weight is outside the expected range: weigh again or get a supervisor');
    else
      fb.give(
        source === 'manual' ? 'warning' : 'success',
        source === 'manual' ? 'Typed weight recorded as MANUAL' : '',
      );
  };

  const requestOverride = async () => {
    if (!f.online) return fb.give('error', 'A weight override needs a connection');
    if (!overrideReason) return fb.give('error', 'Choose a reason for the override');
    setBusy(true);
    try {
      const packageId = await serverPackageId();
      if (!packageId) return;
      if (perms.includes(OVERRIDE_PERMISSION)) await sendOverride(packageId);
      else setOverride({ packageId });
    } finally {
      setBusy(false);
    }
  };

  const sendOverride = async (packageId: string, token?: string) => {
    try {
      const res = await f.api.overrideWeight(
        packageId,
        {
          reasonCode: overrideReason,
          ...(overrideNote.trim() ? { note: overrideNote.trim() } : {}),
        },
        token,
      );
      save(applyOverride(workRef.current!, res.weightOverrideByName));
      fb.give(
        'success',
        `Weight approved by ${res.weightOverrideByName ?? 'supervisor'}${res.skuFlagged?.length ? ` · weights flagged for review: ${res.skuFlagged.join(', ')}` : ''}`,
      );
    } catch (error) {
      f.handleError(error);
      fb.give('error', floorErrorMessage(error));
    }
  };

  // ------------------------------------------------------------ photo
  const onPhoto = async (file: File | undefined) => {
    const current = workRef.current;
    if (!file || !current?.pkg) return;
    try {
      const image = await compressImage(file);
      const key = photoKey(id, current.pkg.clientEventId ?? current.pkg.id ?? 'box');
      await f.store.set(key, image.dataUrl);
      save(applyPhoto(workRef.current!, { key, fileId: null, sizeBytes: image.sizeBytes }));
      fb.give('success', `Photo saved (${Math.round(image.sizeBytes / 1024)} KB)`);
      if (f.online) await uploadPhoto();
    } catch (error) {
      fb.give('error', error instanceof Error ? error.message : 'The photo could not be saved');
    }
  };

  /** Uploads the stored photo, then queues `pack.photo` with the file id. */
  const uploadPhoto = async (): Promise<boolean> => {
    const current = workRef.current;
    const photo = current?.pkg?.photo;
    if (!current?.pkg || !photo) return false;
    if (photo.fileId) return true;
    if (uploading.current || !photo.key) return false;
    uploading.current = true;
    try {
      const dataUrl = await f.store.get<string>(photo.key);
      if (!dataUrl) return false;
      const uploaded = await f.api.uploadFile(dataUrlToBlob(dataUrl), {
        kind: 'photo',
        ownerKind: 'package',
        ...(current.pkg.id ? { ownerId: current.pkg.id } : {}),
      });
      const latest = workRef.current!;
      await record(
        'pack.photo',
        { ...packageRef(latest.pkg!), fileId: uploaded.id },
        `Photo of ${orderLabel} box ${latest.pkg!.packageNo}`,
      );
      save(applyPhoto(latest, { key: null, fileId: uploaded.id, sizeBytes: photo.sizeBytes }));
      await f.store.remove(photo.key);
      return true;
    } catch (error) {
      f.handleError(error);
      if (!isOffline(error)) fb.give('error', `Photo upload failed: ${floorErrorMessage(error)}`);
      return false;
    } finally {
      uploading.current = false;
    }
  };

  // ------------------------------------------------------------ label, AWB, close
  const print = async () => {
    if (!f.online)
      return fb.give(
        'error',
        'Printing the label needs a connection: the AWB comes from the courier.',
      );
    setBusy(true);
    try {
      if (
        workRef.current?.pkg?.photo &&
        !workRef.current.pkg.photo.fileId &&
        !(await uploadPhoto())
      )
        return fb.give('error', 'The photo could not be uploaded yet. Try again when online.');
      const packageId = await serverPackageId();
      if (!packageId) return;
      const res = await f.api.printLabel(packageId);
      setLabel(res);
      save(applyLabel(workRef.current!, res));
      fb.give('success', `Label printed · AWB ${res.awb}: scan it from the label`);
    } catch (error) {
      f.handleError(error);
      if (error instanceof FloorApiError && error.code === 'WEIGHT_OUT_OF_TOLERANCE') {
        const current = workRef.current!;
        save({
          ...current,
          pkg: current.pkg && { ...current.pkg, weightStatus: 'out_of_tolerance' },
        });
      }
      fb.give('error', floorErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const onScanAwb = (code: string) => {
    const current = workRef.current;
    if (!current?.pkg?.awb) return;
    if (code.trim().toUpperCase() !== current.pkg.awb.toUpperCase())
      return fb.give('error', `AWB mismatch: this box's label is ${current.pkg.awb}`);
    fb.give('success', 'AWB matches');
    save({ ...current, pkg: { ...current.pkg, awbVerified: true } });
  };

  const close = async () => {
    const current = workRef.current;
    if (!current?.pkg) return;
    setBusy(true);
    try {
      await record(
        'pack.close',
        { ...packageRef(current.pkg), ...(current.pkg.awb ? { awb: current.pkg.awb } : {}) },
        `Close ${orderLabel} box ${current.pkg.packageNo}${current.pkg.awb ? ` · AWB ${current.pkg.awb}` : ''}`,
      );
      fb.give('success', `Box ${current.pkg.packageNo} closed`);
      setLabel(null);
      setItemsDone(false);
      save(applyClose(current));
    } finally {
      setBusy(false);
    }
  };

  const addBox = async () => {
    const current = workRef.current;
    if (!current) return;
    const clientEventId = ulid();
    const stationId = packing?.station?.id ?? f.device?.stationId ?? null;
    await f.record({
      clientEventId,
      kind: 'pack.start',
      taskKind: 'pack',
      taskId: id,
      payload: stationId ? { stationId } : {},
      summary: `Add box ${current.closed.length + 1} for ${orderLabel}`,
    });
    fb.give('success', `Box ${current.closed.length + 1} started`);
    save(startPackage(current, clientEventId));
  };

  const reprint = async (packageId: string) => {
    if (!f.online) return fb.give('error', 'Reprinting needs a connection');
    setBusy(true);
    try {
      const res = await f.api.printLabel(packageId);
      save(markReprinted(workRef.current!, packageId, res.awb));
      fb.give('success', `Label reprinted · AWB ${res.awb}`);
      if (res.pdfBase64) openPdf(res.pdfBase64);
    } catch (error) {
      f.handleError(error);
      fb.give('error', floorErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const done = async () => {
    await f.store.remove(packCacheKey(id));
    await leave(releaseTask, left <= 0 ? 'done' : 'paused');
  };

  // ------------------------------------------------------------ render
  const expected = pkg ? expectedWeight(session, pkg.items, pkg.tareG, settings) : null;
  const bundlesOpen = pkg ? incompleteBundles(session, pkg.items) : [];
  const photoRequired = settings.photoRequired;
  const weightOk =
    !!pkg && pkg.weightG !== null && ['ok', 'overridden', 'unchecked'].includes(pkg.weightStatus);
  const missing: string[] = [];
  if (pkg) {
    if (!unitsIn(pkg)) missing.push('items');
    if (bundlesOpen.length) missing.push(`whole bundles (${bundlesOpen.join(', ')})`);
    if (!pkg.boxPresetId) missing.push('box');
    if (!weightOk)
      missing.push(pkg.weightStatus === 'out_of_tolerance' ? 'weight approval' : 'weight');
    if (photoRequired && !pkg.photo) missing.push('photo');
  }
  const stale = work.closed.filter((c) => c.labelStale && c.id);

  const lines = (
    <div className="fl-card">
      <h2>Items</h2>
      <ul className="fl-lines">
        {lineGroups(session).map((g) => (
          <li key={g.key}>
            {g.bundle && (
              <div>
                <b>Bundle {g.bundle.skuCode}</b> × {g.bundle.qty} <small>{g.bundle.skuName}</small>
              </div>
            )}
            {g.lines.map((l) => (
              <div key={`${l.orderLineId}|${l.skuId}`} className={g.bundle ? 'fl-indent' : ''}>
                <b>
                  {l.packed}/{l.picked}
                </b>{' '}
                × {l.skuCode} <small>{l.skuName}</small>
                {l.bundle ? ` · ${l.bundle.perUnit} per bundle` : ''}
                {l.batches.some((b) => b.batchNo)
                  ? ` · batch ${l.batches
                      .filter((b) => b.batchNo)
                      .map((b) => b.batchNo)
                      .join(', ')}`
                  : ''}
                {l.remaining <= 0 ? ' ✓' : ''}
              </div>
            ))}
          </li>
        ))}
      </ul>
      <p className="fl-hint">{left} unit(s) left to pack</p>
    </div>
  );

  let body: JSX.Element;
  if (!pkg) {
    body = (
      <>
        {work.closed.length > 0 && (
          <div className="fl-card">
            <h2>Boxes</h2>
            <ul className="fl-lines">
              {work.closed.map((c) => (
                <li key={c.id ?? c.packageNo}>
                  Box {c.packageNo} · {c.units} unit(s){c.awb ? ` · AWB ${c.awb}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {left > 0 ? (
          <>
            {lines}
            {work.closed.length === 0 && (
              <ScanInput prompt="Scan item" onScan={(c) => void onScanItem(c)} />
            )}
          </>
        ) : (
          <div className="fl-card">
            <h2>All units packed</h2>
            <p>Every picked unit of {orderLabel} is in a closed box.</p>
          </div>
        )}
      </>
    );
  } else if (pkg.labelPrintedAt) {
    body = (
      <div className="fl-card">
        <h2>Box {pkg.packageNo} · label</h2>
        <p className="fl-big">
          AWB <b>{pkg.awb}</b>
        </p>
        <p className="fl-hint">
          The label goes to the station printer through the print agent.
          {label ? ' You can also open it here.' : ''}
        </p>
        {label && (
          <div className="fl-row">
            {label.pdfBase64 && (
              <button
                className="fl-btn small"
                type="button"
                onClick={() => openPdf(label.pdfBase64)}
              >
                Open label PDF
              </button>
            )}
            {label.zpl && (
              <button
                className="fl-btn small"
                type="button"
                onClick={() => downloadZpl(label.zpl, label.awb)}
              >
                Download ZPL
              </button>
            )}
          </div>
        )}
        {pkg.awbVerified ? (
          <p className="fl-ok-text">AWB scanned and matches. Stick the label and close the box.</p>
        ) : (
          <ScanInput prompt="Scan the printed AWB" onScan={onScanAwb} />
        )}
      </div>
    );
  } else {
    body = (
      <>
        <div className="fl-card">
          <h2>
            Box {pkg.packageNo} · {unitsIn(pkg)} unit(s)
          </h2>
          <ul className="fl-lines">
            {pkg.items.map((i) => (
              <li key={`${i.orderLineId}|${i.skuId}|${i.batchId ?? i.batchNo ?? ''}`}>
                <b>{i.qty}</b> × {i.skuCode}
                {i.batchNo ? ` · batch ${i.batchNo}` : ''}
              </li>
            ))}
          </ul>
          {bundlesOpen.length > 0 && (
            <p className="fl-warn-text">
              Bundle {bundlesOpen.join(', ')} is not whole in this box: pack every component.
            </p>
          )}
        </div>
        {!itemsDone ? (
          <>
            {lines}
            <ScanInput prompt="Scan item" onScan={(c) => void onScanItem(c)} />
            <button
              className="fl-btn block"
              type="button"
              disabled={!unitsIn(pkg)}
              onClick={() => setItemsDone(true)}
            >
              Items done: box, weight, photo
            </button>
          </>
        ) : (
          <>
            <div className="fl-card">
              <h2>Box size</h2>
              <div className="fl-row wrap">
                {boxes.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`fl-btn small${pkg.boxPresetId === b.id ? ' primary' : ''}`}
                    aria-pressed={pkg.boxPresetId === b.id}
                    onClick={() => void chooseBox(b)}
                  >
                    {b.code} · {b.lengthMm}×{b.widthMm}×{b.heightMm}
                  </button>
                ))}
              </div>
              {!boxes.length && (
                <p className="fl-hint">No box sizes are set up for this warehouse.</p>
              )}
            </div>

            <div className="fl-card">
              <h2>Weight</h2>
              {expected ? (
                <p className="fl-hint">
                  Expected {expected.expectedG} g (allowed {expected.minG}–{expected.maxG} g)
                </p>
              ) : (
                <p className="fl-hint">
                  Some items have no weight on file: the weight is not checked.
                </p>
              )}
              {pkg.weightG !== null && (
                <p className="fl-big">
                  {pkg.weightG} g{' '}
                  {pkg.weightSource === 'manual' ? (
                    <span className="fl-flag" title="Typed in: weaker evidence">
                      MANUAL
                    </span>
                  ) : (
                    <span className="fl-flag ok">scale</span>
                  )}{' '}
                  {pkg.weightStatus === 'ok' && <span className="fl-ok-text">within range</span>}
                  {pkg.weightStatus === 'overridden' && (
                    <span className="fl-warn-text">
                      approved by {pkg.overrideByName ?? 'supervisor'}
                    </span>
                  )}
                </p>
              )}
              {pkg.weightStatus === 'out_of_tolerance' ? (
                <div className="fl-block" role="alert">
                  <b>Weight out of tolerance.</b> Check the box contents and weigh again, or ask a
                  supervisor to approve it.
                  <label className="fl-field">
                    <span>Override reason</span>
                    <select
                      className="fl-input"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                    >
                      <option value="">Choose…</option>
                      {(overrideReasons.length
                        ? overrideReasons
                        : [{ code: 'weight_mismatch_ok', label: 'Weight mismatch OK' }]
                      ).map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <input
                    className="fl-input"
                    aria-label="Override note"
                    placeholder="Note (optional)"
                    value={overrideNote}
                    onChange={(e) => setOverrideNote(e.target.value)}
                  />
                  <div className="fl-row">
                    <button
                      className="fl-btn primary"
                      type="button"
                      disabled={busy || !f.online || !overrideReason}
                      onClick={() => void requestOverride()}
                    >
                      Supervisor override
                    </button>
                    <button
                      className="fl-btn"
                      type="button"
                      onClick={() => {
                        const current = workRef.current!;
                        save({
                          ...current,
                          pkg: current.pkg && {
                            ...current.pkg,
                            weightG: null,
                            weightSource: null,
                            weightStatus: 'pending',
                          },
                        });
                      }}
                    >
                      Weigh again
                    </button>
                  </div>
                  {!f.online && <p className="fl-hint">An override needs a connection.</p>}
                </div>
              ) : (
                pkg.weightStatus !== 'overridden' && (
                  <WeighPanel
                    scale={scale}
                    disabled={!pkg.boxPresetId}
                    onWeight={(w, s, scaleId) => void onWeight(w, s, scaleId)}
                  />
                )
              )}
              {!pkg.boxPresetId && <p className="fl-hint">Choose the box first.</p>}
            </div>

            <div className="fl-card">
              <h2>Photo{photoRequired ? '' : ' (optional)'}</h2>
              {pkg.photo ? (
                <p className="fl-ok-text">
                  Photo saved
                  {pkg.photo.fileId ? ' and uploaded' : ' on this device (uploads when online)'}
                </p>
              ) : (
                <p className="fl-hint">Seal the box, then take a photo of it.</p>
              )}
              <label className="fl-btn">
                {pkg.photo ? 'Retake photo' : 'Take photo'}
                <input
                  className="fl-file"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  aria-label="Take photo"
                  disabled={!weightOk}
                  onChange={(e) => {
                    void onPhoto(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              {!weightOk && <p className="fl-hint">Weigh the box first.</p>}
            </div>

            <button className="fl-btn ghost" type="button" onClick={() => setItemsDone(false)}>
              Back to items
            </button>
            {missing.length > 0 && (
              <p className="fl-hint">Before printing: {missing.join(', ')}.</p>
            )}
            {!f.online && (
              <p className="fl-warn-text">
                Printing the label needs a connection (the AWB comes from the courier). Your scans
                are saved on this device.
              </p>
            )}
          </>
        )}
      </>
    );
  }

  let footer: JSX.Element | undefined;
  if (pkg?.labelPrintedAt)
    footer = (
      <button
        className="fl-btn primary"
        type="button"
        disabled={busy || !pkg.awbVerified}
        onClick={() => void close()}
      >
        Close box
      </button>
    );
  else if (pkg && itemsDone)
    footer = (
      <button
        className="fl-btn primary"
        type="button"
        disabled={busy || missing.length > 0 || !f.online}
        onClick={() => void print()}
      >
        Print label
      </button>
    );
  else if (!pkg && work.closed.length > 0)
    footer = (
      <>
        {left > 0 && (
          <button className="fl-btn primary" type="button" onClick={() => void addBox()}>
            Add box
          </button>
        )}
        <button className="fl-btn" type="button" onClick={() => void done()}>
          {left > 0 ? 'Pause' : 'Done'}
        </button>
      </>
    );
  else if (!pkg && left <= 0)
    footer = (
      <button className="fl-btn primary" type="button" onClick={() => void done()}>
        Done
      </button>
    );

  return (
    <Screen title={`Pack ${ref}`} onBack={pause} backLabel="Pause" flash={fb.flash} footer={footer}>
      <p className="fl-hint">
        {orderLabel}
        {session.order.toteCodes.length ? ` · totes ${session.order.toteCodes.join(', ')}` : ''}
        {session.order.courierAccountId ? ` · ${session.order.courierAccountId}` : ''}
      </p>
      {flagged && (
        <div className="fl-block" role="alert">
          <b>Order flagged:</b> {session.order.flagReason ?? 'ask a supervisor'}. Do not pack it.
        </div>
      )}
      {stale.length > 0 && (
        <div className="fl-block" role="alert">
          <b>Labels out of date.</b> The box count changed: reprint these labels.
          {stale.map((c) => (
            <button
              key={c.id}
              className="fl-btn"
              type="button"
              disabled={busy || !f.online}
              onClick={() => void reprint(c.id!)}
            >
              Reprint box {c.packageNo}
              {c.awb ? ` (${c.awb})` : ''}
            </button>
          ))}
        </div>
      )}
      {body}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
      {override && (
        <SupervisorOverride
          permission={OVERRIDE_PERMISSION}
          reason={`Approve the weight of ${orderLabel} box ${pkg?.packageNo ?? ''} (${pkg?.weightG ?? '?'} g${expected ? `, expected ${expected.minG}–${expected.maxG} g` : ''}).`}
          onGranted={(o) => {
            const packageId = override.packageId;
            setOverride(null);
            void sendOverride(packageId, o.supervisorToken);
          }}
          onCancel={() => setOverride(null)}
        />
      )}
    </Screen>
  );
}
