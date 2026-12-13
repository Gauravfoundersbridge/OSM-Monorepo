import { ShipmentNdrCases } from '../ndr/ShipmentNdrCases';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { listCourierAccounts } from '../couriers/api';
import { CourierAccount } from '../couriers/types';
import { errorMessages } from '../orders/api';
import { formatPaise } from '../orders/totals';
import {
  bulkShipments,
  generateLabel,
  getShipment,
  openFile,
  refreshTracking,
  shipmentAction,
  simulateTracking,
  updatePackages,
} from './api';
import { packagesFromRecord } from './packages';
import { PackagesEditor } from './PackagesEditor';
import { PackageInput, ShipmentAction, ShipmentRecord, ShipmentStatus } from './types';
import { age, dateTime, kg, shortDate, statusLabel } from './format';
import { CourierMark, Dialog, ShipmentStepper, StatusChip } from './ui';

const TABS = [
  'Tracking',
  'Packages',
  'Items',
  'Documents',
  'Charges',
  'NDR',
  'Notifications',
  'History',
] as const;
type Tab = (typeof TABS)[number];

type DialogKind =
  | 'cancel'
  | 'change-courier'
  | 'mark-delivered'
  | 'mark-lost'
  | 'convert-rto'
  | 'reattempt'
  | 'packages'
  | null;

/** Actions that open a dialog; the rest run straight away. */
const DIALOG_ACTIONS: Record<string, DialogKind> = {
  cancel: 'cancel',
  change_courier: 'change-courier',
  'change-courier': 'change-courier',
  mark_delivered: 'mark-delivered',
  'mark-delivered': 'mark-delivered',
  deliver: 'mark-delivered',
  mark_lost: 'mark-lost',
  'mark-lost': 'mark-lost',
  convert_rto: 'convert-rto',
  'convert-rto': 'convert-rto',
  initiate_rto: 'convert-rto',
  reattempt: 'reattempt',
  update_packages: 'packages',
};

const FALLBACK_ACTIONS: ShipmentAction[] = [
  { action: 'generate_label', label: 'Generate label', enabled: true },
  { action: 'request_pickup', label: 'Request pickup', enabled: true },
  { action: 'refresh_tracking', label: 'Refresh tracking', enabled: true },
  { action: 'change_courier', label: 'Change courier', enabled: true },
  { action: 'cancel', label: 'Cancel', enabled: true },
];

const SIM_TARGETS: ShipmentStatus[] = [
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'ndr',
  'delivered',
  'rto_initiated',
  'rto_delivered',
];

/** Shipment record (§6.3): header, ClickPost-style progress, action bar, tracking and documents. */
export function ShipmentDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '')
    ? (params.get('tab') as Tab)
    : 'Tracking';
  const [s, setS] = useState<ShipmentRecord | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogKind>(null);

  useEffect(() => {
    let active = true;
    setErrors([]);
    getShipment(id)
      .then((value) => active && setS(value))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [id, reloadKey]);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    setErrors([]);
    try {
      await fn();
      setNotice(`${label}: done.`);
      setDialog(null);
      setReloadKey((k) => k + 1);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  function onAction(action: string, label: string) {
    const kind = DIALOG_ACTIONS[action];
    if (kind) return setDialog(kind);
    if (action === 'generate_label' || action === 'regenerate_label')
      return void run(label, async () => {
        const res = await generateLabel(id);
        if (res.labelFileId) await openFile(res.labelFileId, `label-${res.awb}.pdf`);
      });
    if (action === 'refresh_tracking') return void run(label, () => refreshTracking(id));
    if (action === 'request_pickup' || action === 'add_to_manifest')
      return void run(label, async () => {
        const res = await bulkShipments(action, [id]);
        const failed = res.results.find((r) => !r.ok);
        if (failed) throw new Error(failed.error ?? `${label} failed`);
      });
    if (action === 'print_label' && s?.labelFileId)
      return void openFile(s.labelFileId, `label-${s.awb ?? s.shipmentNo}.pdf`);
    return void run(label, () => shipmentAction(id, action.replace(/_/g, '-')));
  }

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const actions = s?.actions?.length ? s.actions : FALLBACK_ACTIONS;
  const ndrEvents = s?.events.filter((e) => e.ndrReason || e.mappedStatus === 'ndr') ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Shipment {s?.shipmentNo ?? ''}</span>
          <h1 className="awb-title">
            {s ? (s.awb ?? 'No AWB yet') : 'Shipment'}
            {s?.awb && (
              <button
                type="button"
                className="ghost small"
                onClick={() => {
                  void navigator.clipboard?.writeText(s.awb ?? '');
                  setNotice('AWB copied.');
                }}
              >
                Copy
              </button>
            )}
          </h1>
          {s && (
            <p className="courier-cell">
              <CourierMark code={s.courierCode} label={s.courierLabel} />
              {s.courier?.providerName ?? s.courierLabel} · {s.courierLabel} · {s.mode}
              {s.subCourier ? ` · via ${s.subCourier}` : ''}
            </p>
          )}
        </div>
        <div className="actions">
          {s?.trackingUrl && (
            <a className="button" href={s.trackingUrl} target="_blank" rel="noreferrer">
              Customer tracking page
            </a>
          )}
          <Link className="button" to="/orders/shipments">
            Back to shipments
          </Link>
        </div>
      </div>

      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      {!s && errors.length === 0 && <p className="muted">Loading…</p>}

      {s && (
        <>
          <section className="card record-head" aria-label="Shipment summary">
            <div className="record-facts">
              <div>
                <span className="fact-label">Status</span>
                <span>
                  <StatusChip status={s.status} />{' '}
                  <span className="faint">{age(s.statusChangedAt)} in status</span>
                </span>
              </div>
              <div>
                <span className="fact-label">Order</span>
                <Link className="mono" to={`/orders/${s.orderId}`}>
                  {s.orderNo}
                </Link>
              </div>
              <div>
                <span className="fact-label">Destination</span>
                <span>
                  {s.destinationCity ?? '—'}, {s.destinationState ?? ''} {s.destinationPincode}
                </span>
              </div>
              <div>
                <span className="fact-label">Payment</span>
                <span>
                  {s.paymentMode === 'cod' ? `COD ${formatPaise(s.codAmountPaise)}` : 'Prepaid'}
                </span>
              </div>
              <div>
                <span className="fact-label">Promised</span>
                <span>{shortDate(s.promisedDeliveryDate)}</span>
              </div>
              <div>
                <span className="fact-label">Expected (EDD)</span>
                <span className={s.isDelayed ? 'warn-text' : undefined}>
                  {shortDate(s.expectedDeliveryDate)}
                  {s.isDelayed ? ' · delayed' : ''}
                </span>
              </div>
              <div>
                <span className="fact-label">Last scan</span>
                <span>
                  {s.lastEventStatus ?? '—'}
                  <span className="faint">
                    {s.lastEventLocation ? ` · ${s.lastEventLocation}` : ''}
                    {s.lastEventAt ? ` · ${dateTime(s.lastEventAt)}` : ''}
                  </span>
                </span>
              </div>
              <div>
                <span className="fact-label">Attempts</span>
                <span>{s.attempts}</span>
              </div>
            </div>
            <ShipmentStepper status={s.status} attempts={s.attempts} />
            {s.labelError && <p className="warn-text">Label failed: {s.labelError}</p>}
            {s.isStuck && (
              <p className="warn-text">No courier scan for a long time — this shipment is stuck.</p>
            )}
            <div className="action-bar" aria-label="Shipment actions">
              {s.labelFileId && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => void openFile(s.labelFileId ?? '', `label-${s.awb}.pdf`)}
                >
                  Print label
                </button>
              )}
              {actions.map((a) => (
                <button
                  key={a.action}
                  type="button"
                  className={a.action === 'cancel' ? 'danger' : undefined}
                  disabled={!a.enabled || busy}
                  title={a.reason}
                  onClick={() => onAction(a.action, a.label)}
                >
                  {a.label}
                </button>
              ))}
              <button type="button" disabled={busy} onClick={() => setDialog('packages')}>
                Update packages
              </button>
              {import.meta.env.DEV && (
                <select
                  aria-label="Simulate courier scan"
                  value=""
                  disabled={busy}
                  onChange={(e) =>
                    e.target.value &&
                    void run(`Simulated ${statusLabel(e.target.value)}`, () =>
                      simulateTracking(s.id, e.target.value),
                    )
                  }
                >
                  <option value="">Simulate scan (dev)…</option>
                  {SIM_TARGETS.map((t) => (
                    <option key={t} value={t}>
                      {statusLabel(t)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </section>

          <section className="card">
            <div className="status-tabs" role="tablist" aria-label="Shipment sections">
              {TABS.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={tab === name}
                  className={tab === name ? 'active' : undefined}
                  onClick={() =>
                    setParams(name === 'Tracking' ? {} : { tab: name }, { replace: true })
                  }
                >
                  {name}
                  {name === 'Tracking' && <span className="count">{s.events.length}</span>}
                  {name === 'NDR' && ndrEvents.length > 0 && (
                    <span className="count">{ndrEvents.length}</span>
                  )}
                </button>
              ))}
            </div>

            {tab === 'Tracking' && <TrackingTimeline record={s} />}
            {tab === 'Packages' && (
              <div className="table-wrap">
                <table className="orders-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>L × W × H (cm)</th>
                      <th className="num">Declared</th>
                      <th className="num">Packed (WMS)</th>
                      <th className="num">Volumetric</th>
                      <th>Contents</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.packages.map((p) => (
                      <tr key={p.id}>
                        <td>{p.packageNo}</td>
                        <td>
                          {p.lengthMm / 10} × {p.widthMm / 10} × {p.heightMm / 10}
                        </td>
                        <td className="num">{kg(p.declaredWeightG)}</td>
                        <td className="num">{kg(p.packedWeightG)}</td>
                        <td className="num">{kg(p.volumetricWeightG)}</td>
                        <td>{p.contents ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="faint">
                  Chargeable weight {kg(s.chargeableWeightG)}
                  {s.weightVarianceFlag
                    ? ' · weight variance flagged (packed vs declared > 10 %)'
                    : ''}
                </p>
              </div>
            )}
            {tab === 'Items' && (
              <div className="table-wrap">
                <table className="orders-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Title</th>
                      <th className="num">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.items.map((i) => (
                      <tr key={i.id}>
                        <td className="mono">{i.sku}</td>
                        <td>{i.title}</td>
                        <td className="num">{i.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tab === 'Documents' && (
              <div className="doc-list">
                {s.documents.length === 0 && (
                  <div className="empty">
                    <strong>No documents yet</strong>Generate the label to create the label PDF and
                    ZPL.
                  </div>
                )}
                {s.documents.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className="doc-item"
                    onClick={() => void openFile(d.id, d.filename)}
                  >
                    <span className="doc-kind">{d.kind.replace(/_/g, ' ').toUpperCase()}</span>
                    <span>{d.filename}</span>
                  </button>
                ))}
                {s.pod && (
                  <div className="mini-block">
                    <h3>Proof of delivery</h3>
                    <p>
                      Received by <strong>{s.pod.receiverName ?? '—'}</strong>
                      {s.pod.relation ? ` (${s.pod.relation})` : ''} on{' '}
                      {dateTime(s.pod.deliveredAt)}
                      {s.pod.otpVerified ? ' · OTP verified' : ''}
                    </p>
                  </div>
                )}
              </div>
            )}
            {tab === 'Charges' && (
              <dl className="breakdown charges">
                <div>
                  <dt>Zone</dt>
                  <dd>{s.charges?.zone ?? s.zone ?? '—'}</dd>
                </div>
                <div>
                  <dt>Chargeable weight</dt>
                  <dd>{kg(s.charges?.chargeableWeightG ?? s.chargeableWeightG)}</dd>
                </div>
                <div>
                  <dt>Freight</dt>
                  <dd>{formatPaise(s.charges?.freightPaise ?? 0)}</dd>
                </div>
                <div>
                  <dt>Fuel surcharge</dt>
                  <dd>{formatPaise(s.charges?.fuelPaise ?? 0)}</dd>
                </div>
                <div>
                  <dt>COD fee</dt>
                  <dd>{formatPaise(s.charges?.codFeePaise ?? 0)}</dd>
                </div>
                <div>
                  <dt>GST</dt>
                  <dd>{formatPaise(s.charges?.gstPaise ?? 0)}</dd>
                </div>
                <div>
                  <dt>Expected total</dt>
                  <dd>
                    <strong>{formatPaise(s.charges?.totalPaise ?? s.expectedTotalPaise)}</strong>
                  </dd>
                </div>
                <div>
                  <dt>RTO (if returned)</dt>
                  <dd>{formatPaise(s.charges?.rtoPaise ?? 0)}</dd>
                </div>
                <div>
                  <dt>Actual (courier invoice)</dt>
                  <dd className="faint">After reconciliation</dd>
                </div>
              </dl>
            )}
            {tab === 'NDR' && <ShipmentNdrCases shipmentId={s.id} />}
            {tab === 'NDR' &&
              (ndrEvents.length === 0 ? (
                <div className="empty">
                  <strong>No failed delivery attempts</strong>NDR attempts appear here with the
                  courier reason.
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="orders-table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Courier remark</th>
                        <th>Reason</th>
                        <th>Location</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ndrEvents.map((e) => (
                        <tr key={e.id}>
                          <td>{dateTime(e.eventAt)}</td>
                          <td>{e.courierStatusText ?? e.courierStatusCode}</td>
                          <td>{e.ndrReason?.replace(/_/g, ' ') ?? '—'}</td>
                          <td>{e.location ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            {tab === 'Notifications' && <NotificationsTable rows={s.notifications} />}
            {tab === 'History' && (
              <ol className="timeline">
                {s.history.map((h, i) => (
                  <li key={i}>
                    <span className="tl-dot" />
                    <div>
                      <strong>
                        {h.fromStatus ? `${statusLabel(h.fromStatus)} → ` : ''}
                        {statusLabel(h.toStatus)}
                      </strong>{' '}
                      <span className="faint">
                        {h.action.replace(/_/g, ' ')} · {h.source}
                        {h.changedBy ? ` · ${h.changedBy}` : ''} · {dateTime(h.changedAt)}
                      </span>
                      {h.note && <div className="tl-note">{h.note}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      {s && dialog && (
        <ActionDialog
          kind={dialog}
          record={s}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(label, fn) => void run(label, fn)}
        />
      )}
    </>
  );
}

export function TrackingTimeline({ record }: { record: ShipmentRecord }): JSX.Element {
  const events = [...record.events].sort(
    (a, b) => new Date(b.eventAt).getTime() - new Date(a.eventAt).getTime(),
  );
  if (!events.length)
    return (
      <div className="empty">
        <strong>No courier scans yet</strong>Scans arrive by courier webhook or hourly polling after
        pickup.
      </div>
    );
  return (
    <ol className="scan-timeline" aria-label="Tracking timeline">
      {events.map((e, i) => (
        <li key={e.id} className={i === 0 ? 'latest' : undefined}>
          <div className="scan-time">
            <strong>{shortDate(e.eventAt)}</strong>
            <span className="faint">
              {new Date(e.eventAt).toLocaleTimeString('en-IN', {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
          </div>
          <span className="scan-dot" />
          <div className="scan-body">
            <div>
              {e.mappedStatus && <StatusChip status={e.mappedStatus} />}{' '}
              <strong>{e.courierStatusText ?? e.courierStatusCode}</strong>
            </div>
            <div className="faint">
              {e.location ?? 'Location not given'} · code{' '}
              <span className="mono">{e.courierStatusCode}</span>
              {e.clickpostStatusCode != null ? ` · CP ${e.clickpostStatusCode}` : ''} · {e.source}
              {e.ndrReason ? ` · NDR: ${e.ndrReason.replace(/_/g, ' ')}` : ''}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function NotificationsTable({
  rows,
  showShipment,
}: {
  rows: ShipmentRecord['notifications'];
  showShipment?: boolean;
}): JSX.Element {
  if (!rows.length)
    return (
      <div className="empty">
        <strong>No customer messages yet</strong>Messages go on shipped, out for delivery,
        delivered, NDR and RTO.
      </div>
    );
  return (
    <div className="table-wrap">
      <table className="orders-table">
        <thead>
          <tr>
            <th>When</th>
            {showShipment && <th>AWB · order</th>}
            <th>Trigger</th>
            <th>Channel</th>
            <th>Recipient</th>
            <th>Template</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id}>
              <td>{dateTime(n.sentAt ?? n.createdAt)}</td>
              {showShipment && (
                <td>
                  <Link className="mono" to={`/orders/shipments/${n.shipmentId}`}>
                    {n.awb ?? 'Shipment'}
                  </Link>
                  <div className="cell-sub">{n.orderNo ?? ''}</div>
                </td>
              )}
              <td>{n.trigger.replace(/_/g, ' ')}</td>
              <td>
                <span className={`chan-pill ${n.channel}`}>
                  {n.channel === 'whatsapp' ? 'WhatsApp' : n.channel.toUpperCase()}
                </span>
              </td>
              <td className="mono">{n.recipientMasked ?? '—'}</td>
              <td className="mono">{n.template}</td>
              <td>
                <span
                  className={`ship-chip ${
                    n.status === 'failed' ? 'bad' : n.status === 'skipped' ? 'neutral' : 'good'
                  }`}
                  title={n.skipReason ?? undefined}
                >
                  {n.status}
                </span>
                {n.skipReason && <div className="cell-sub">{n.skipReason}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ActionDialog({
  kind,
  record,
  busy,
  onClose,
  onSubmit,
}: {
  kind: Exclude<DialogKind, null>;
  record: ShipmentRecord;
  busy: boolean;
  onClose: () => void;
  onSubmit: (label: string, fn: () => Promise<unknown>) => void;
}): JSX.Element {
  const [text, setText] = useState('');
  const [accountId, setAccountId] = useState('');
  const [mode, setMode] = useState(record.mode);
  const [accounts, setAccounts] = useState<CourierAccount[]>([]);
  const [packages, setPackages] = useState<PackageInput[]>(() => packagesFromRecord(record));

  useEffect(() => {
    if (kind === 'change-courier')
      listCourierAccounts({ status: 'active' })
        .then(setAccounts)
        .catch(() => undefined);
  }, [kind]);

  const id = record.id;
  const config: Record<
    Exclude<DialogKind, null>,
    { title: string; intro: string; field?: string; button: string; danger?: boolean }
  > = {
    cancel: {
      title: `Cancel shipment ${record.awb ?? record.shipmentNo}`,
      intro: 'Cancels the AWB with the courier. Allowed only before pickup.',
      field: 'Reason',
      button: 'Cancel shipment',
      danger: true,
    },
    'change-courier': {
      title: 'Change courier',
      intro: 'Voids the current AWB and creates a replacement shipment with the new courier.',
      button: 'Change courier',
    },
    'mark-delivered': {
      title: 'Mark delivered manually',
      intro: 'Use only with proof from the courier or the customer. This is audited.',
      field: 'Receiver name',
      button: 'Mark delivered',
    },
    'mark-lost': {
      title: 'Mark lost',
      intro: 'Closes the shipment as lost. Raise a claim with the courier afterwards.',
      field: 'Note',
      button: 'Mark lost',
      danger: true,
    },
    'convert-rto': {
      title: 'Convert to RTO',
      intro: 'Asks the courier to return the shipment to origin. RTO freight applies.',
      field: 'Note',
      button: 'Convert to RTO',
      danger: true,
    },
    reattempt: {
      title: 'Request re-attempt',
      intro: 'Asks the courier to attempt delivery again.',
      field: 'Instructions for the courier (optional)',
      button: 'Request re-attempt',
    },
    packages: {
      title: 'Update packages',
      intro: 'Weights and dimensions (WMS sends these at packing). Variance over 10 % is flagged.',
      button: 'Save packages',
    },
  };
  const c = config[kind];
  const needsText = kind === 'cancel' || kind === 'mark-delivered' || kind === 'mark-lost';

  function submit() {
    const value = text.trim();
    if (kind === 'cancel')
      onSubmit('Cancelled', () => shipmentAction(id, 'cancel', { reason: value }));
    else if (kind === 'change-courier')
      onSubmit('Courier changed', () =>
        shipmentAction(id, 'change-courier', { courierAccountId: accountId, mode }),
      );
    else if (kind === 'mark-delivered')
      onSubmit('Marked delivered', () =>
        shipmentAction(id, 'mark-delivered', { receiverName: value }),
      );
    else if (kind === 'mark-lost')
      onSubmit('Marked lost', () => shipmentAction(id, 'mark-lost', { note: value }));
    else if (kind === 'convert-rto')
      onSubmit('RTO requested', () => shipmentAction(id, 'convert-rto', { note: value }));
    else if (kind === 'reattempt')
      onSubmit('Re-attempt requested', () =>
        shipmentAction(id, 'reattempt', value ? { note: value } : {}),
      );
    else onSubmit('Packages updated', () => updatePackages(id, packages));
  }

  const selectedAccount = accounts.find((a) => a.id === accountId);
  return (
    <Dialog title={c.title} onClose={onClose} wide={kind === 'packages'}>
      <p className="muted">{c.intro}</p>
      {c.field && (
        <label>
          {c.field}
          <input autoFocus value={text} maxLength={255} onChange={(e) => setText(e.target.value)} />
        </label>
      )}
      {kind === 'change-courier' && (
        <>
          <label>
            Courier account
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Choose a courier</option>
              {accounts
                .filter((a) => a.id !== record.courierAccountId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Mode
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              {(selectedAccount?.modes ?? ['surface', 'air', 'express']).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {kind === 'packages' && <PackagesEditor value={packages} onChange={setPackages} />}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className={c.danger ? 'danger solid' : 'primary'}
          disabled={
            busy ||
            (needsText && !text.trim()) ||
            (kind === 'change-courier' && !accountId) ||
            (kind === 'packages' && packages.length === 0)
          }
          onClick={submit}
        >
          {busy ? 'Working…' : c.button}
        </button>
      </div>
    </Dialog>
  );
}
