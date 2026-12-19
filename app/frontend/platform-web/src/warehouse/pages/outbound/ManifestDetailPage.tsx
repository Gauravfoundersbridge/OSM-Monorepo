import { FormEvent, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { ManifestDetail } from '../../api/types';
import {
  openStoredFile,
  uploadFile,
  useCloseManifestMutation,
  useDispatchScanMutation,
  useDispatchSignatureMutation,
  useManifestQuery,
} from '../../api/warehouseApi';
import {
  Checkbox,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { formatDateTime, formatQty } from '../page-utils';
import { formatGrams, packageOf, resultError } from './outbound-utils';
import { LoudError, ManifestStatusBadge, OutboundNav } from './OutboundKit';

/**
 * One manifest (spec §7.5): scan boxes onto it (another courier's box is refused), see what is
 * still to scan, close it (accepting exceptions with a reason) and take the courier's
 * signature, which dispatches every package on it. Dispatched manifests are read-only.
 */
export function ManifestDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const canScan = usePermission('wms.dispatch.scan');
  const canClose = usePermission('wms.dispatch.close');
  const { data: m, error, refetch, isLoading } = useManifestQuery(id);
  const [closing, setClosing] = useState(false);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !m) return <Skeleton lines={6} />;

  return (
    <>
      <PageHeader
        title={`Manifest ${m.manifestNo}`}
        subtitle={
          <>
            {m.courierAccountId} · {m.locationCode} · opened {formatDateTime(m.createdAt)}
            {m.createdByName ? ` by ${m.createdByName}` : ''}{' '}
            <ManifestStatusBadge status={m.status} />
          </>
        }
        crumbs={[
          { label: 'Outbound' },
          { label: 'Manifests', to: '/warehouse/outbound/manifests' },
          { label: m.manifestNo },
        ]}
        actions={
          m.status === 'open' &&
          canClose && (
            <button type="button" className="wms-btn primary" onClick={() => setClosing(true)}>
              Close manifest
            </button>
          )
        }
      />
      <OutboundNav />
      <div className="wms-grid">
        <div className="wms-card">
          <h2>Progress</h2>
          <p>
            <strong>{formatQty(m.scannedCount)}</strong> scanned ·{' '}
            <strong>{formatQty(m.pendingCount)}</strong> packed, not scanned
            {m.exceptionCount > 0 && ` · ${formatQty(m.exceptionCount)} exception(s)`}
          </p>
          {m.closedAt && (
            <p>
              Closed {formatDateTime(m.closedAt)}
              {m.closedByName ? ` by ${m.closedByName}` : ''}
              {m.exceptionsAcceptedByName &&
                ` · exceptions accepted by ${m.exceptionsAcceptedByName}: ${m.exceptionReason ?? ''}`}
            </p>
          )}
        </div>
        {m.signature && <SignatureCard manifest={m} />}
      </div>
      {m.status === 'open' && canScan && <ScanCard manifest={m} />}
      {m.status === 'closed' && canScan && <SignatureForm manifest={m} />}
      {m.status === 'closed' && !canScan && (
        <p className="wms-muted">Waiting for the courier’s signature to dispatch.</p>
      )}
      <ScannedTable manifest={m} />
      {m.pending.length > 0 && <PendingTable manifest={m} />}
      {m.exceptions.length > 0 && <ExceptionsTable manifest={m} />}
      {closing && <CloseDialog manifest={m} onClose={() => setClosing(false)} />}
    </>
  );
}

function ScanCard({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  const [scan, { isLoading }] = useDispatchScanMutation();
  const [code, setCode] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const typed = code.trim();
    if (!typed) return;
    const result = await scan({ manifestId: manifest.id, code: typed });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      const p = result.data.package;
      setLast(
        result.data.duplicate
          ? `${p.ref} was already on this manifest`
          : `${p.ref}${p.awb ? ` (AWB ${p.awb})` : ''} scanned`,
      );
      setCode('');
    } else setLast(null);
    document.getElementById('dispatch-scan')?.focus();
  };

  return (
    <div className="wms-card">
      <h2>Scan boxes</h2>
      {failure && <LoudError message={failure} />}
      <form className="wms-scan" onSubmit={submit} aria-label="Box scan">
        <TextInput
          id="dispatch-scan"
          label="Scan box"
          hint="AWB or package reference. Only this courier’s boxes are accepted."
          autoFocus
          autoComplete="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <span />
        <button type="submit" className="wms-btn primary" disabled={isLoading || !code.trim()}>
          Scan
        </button>
      </form>
      {last && (
        <p className="wms-muted" role="status">
          {last}
        </p>
      )}
    </div>
  );
}

function ScannedTable({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  return (
    <div className="wms-card">
      <h2>On this manifest ({manifest.packages.length})</h2>
      {manifest.packages.length === 0 ? (
        <p className="wms-muted">No boxes scanned yet.</p>
      ) : (
        <table className="wms-table" aria-label="Scanned packages">
          <thead>
            <tr>
              <th>Package</th>
              <th>AWB</th>
              <th>Order</th>
              <th>Box</th>
              <th>Weight</th>
              <th>Scanned</th>
            </tr>
          </thead>
          <tbody>
            {manifest.packages.map((p) => (
              <tr key={p.id}>
                <td>{p.ref}</td>
                <td>{p.awb ?? '—'}</td>
                <td>{p.orderNo ?? p.orderId}</td>
                <td>{packageOf(p)}</td>
                <td>{formatGrams(p.weightG)}</td>
                <td>
                  {formatDateTime(p.scannedAt)}
                  {p.scannedByName && <div className="wms-muted">{p.scannedByName}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PendingTable({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  return (
    <div className="wms-card">
      <h2>Packed, not scanned ({manifest.pending.length})</h2>
      <p className="wms-muted">This courier’s packed boxes that are not on the manifest yet.</p>
      <table className="wms-table" aria-label="Pending packages">
        <thead>
          <tr>
            <th>Package</th>
            <th>AWB</th>
            <th>Order</th>
            <th>Box</th>
            <th>Packed</th>
          </tr>
        </thead>
        <tbody>
          {manifest.pending.map((p) => (
            <tr key={p.id}>
              <td>{p.ref}</td>
              <td>{p.awb ?? '—'}</td>
              <td>{p.orderNo ?? p.orderId}</td>
              <td>{packageOf(p)}</td>
              <td>{formatDateTime(p.closedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ExceptionsTable({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  return (
    <div className="wms-card">
      <h2>Exceptions ({manifest.exceptions.length})</h2>
      <ExceptionList manifest={manifest} />
    </div>
  );
}

function ExceptionList({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  return (
    <ul className="wms-trail" aria-label="Exceptions">
      {manifest.exceptions.map((x) => (
        <li key={x.packageId}>
          {x.ref}
          {x.awb ? ` (AWB ${x.awb})` : ''} · order {x.orderId} — {x.reason}
        </li>
      ))}
    </ul>
  );
}

/** Close: with unscanned boxes the exceptions must be accepted with a reason. */
function CloseDialog({
  manifest,
  onClose,
}: {
  manifest: ManifestDetail;
  onClose: () => void;
}): JSX.Element {
  const toast = useToast();
  const [close, { isLoading }] = useCloseManifestMutation();
  const [accept, setAccept] = useState(false);
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const hasExceptions = manifest.exceptions.length > 0 || manifest.pending.length > 0;
  const ready = !hasExceptions || (accept && reason.trim().length > 0);

  const submit = async (): Promise<void> => {
    const result = await close(
      hasExceptions
        ? { id: manifest.id, acceptExceptions: true, reason: reason.trim() }
        : { id: manifest.id },
    );
    const err = resultError(result);
    setFailure(err);
    if (!err) {
      toast(`${manifest.manifestNo} closed. Take the courier’s signature to dispatch.`, 'success');
      onClose();
    }
  };

  return (
    <Modal
      open
      title={`Close ${manifest.manifestNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`wms-btn ${hasExceptions ? 'danger' : 'primary'}`}
            disabled={!ready || isLoading}
            onClick={() => void submit()}
          >
            {hasExceptions ? 'Close with exceptions' : 'Close manifest'}
          </button>
        </>
      }
    >
      {failure && <LoudError message={failure} />}
      {hasExceptions ? (
        <>
          <p>
            Not every packed box of {manifest.courierAccountId} is on this manifest. Closing leaves
            these behind:
          </p>
          {manifest.exceptions.length > 0 ? (
            <ExceptionList manifest={manifest} />
          ) : (
            <ul className="wms-trail" aria-label="Exceptions">
              {manifest.pending.map((p) => (
                <li key={p.id}>
                  {p.ref}
                  {p.awb ? ` (AWB ${p.awb})` : ''} · order {p.orderNo ?? p.orderId} — not scanned
                </li>
              ))}
            </ul>
          )}
          <Checkbox
            label="Accept these exceptions"
            checked={accept}
            onChange={(e) => setAccept(e.target.checked)}
          />
          <TextInput
            label="Reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </>
      ) : (
        <p>
          All {formatQty(manifest.scannedCount)} box(es) are scanned. After closing, take the
          courier’s signature to dispatch.
        </p>
      )}
    </Modal>
  );
}

function SignatureForm({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  const toast = useToast();
  const [sign, { isLoading }] = useDispatchSignatureMutation();
  const [rep, setRep] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [fileId, setFileId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const upload = async (files: FileList | null): Promise<void> => {
    const file = files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const stored = await uploadFile(file, {
        kind: 'photo',
        locationId: manifest.locationId,
        ownerKind: 'manifest',
        ownerId: manifest.id,
      });
      setFileId(stored.id);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await sign({
      manifestId: manifest.id,
      courierRepName: rep.trim(),
      vehicleNo: vehicle.trim() || undefined,
      signatureFileId: fileId ?? undefined,
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      toast(
        `Dispatched ${formatQty(result.data.dispatchedPackages)} package(s), ${formatQty(
          result.data.dispatchedOrders,
        )} order(s)`,
        'success',
      );
  };

  return (
    <form className="wms-card" onSubmit={submit} aria-label="Courier signature">
      <h2>Courier signature</h2>
      <p className="wms-muted">
        The courier’s representative signs for {formatQty(manifest.scannedCount)} box(es). This
        dispatches them and makes the manifest read-only.
      </p>
      {failure && <LoudError message={failure} />}
      <div className="wms-form-grid three">
        <TextInput
          label="Courier representative"
          value={rep}
          maxLength={120}
          onChange={(e) => setRep(e.target.value)}
        />
        <TextInput
          label="Vehicle number (optional)"
          value={vehicle}
          maxLength={40}
          onChange={(e) => setVehicle(e.target.value)}
        />
        <label className="wms-field">
          Signature image (optional)
          <input
            type="file"
            accept="image/*"
            disabled={uploading}
            onChange={(e) => void upload(e.target.files)}
          />
          {fileId && <span>Signature attached</span>}
        </label>
      </div>
      <div className="wms-form-actions">
        <button
          type="submit"
          className="wms-btn primary"
          disabled={!rep.trim() || uploading || isLoading}
        >
          Sign and dispatch
        </button>
      </div>
    </form>
  );
}

function SignatureCard({ manifest }: { manifest: ManifestDetail }): JSX.Element {
  const s = manifest.signature!;
  return (
    <div className="wms-card" aria-label="Signature">
      <h2>Dispatched</h2>
      <dl className="wms-dl">
        <dt>Courier representative</dt>
        <dd>{s.courierRepName}</dd>
        <dt>Vehicle</dt>
        <dd>{s.vehicleNo ?? '—'}</dd>
        <dt>Signed</dt>
        <dd>
          {formatDateTime(s.signedAt)}
          {s.signedByName ? ` · recorded by ${s.signedByName}` : ''}
        </dd>
        <dt>Signature</dt>
        <dd>
          {s.signatureFileId ? (
            <button
              type="button"
              className="wms-link"
              onClick={() => void openStoredFile(s.signatureFileId!)}
            >
              View signature
            </button>
          ) : (
            'Not captured'
          )}
        </dd>
      </dl>
    </div>
  );
}
