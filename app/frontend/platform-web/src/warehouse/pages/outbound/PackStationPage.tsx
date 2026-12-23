import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { PackageDetail, PackLine, PackSession } from '../../api/types';
import {
  openStoredFile,
  uploadFile,
  useAddPackagePhotoMutation,
  useClosePackageMutation,
  useOverrideWeightMutation,
  usePackItemMutation,
  usePackSessionQuery,
  usePrintLabelMutation,
  useRecordWeightMutation,
  useRemovePackItemMutation,
  useSetPackageBoxMutation,
  useStartPackageMutation,
  useStationsQuery,
} from '../../api/warehouseApi';
import {
  ConfirmDialog,
  ErrorState,
  NumberInput,
  PageHeader,
  Select,
  Skeleton,
  StatusBadge,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { useReasonOptions } from '../inventory/inventory-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { formatGrams, openPdfBase64, packageOf, resultError } from './outbound-utils';
import {
  LoudError,
  OutboundNav,
  OutboundStatus,
  PackageStatusBadge,
  WeightStatusBadge,
  WeightValue,
} from './OutboundKit';
import { UnpackDialog } from './PackDialogs';

/**
 * Pack station (spec §7.4, task.md P8-FE-01): desk packing of one order. Start a box, scan
 * every unit (wrong item, wrong batch and over-pack are refused), set the box, weigh against
 * the expected weight, photograph, print the label and close. Multi-box orders add boxes.
 */
export function PackStationPage(): JSX.Element {
  const { orderId = '' } = useParams();
  const { data: s, error, refetch, isLoading } = usePackSessionQuery(orderId);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !s) return <Skeleton lines={6} />;

  const name = s.order.orderNo ?? s.order.orderId;
  const open = s.packages.find((p) => p.status === 'open');
  const others = s.packages.filter((p) => p.status !== 'open');
  const remaining = s.lines.reduce((n, l) => n + l.remaining, 0);

  return (
    <>
      <PageHeader
        title={`Pack ${name}`}
        subtitle={
          <>
            {s.order.courierAccountId ?? 'No courier'} · {s.order.locationCode} · cut-off{' '}
            {formatDateTime(s.order.cutoffAt)} · totes{' '}
            {s.order.toteCodes.length ? s.order.toteCodes.join(', ') : 'none'}{' '}
            <OutboundStatus status={s.order.status} />
          </>
        }
        crumbs={[
          { label: 'Outbound' },
          { label: 'Pack queue', to: '/warehouse/outbound/pack' },
          { label: name },
        ]}
      />
      <OutboundNav />
      {s.order.flagReason && (
        <div className="wms-banner warn" role="status">
          Order flagged: {s.order.flagReason}
        </div>
      )}
      {s.complete && (
        <div className="wms-banner" role="status">
          Every picked unit is in a closed package. The order is packed.{' '}
          <Link to="/warehouse/outbound/packed">See packed packages</Link>
        </div>
      )}
      <LinesCard session={s} />
      {open ? (
        <OpenPackage key={open.id} session={s} pkg={open} />
      ) : (
        remaining > 0 && <StartPackage session={s} hasPackages={s.packages.length > 0} />
      )}
      {others.length > 0 && <OtherPackages session={s} packages={others} />}
    </>
  );
}

/** Order lines with picked / packed / remaining; bundle components sit under their bundle. */
function LinesCard({ session }: { session: PackSession }): JSX.Element {
  const plain = session.lines.filter((l) => !l.bundle);
  const row = (l: PackLine, indent = false): JSX.Element => (
    <tr key={`${l.orderLineId}-${l.skuId}`}>
      <td style={indent ? { paddingLeft: 28 } : undefined}>
        <strong>{l.skuCode}</strong> <span className="wms-muted">{l.skuName}</span>
        {l.bundle && (
          <div className="wms-muted">
            {l.bundle.perUnit} per {l.bundle.skuCode}
          </div>
        )}
      </td>
      <td>
        {l.batches.filter((b) => b.batchNo).length
          ? l.batches
              .filter((b) => b.batchNo)
              .map((b) => `${b.batchNo} (${formatQty(b.remaining)} left)`)
              .join(', ')
          : '—'}
        {l.isBatchTracked && <div className="wms-muted">batch-tracked</div>}
      </td>
      <td>
        {l.barcodes.length
          ? l.barcodes
              .map((b) => (b.qtyPer > 1 ? `${b.barcode} ×${b.qtyPer}` : b.barcode))
              .join(', ')
          : '—'}
      </td>
      <td className="num">{formatQty(l.picked)}</td>
      <td className="num">{formatQty(l.packed)}</td>
      <td className="num">
        {l.remaining > 0 ? (
          <strong>{formatQty(l.remaining)}</strong>
        ) : (
          <StatusBadge status="done" tone="green" label="Done" />
        )}
      </td>
    </tr>
  );
  return (
    <div className="wms-card">
      <h2>Lines</h2>
      <table className="wms-table" aria-label="Order lines">
        <thead>
          <tr>
            <th>SKU</th>
            <th>Picked batch</th>
            <th>Barcodes</th>
            <th className="num">Picked</th>
            <th className="num">Packed</th>
            <th className="num">To pack</th>
          </tr>
        </thead>
        <tbody>
          {plain.map((l) => row(l))}
          {session.bundles.map((b) => (
            <BundleRows
              key={b.orderLineId}
              bundle={b}
              lines={session.lines.filter(
                (l) => l.bundle && l.orderLineId === b.orderLineId && l.bundle.skuId === b.skuId,
              )}
              row={row}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BundleRows({
  bundle,
  lines,
  row,
}: {
  bundle: PackSession['bundles'][number];
  lines: PackLine[];
  row: (l: PackLine, indent?: boolean) => JSX.Element;
}): JSX.Element {
  return (
    <>
      <tr>
        <td colSpan={6}>
          <StatusBadge status="bundle" tone="purple" label="Bundle" />{' '}
          <strong>
            {formatQty(bundle.qty)} × {bundle.skuCode}
          </strong>{' '}
          <span className="wms-muted">
            {bundle.skuName} · pack every component of a bundle in the same box
          </span>
        </td>
      </tr>
      {lines.map((l) => row(l, true))}
    </>
  );
}

function boxOptions(session: PackSession): { value: string; label: string }[] {
  return session.boxes.map((b) => ({
    value: b.id,
    label: `${b.code} — ${b.name} (${b.lengthMm}×${b.widthMm}×${b.heightMm} mm, tare ${b.tareG} g)`,
  }));
}

function StartPackage({
  session,
  hasPackages,
}: {
  session: PackSession;
  hasPackages: boolean;
}): JSX.Element {
  const canExecute = usePermission('wms.packing.execute');
  const toast = useToast();
  const [start, { isLoading }] = useStartPackageMutation();
  const { data: stations } = useStationsQuery(session.order.locationId, { skip: !canExecute });
  const [boxPresetId, setBoxPresetId] = useState('');
  const [stationId, setStationId] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const packing = (stations ?? []).filter((st) => st.kind === 'packing' && st.status === 'active');

  if (!canExecute)
    return (
      <div className="wms-card">
        <p className="wms-muted">Packing needs the pack permission.</p>
      </div>
    );

  const submit = async (): Promise<void> => {
    const result = await start({
      orderId: session.order.orderId,
      boxPresetId: boxPresetId || undefined,
      stationId: stationId || undefined,
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      toast(`Package ${result.data.ref} started`, 'success');
  };

  return (
    <div className="wms-card">
      <h2>{hasPackages ? 'Add a box' : 'Start packing'}</h2>
      {hasPackages && (
        <p className="wms-muted">
          Adding a box changes the box count, so labels already printed must be reprinted.
        </p>
      )}
      {failure && <LoudError message={failure} />}
      <div className="wms-form-grid three">
        <Select
          label="Box"
          value={boxPresetId}
          placeholder="Choose later"
          options={boxOptions(session)}
          onChange={(e) => setBoxPresetId(e.target.value)}
        />
        {packing.length > 0 && (
          <Select
            label="Packing station"
            value={stationId}
            placeholder="No station"
            options={packing.map((st) => ({ value: st.id, label: `${st.code} — ${st.name}` }))}
            onChange={(e) => setStationId(e.target.value)}
          />
        )}
        <button
          type="button"
          className="wms-btn primary"
          disabled={isLoading}
          onClick={() => void submit()}
        >
          {hasPackages ? 'Add box' : 'Start package'}
        </button>
      </div>
    </div>
  );
}

/** The box being packed: scan, contents, box, weight, photo, label, close. */
function OpenPackage({ session, pkg }: { session: PackSession; pkg: PackageDetail }): JSX.Element {
  const canExecute = usePermission('wms.packing.execute');
  const canOverride = usePermission('wms.packing.override_weight');
  const canUnpack = usePermission('wms.packing.unpack');
  const toast = useToast();
  const overrideReasons = useReasonOptions(['override']);
  const [packItem, packState] = usePackItemMutation();
  const [removeItem] = useRemovePackItemMutation();
  const [setBox] = useSetPackageBoxMutation();
  const [recordWeight, weightState] = useRecordWeightMutation();
  const [overrideWeight] = useOverrideWeightMutation();
  const [addPhoto] = useAddPackagePhotoMutation();
  const [printLabel, labelState] = usePrintLabelMutation();
  const [closePackage, closeState] = useClosePackageMutation();

  const [failure, setFailure] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [qty, setQty] = useState('1');
  const [batchNo, setBatchNo] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [boxPresetId, setBoxPresetId] = useState(pkg.boxPresetId ?? '');
  const [weight, setWeight] = useState('');
  const [overriding, setOverriding] = useState(false);
  const [overrideNote, setOverrideNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [label, setLabel] = useState<{ awb: string; reprint: string[] } | null>(null);
  const [awb, setAwb] = useState('');
  const [unpacking, setUnpacking] = useState(false);

  const batchTracked = session.lines.some((l) => l.isBatchTracked && l.remaining > 0);
  const outOfTolerance = pkg.weightStatus === 'out_of_tolerance';
  const photoMissing = session.settings.photoRequired && pkg.photoFileIds.length === 0;

  /** Runs an action: a refusal is shown loudly on the station, success as a toast. */
  const settle = (result: { error?: unknown } | { data: unknown }, success: string): boolean => {
    const err = resultError(result);
    setFailure(err);
    if (!err && success) toast(success, 'success');
    return !err;
  };

  const scan = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const typed = code.trim();
    if (!typed) return;
    const line = session.lines.find((l) => l.skuCode.toLowerCase() === typed.toLowerCase());
    const result = await packItem({
      id: pkg.id,
      ...(line ? { skuId: line.skuId } : { barcode: typed }),
      qty: Number(qty) > 0 ? Number(qty) : 1,
      batchNo: batchNo.trim() || undefined,
    });
    if (settle(result, '') && 'data' in result && result.data) {
      const units = result.data.added.reduce((n, a) => n + a.qty, 0);
      const sku =
        line?.skuCode ??
        session.lines.find((l) => l.skuId === result.data.added[0]?.skuId)?.skuCode ??
        typed;
      setLast(`${sku}: +${formatQty(units)} · ${formatQty(result.data.remaining)} left to pack`);
      setWarnings(result.data.warnings);
      setCode('');
      setQty('1');
    } else {
      setLast(null);
      setWarnings([]);
    }
    document.getElementById('pack-scan')?.focus();
  };

  const upload = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const stored = await uploadFile(file, {
          kind: 'photo',
          locationId: pkg.locationId,
          ownerKind: 'package',
          ownerId: pkg.id,
        });
        if (!settle(await addPhoto({ id: pkg.id, fileId: stored.id }), 'Photo saved')) break;
      }
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const print = async (): Promise<void> => {
    const result = await printLabel({ id: pkg.id, format: 'pdf' });
    if (settle(result, '') && 'data' in result && result.data) {
      setLabel({ awb: result.data.awb, reprint: result.data.reprint });
      toast(`Label printed: AWB ${result.data.awb}`, 'success');
      if (result.data.pdfBase64) openPdfBase64(result.data.pdfBase64);
    }
  };

  const close = async (): Promise<void> => {
    const result = await closePackage({ id: pkg.id, awb: awb.trim() || undefined });
    if ('data' in result && result.data)
      settle(
        result,
        result.data.orderPacked
          ? `${pkg.ref} closed. The order is packed.`
          : `${pkg.ref} closed. Add the next box for the rest.`,
      );
    else settle(result, '');
  };

  const reprintRefs = (label?.reprint ?? []).map(
    (r) => session.packages.find((p) => p.id === r)?.ref ?? r,
  );

  return (
    <div className="wms-card" aria-label={`Package ${pkg.ref}`}>
      <div className="wms-row-between">
        <h2>
          Package {pkg.ref} · box {packageOf(pkg)} <PackageStatusBadge status={pkg.status} />
        </h2>
        {canUnpack && (
          <button type="button" className="wms-btn danger" onClick={() => setUnpacking(true)}>
            Unpack
          </button>
        )}
      </div>
      {failure && <LoudError message={failure} />}

      {canExecute && (
        <>
          <form className="wms-scan" onSubmit={scan} aria-label="Item scan">
            <TextInput
              id="pack-scan"
              label="Scan item"
              hint="Unit, inner or case barcode, or the SKU code. Inner and case barcodes count every unit."
              autoFocus
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <NumberInput label="Qty" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
            <button
              type="submit"
              className="wms-btn primary"
              disabled={packState.isLoading || !code.trim()}
            >
              Add
            </button>
          </form>
          {batchTracked && (
            <TextInput
              label="Batch"
              hint="Batch-tracked items must come from the batch that was picked."
              value={batchNo}
              onChange={(e) => setBatchNo(e.target.value)}
            />
          )}
          {last && (
            <p className="wms-muted" role="status">
              Last scan {last}
            </p>
          )}
          {warnings.length > 0 && (
            <ul className="wms-problems">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </>
      )}

      <h3>In this box</h3>
      {pkg.items.length === 0 ? (
        <p className="wms-muted">Empty. Scan the first item.</p>
      ) : (
        <table className="wms-table" aria-label="Box contents">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Batch</th>
              <th>From bin</th>
              <th className="num">Qty</th>
              {canExecute && <th />}
            </tr>
          </thead>
          <tbody>
            {pkg.items.map((i) => (
              <tr key={i.id}>
                <td>
                  {i.skuCode} <span className="wms-muted">{i.skuName}</span>
                  {i.bundleSkuId && <div className="wms-muted">bundle component</div>}
                </td>
                <td>{i.batchNo ?? '—'}</td>
                <td>{i.binCode}</td>
                <td className="num">{formatQty(i.qty)}</td>
                {canExecute && (
                  <td>
                    <button
                      type="button"
                      className="wms-btn small"
                      onClick={async () =>
                        settle(
                          await removeItem({ id: pkg.id, itemId: i.id }),
                          `${i.skuCode} removed`,
                        )
                      }
                    >
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="wms-grid">
        <div>
          <h3>Box</h3>
          <p>
            {pkg.boxCode ?? 'No box chosen'}
            {pkg.lengthMm ? ` · ${pkg.lengthMm}×${pkg.widthMm}×${pkg.heightMm} mm` : ''}
          </p>
          {canExecute && (
            <div className="wms-inline-field">
              <Select
                label="Change box"
                value={boxPresetId}
                placeholder="Choose a box"
                options={boxOptions(session)}
                onChange={(e) => setBoxPresetId(e.target.value)}
              />
              <button
                type="button"
                className="wms-btn"
                disabled={!boxPresetId || boxPresetId === pkg.boxPresetId}
                onClick={async () => settle(await setBox({ id: pkg.id, boxPresetId }), 'Box set')}
              >
                Set box
              </button>
            </div>
          )}
        </div>
        <div>
          <h3>Weight</h3>
          <dl className="wms-dl">
            <dt>Expected</dt>
            <dd>
              {formatGrams(pkg.expectedWeightG)}
              {pkg.expectedWeightMinG !== null && pkg.expectedWeightMaxG !== null && (
                <span className="wms-muted">
                  {' '}
                  ({formatGrams(pkg.expectedWeightMinG)} – {formatGrams(pkg.expectedWeightMaxG)})
                </span>
              )}
            </dd>
            <dt>Weighed</dt>
            <dd>
              <WeightValue weightG={pkg.weightG} source={pkg.weightSource} />
            </dd>
            <dt>Check</dt>
            <dd>
              <WeightStatusBadge status={pkg.weightStatus} />
              {pkg.weightStatus === 'overridden' && pkg.weightOverrideByName && (
                <div className="wms-muted">
                  by {pkg.weightOverrideByName} · {pkg.weightOverrideReason}
                  {pkg.weightOverrideNote ? ` · ${pkg.weightOverrideNote}` : ''}
                </div>
              )}
            </dd>
          </dl>
          <p className="wms-muted">
            Tolerance ±{session.settings.weightTolerancePct}% (at least{' '}
            {session.settings.minToleranceG} g). Weights typed here are recorded as manual and
            flagged; the floor app reads the scale.
          </p>
          {canExecute && (
            <div className="wms-inline-field">
              <NumberInput
                label="Weight (g)"
                min={1}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
              <button
                type="button"
                className="wms-btn"
                disabled={!(Number(weight) > 0) || weightState.isLoading}
                onClick={async () => {
                  if (
                    settle(
                      await recordWeight({ id: pkg.id, weightG: Number(weight), source: 'manual' }),
                      'Weight recorded (manual)',
                    )
                  )
                    setWeight('');
                }}
              >
                Record weight
              </button>
            </div>
          )}
          {outOfTolerance &&
            (canOverride ? (
              <button
                type="button"
                className="wms-btn danger"
                onClick={() => {
                  setOverrideNote('');
                  setOverriding(true);
                }}
              >
                Override weight
              </button>
            ) : (
              <p className="wms-short">
                Re-weigh the box. If it is right, a supervisor must override the weight before the
                label prints.
              </p>
            ))}
        </div>
        <div>
          <h3>Photo</h3>
          <p>
            {pkg.photoFileIds.length} photo(s)
            {session.settings.photoRequired && ' · required before the label'}
          </p>
          <ul className="wms-trail">
            {pkg.photoFileIds.map((f, n) => (
              <li key={f}>
                <button type="button" className="wms-link" onClick={() => void openStoredFile(f)}>
                  Photo {n + 1}
                </button>
              </li>
            ))}
          </ul>
          {canExecute && (
            <label className="wms-field">
              Add photo of the sealed box
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploading}
                onChange={(e) => void upload(e.target.files)}
              />
            </label>
          )}
        </div>
      </div>

      {canExecute && (
        <div className="wms-fieldset">
          <h3>Label and close</h3>
          {pkg.labelPrintedAt ? (
            <p>
              Label printed {formatDateTime(pkg.labelPrintedAt)} · AWB <strong>{pkg.awb}</strong>
              {pkg.labelStale && (
                <>
                  {' '}
                  <StatusBadge status="stale" tone="red" label="Reprint: box count changed" />
                </>
              )}
            </p>
          ) : (
            <p className="wms-muted">
              Print the AWB label, the “{packageOf(pkg)}” label and the invoice, then close.
            </p>
          )}
          {label && (
            <div className="wms-banner" role="status">
              AWB <strong>{label.awb}</strong>
              {reprintRefs.length > 0 && <> · reprint the labels of {reprintRefs.join(', ')}</>}
            </div>
          )}
          <div className="wms-row-actions">
            <button
              type="button"
              className="wms-btn primary"
              disabled={labelState.isLoading || pkg.items.length === 0 || outOfTolerance}
              title={
                outOfTolerance
                  ? 'Weight outside tolerance: re-weigh or override first'
                  : photoMissing
                    ? 'Add the photo first'
                    : undefined
              }
              onClick={() => void print()}
            >
              {pkg.labelPrintedAt ? 'Reprint label' : 'Print label'}
            </button>
          </div>
          <div className="wms-inline-field">
            <TextInput
              label="Scan printed AWB (optional)"
              autoComplete="off"
              value={awb}
              onChange={(e) => setAwb(e.target.value)}
            />
            <button
              type="button"
              className="wms-btn primary"
              disabled={closeState.isLoading || pkg.items.length === 0}
              onClick={() => void close()}
            >
              Close package
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={overriding}
        title={`Override weight of ${pkg.ref}`}
        message={
          <>
            <p>
              Weighed {formatGrams(pkg.weightG)}; expected {formatGrams(pkg.expectedWeightMinG)} –{' '}
              {formatGrams(pkg.expectedWeightMaxG)}. The override is recorded against you; after 3
              overrides a SKU’s weights are flagged for review.
            </p>
            <TextInput
              label="Note (optional)"
              value={overrideNote}
              maxLength={500}
              onChange={(e) => setOverrideNote(e.target.value)}
            />
          </>
        }
        confirmLabel="Override"
        danger
        reasons={overrideReasons}
        onCancel={() => setOverriding(false)}
        onConfirm={async (reasonCode) => {
          if (!reasonCode) return;
          const result = await overrideWeight({
            id: pkg.id,
            reasonCode,
            note: overrideNote.trim() || undefined,
          });
          const flagged = 'data' in result && result.data ? result.data.skuFlagged : [];
          if (
            settle(
              result,
              flagged.length
                ? `Weight overridden. Weights flagged for review: ${flagged.join(', ')}`
                : 'Weight overridden',
            )
          )
            setOverriding(false);
        }}
      />
      {unpacking && <UnpackDialog pkg={pkg} onClose={() => setUnpacking(false)} />}
    </div>
  );
}

/** Closed (and later) packages of the order: reprint stale labels, unpack before manifesting. */
function OtherPackages({
  session,
  packages,
}: {
  session: PackSession;
  packages: PackageDetail[];
}): JSX.Element {
  const canExecute = usePermission('wms.packing.execute');
  const canUnpack = usePermission('wms.packing.unpack');
  const toast = useToast();
  const [printLabel] = usePrintLabelMutation();
  const [unpacking, setUnpacking] = useState<PackageDetail | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const reprint = async (p: PackageDetail): Promise<void> => {
    const result = await printLabel({ id: p.id, format: 'pdf' });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      toast(`Label reprinted: AWB ${result.data.awb}`, 'success');
      if (result.data.pdfBase64) openPdfBase64(result.data.pdfBase64);
    }
  };

  return (
    <div className="wms-card">
      <h2>Boxes of this order</h2>
      {failure && <LoudError message={failure} />}
      <table className="wms-table" aria-label="Packages">
        <thead>
          <tr>
            <th>Package</th>
            <th>Box</th>
            <th className="num">Units</th>
            <th>Weight</th>
            <th>AWB</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {packages.map((p) => (
            <tr key={p.id}>
              <td>
                {p.ref} <span className="wms-muted">{packageOf(p)}</span>
              </td>
              <td>{p.boxCode ?? '—'}</td>
              <td className="num">{formatQty(p.units)}</td>
              <td>
                <WeightValue weightG={p.weightG} source={p.weightSource} />{' '}
                <WeightStatusBadge status={p.weightStatus} />
              </td>
              <td>
                {p.awb ?? '—'}
                {p.labelStale && (
                  <div>
                    <StatusBadge status="stale" tone="red" label="Label out of date" />
                  </div>
                )}
              </td>
              <td>
                <PackageStatusBadge status={p.status} />
                {p.manifestNo && <div className="wms-muted">{p.manifestNo}</div>}
              </td>
              <td>
                <span className="wms-row-actions">
                  {canExecute && p.status === 'closed' && p.labelStale && (
                    <button type="button" className="wms-btn small" onClick={() => void reprint(p)}>
                      Reprint label
                    </button>
                  )}
                  {canUnpack && p.status === 'closed' && (
                    <button type="button" className="wms-btn small" onClick={() => setUnpacking(p)}>
                      Unpack
                    </button>
                  )}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {session.packages.length > 0 && (
        <p className="wms-muted">
          {packages.filter((p) => p.status !== 'unpacked').length} box(es) for this order.
        </p>
      )}
      {unpacking && <UnpackDialog pkg={unpacking} onClose={() => setUnpacking(null)} />}
    </div>
  );
}
