import '../ndr/ndr.css';
import './returns.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { sampleDataEnabled } from '../allocation/sampleAllocation';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, listLocations } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { Location } from '../orders/types';
import { paiseToInput, parseRupees } from '../shared/format';
import {
  approveReturn,
  cancelPickup,
  closeReturn,
  getPickupOptions,
  getReturn,
  gradeReturn,
  markReturnReceived,
  noteReturn,
  raiseReturnClaim,
  rejectReturn,
  schedulePickup,
  simulateReverse,
} from './api';
import { IssueRefundDialog } from './IssueRefundDialog';
import { PolicyLines, ProposalBreakdown } from './PolicyView';
import {
  PickupOption,
  QC_GRADE_LABELS,
  QcGrade,
  REFUND_SOURCES,
  REFUND_SOURCE_LABELS,
  REFUND_STATUS_LABELS,
  RETURN_REASON_LABELS,
  RETURN_SOURCE_LABELS,
  RETURN_STATUS_LABELS,
  RefundSource,
  ReturnActionName,
  ReturnRecord,
  refundStatusTone,
  returnStatusTone,
} from './types';
import { ageHoursText, humanise } from './format';
import { Dialog, KV, Timeline } from './ui';

const ACTION_ORDER: ReturnActionName[] = [
  'approve',
  'schedule_pickup',
  'mark_received',
  'grade',
  'issue_refund',
  'cancel_pickup',
  'raise_claim',
  'reject',
  'close',
];

type DialogKind = ReturnActionName | 'note' | null;
type Step = 'picked_up' | 'in_transit' | 'delivered';

const reasonText = (code: string | null | undefined, label?: string | null) =>
  label ??
  (code
    ? (RETURN_REASON_LABELS[code as keyof typeof RETURN_REASON_LABELS] ?? humanise(code))
    : '—');

/** Return record (§7.2): items, policy and proposal, reverse pickup, QC, refund, timeline. */
export function ReturnRecordPage(): JSX.Element {
  const { id = '' } = useParams();
  const [r, setRecord] = useState<ReturnRecord | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrors([]);
    try {
      setRecord(await getReturn(id));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(refresh.current), []);

  async function run(live: () => Promise<ReturnRecord>, message?: string) {
    setBusy(true);
    setErrors([]);
    setNotice(null);
    try {
      setRecord(await live());
      setDialog(null);
      if (message) setNotice(message);
      // Receipt, QC and refund execution finish just after the response; pick them up.
      refresh.current = setTimeout(() => void load(), 1500);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  if (!r)
    return (
      <>
        <div className="page-head">
          <div>
            <h1>Return</h1>
          </div>
          <div className="actions">
            <Link className="button" to="/orders/returns">
              Back to returns
            </Link>
          </div>
        </div>
        {errors.length > 0 ? <ErrorList errors={errors} /> : <p className="muted">Loading…</p>}
      </>
    );

  const byAction = new Map(r.actions.map((a) => [a.action, a]));
  const ship = r.reverseShipment;
  const showSimulate =
    (import.meta.env.DEV || sampleDataEnabled()) &&
    !!ship &&
    ['pickup_scheduled', 'picked_up', 'in_transit'].includes(r.status);
  const simulateSteps: Step[] =
    r.status === 'pickup_scheduled'
      ? ['picked_up', 'in_transit', 'delivered']
      : r.status === 'picked_up'
        ? ['in_transit', 'delivered']
        : ['delivered'];
  const proposal = r.policy?.proposal;
  const maxApprove = r.refundProposalPaise ?? proposal?.refundPaise ?? undefined;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            Return <span className="mono">{r.returnNo}</span>{' '}
            <span className={`flag ${returnStatusTone(r.status)}`}>
              {RETURN_STATUS_LABELS[r.status] ?? humanise(r.status)}
            </span>
            {r.policyOverridden && <span className="flag warn">Policy overridden</span>}
            {r.claimStatus && (
              <span className="flag critical">Claim {humanise(r.claimStatus)}</span>
            )}
          </h1>
          <p>
            Order <Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link> ·{' '}
            {(r.channel ?? '').toUpperCase()} · {RETURN_SOURCE_LABELS[r.source] ?? r.source} ·
            requested {formatDateTime(r.requestedAt)} ({ageHoursText(r.ageHours)} ago)
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/returns">
            Back to returns
          </Link>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      <section className="card">
        <div className="toolbar ndr-actions" aria-label="Return actions">
          {ACTION_ORDER.filter((a) => byAction.has(a)).map((a) => {
            const info = byAction.get(a)!;
            return (
              <button
                key={a}
                type="button"
                className={
                  a === 'reject'
                    ? 'danger'
                    : a === 'approve' || a === 'schedule_pickup' || a === 'grade'
                      ? 'primary'
                      : undefined
                }
                disabled={busy || !info.enabled}
                title={info.enabled ? undefined : info.reason}
                onClick={() => setDialog(a)}
              >
                {info.label}
              </button>
            );
          })}
          <button type="button" disabled={busy} onClick={() => setDialog('note')}>
            Add note
          </button>
        </div>
        <dl className="kv-grid">
          <KV label="Reason">
            {reasonText(r.reasonCode, r.reasonLabel)}
            {r.customerComment && <div className="cell-sub">“{r.customerComment}”</div>}
          </KV>
          <KV label="Customer">
            {r.customerName ?? '—'}
            <div className="cell-sub">{r.customerPhoneMasked ?? ''}</div>
          </KV>
          <KV label="Pickup address">
            {r.pickupAddress ? (
              <>
                {r.pickupAddress.line1}
                {r.pickupAddress.line2 ? `, ${r.pickupAddress.line2}` : ''}
                <div className="cell-sub">
                  {[r.pickupAddress.city, r.pickupAddress.state, r.pickupAddress.pincode]
                    .filter(Boolean)
                    .join(', ')}
                </div>
              </>
            ) : (
              '—'
            )}
          </KV>
          <KV label="Items">
            {r.itemCount} item{r.itemCount === 1 ? '' : 's'} · {r.unitCount} unit
            {r.unitCount === 1 ? '' : 's'}
          </KV>
          <KV label="Approved">
            {r.approvedAt ? formatDateTime(r.approvedAt) : '—'}
            {r.approvedBy && <div className="cell-sub">by {r.approvedBy}</div>}
          </KV>
          <KV label="Received">{formatDateTime(r.receivedAt)}</KV>
          <KV label="Refund method">
            {r.refundMethod ? REFUND_SOURCE_LABELS[r.refundMethod] : '—'}
          </KV>
          <KV label="Order">
            {r.order ? (
              <>
                {formatPaise(r.order.totalPaise)} · {humanise(r.order.status)}
                <div className="cell-sub">
                  {r.order.paymentMode === 'cod' ? 'COD' : 'Prepaid'} · paid{' '}
                  {formatPaise(r.order.paidPaise)}
                </div>
              </>
            ) : (
              '—'
            )}
          </KV>
        </dl>
        {r.rejectedReason && (
          <p className="muted">
            <strong>Rejected:</strong> {r.rejectedReason}
          </p>
        )}
        {r.claimNote && (
          <p className="muted">
            <strong>Claim note:</strong> {r.claimNote}
          </p>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Items</h2>
        </div>
        <div className="table-wrap">
          <table className="orders-table" aria-label="Return items">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Product</th>
                <th className="num">Qty</th>
                <th>Reason</th>
                <th className="num">Unit price</th>
                <th className="num">Unit refund</th>
                <th>QC grade</th>
                <th>Disposition</th>
              </tr>
            </thead>
            <tbody>
              {r.items.map((item) => (
                <tr key={item.id}>
                  <td className="mono">{item.sku}</td>
                  <td>{item.title ?? '—'}</td>
                  <td className="num">{item.qty}</td>
                  <td>{reasonText(item.reasonCode ?? r.reasonCode)}</td>
                  <td className="num">{formatPaise(item.unitPricePaise)}</td>
                  <td className="num">{formatPaise(item.unitRefundPaise)}</td>
                  <td>
                    {item.qcGrade ? (
                      <span className={`flag ${item.qcGrade === 'scrap' ? 'critical' : 'good'}`}>
                        {QC_GRADE_LABELS[item.qcGrade]}
                      </span>
                    ) : (
                      <span className="faint">Not graded</span>
                    )}
                    {item.qcNotes && <div className="cell-sub">{item.qcNotes}</div>}
                  </td>
                  <td>{humanise(item.disposition)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.qcNotes && <p className="muted">QC notes: {r.qcNotes}</p>}
      </section>

      <div className="record-grid">
        <section className="card" aria-label="Policy and refund proposal">
          <div className="card-head">
            <h2>Policy and refund proposal</h2>
            {r.policy && (
              <span className={`flag ${r.policy.eligible ? 'good' : 'critical'}`}>
                {r.policy.eligible ? 'Within policy' : 'Outside policy'}
              </span>
            )}
          </div>
          {r.policy ? (
            <>
              <p className="faint">
                Return window {r.policy.windowDays} days
                {r.policy.reasonAllowed ? '' : ' · this reason is not allowed'}
                {r.policyOverridden ? ' · overridden by the desk' : ''}
              </p>
              {r.policy.lines.length > 0 && <PolicyLines lines={r.policy.lines} />}
              {proposal && <ProposalBreakdown proposal={proposal} />}
              {r.refundProposalPaise != null &&
                proposal &&
                r.refundProposalPaise !== proposal.refundPaise && (
                  <p className="muted">
                    Approved refund: <strong>{formatPaise(r.refundProposalPaise)}</strong>
                  </p>
                )}
            </>
          ) : (
            <div className="empty">No policy result recorded (marketplace return).</div>
          )}
        </section>

        <section className="card" aria-label="Reverse pickup">
          <div className="card-head">
            <h2>Reverse pickup</h2>
            {ship && <Link to={`/orders/shipments/${ship.id}`}>Shipment {ship.shipmentNo}</Link>}
          </div>
          {ship ? (
            <dl className="kv-grid">
              <KV label="AWB">
                <span className="mono">{ship.awb ?? r.reverseAwb ?? '—'}</span>
              </KV>
              <KV label="Courier">{r.reverseCourier ?? humanise(ship.courierCode)}</KV>
              <KV label="Tracking">
                {humanise(ship.status)}
                {ship.lastEventStatus && (
                  <div className="cell-sub">
                    {ship.lastEventStatus}
                    {ship.lastEventAt ? ` · ${formatDateTime(ship.lastEventAt)}` : ''}
                  </div>
                )}
              </KV>
              <KV label="Picked up">{formatDateTime(ship.pickedUpAt)}</KV>
              <KV label="Delivered to warehouse">{formatDateTime(ship.deliveredAt)}</KV>
              <KV label="Reverse freight">
                {ship.expectedFreightPaise != null ? formatPaise(ship.expectedFreightPaise) : '—'}
              </KV>
            </dl>
          ) : r.reverseAwb ? (
            <dl className="kv-grid">
              <KV label="AWB">
                <span className="mono">{r.reverseAwb}</span>
              </KV>
              <KV label="Courier">{r.reverseCourier ?? '—'}</KV>
              <KV label="Tracking">{humanise(r.trackingStatus)}</KV>
            </dl>
          ) : (
            <div className="empty">
              {byAction.has('schedule_pickup')
                ? 'No pickup yet. Use "Schedule pickup" to book a reverse courier.'
                : 'No reverse pickup for this return.'}
            </div>
          )}
          {showSimulate && (
            <div className="toolbar ndr-actions" aria-label="Simulate courier scan">
              <span className="faint">Simulate courier scan (dev):</span>
              {simulateSteps.map((step) => (
                <button
                  key={step}
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(() => simulateReverse(r.id, step), `Courier scan: ${humanise(step)}.`)
                  }
                >
                  {step === 'delivered' ? 'Delivered to warehouse' : humanise(step)}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="card" aria-label="Refund">
          <div className="card-head">
            <h2>Refund</h2>
            {r.refund && <Link to={`/orders/refunds/${r.refund.id}`}>{r.refund.refundNo}</Link>}
          </div>
          {r.refund ? (
            <dl className="kv-grid">
              <KV label="Status">
                <span className={`flag ${refundStatusTone(r.refund.status)}`}>
                  {REFUND_STATUS_LABELS[r.refund.status] ?? humanise(r.refund.status)}
                </span>
              </KV>
              <KV label="Amount">
                <strong>{formatPaise(r.refund.amountPaise)}</strong>
              </KV>
              <KV label="Refund to">
                {REFUND_SOURCE_LABELS[r.refund.source] ?? humanise(r.refund.source)}
              </KV>
              <KV label="Approvals">
                {r.refund.approvalsRequired
                  ? `${r.refund.approvalsGiven} of ${r.refund.approvalsRequired}`
                  : 'Auto-approved'}
              </KV>
              <KV label="Reference">
                {r.refund.gatewayRefundId ?? r.refund.utr ?? '—'}
                {r.refund.failureReason && (
                  <div className="cell-sub danger">{r.refund.failureReason}</div>
                )}
              </KV>
              <KV label="Completed">{formatDateTime(r.refund.completedAt)}</KV>
            </dl>
          ) : (
            <div className="empty">
              {r.refundProposalPaise != null
                ? `Refund of ${formatPaise(r.refundProposalPaise)} starts after the item passes QC.`
                : 'No refund yet.'}
            </div>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Timeline</h2>
        </div>
        <Timeline entries={r.timeline} />
      </section>

      {dialog && (
        <ReturnDialog
          kind={dialog}
          record={r}
          busy={busy}
          maxApprovePaise={maxApprove}
          onClose={() => setDialog(null)}
          run={run}
          onRefundCreated={(refundNo) => {
            setDialog(null);
            setNotice(`Refund ${refundNo} created.`);
            void load();
          }}
        />
      )}
    </>
  );
}

function ReturnDialog({
  kind,
  record: r,
  busy,
  maxApprovePaise,
  onClose,
  run,
  onRefundCreated,
}: {
  kind: Exclude<DialogKind, null>;
  record: ReturnRecord;
  busy: boolean;
  maxApprovePaise?: number;
  onClose: () => void;
  run: (live: () => Promise<ReturnRecord>, message?: string) => Promise<void>;
  onRefundCreated: (refundNo: string) => void;
}) {
  const [text, setText] = useState('');
  const [amount, setAmount] = useState(paiseToInput(maxApprovePaise ?? 0));
  const [method, setMethod] = useState<RefundSource | ''>(r.refundMethod ?? '');
  const [options, setOptions] = useState<PickupOption[] | null>(null);
  const [optionErrors, setOptionErrors] = useState<string[]>([]);
  // Index into options: one courier account can quote several services (same id, other TAT).
  const [picked, setPicked] = useState(-1);
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationId, setLocationId] = useState('');
  const [grades, setGrades] = useState<Record<string, { grade: QcGrade | ''; notes: string }>>(() =>
    Object.fromEntries(
      r.items.map((i) => [i.id, { grade: i.qcGrade ?? '', notes: i.qcNotes ?? '' }]),
    ),
  );

  useEffect(() => {
    if (kind === 'schedule_pickup') {
      getPickupOptions(r.id)
        .then((list) => {
          setOptions(list);
          setPicked(list.findIndex((o) => o.serviceable));
        })
        .catch((error: unknown) => {
          setOptions([]);
          setOptionErrors(errorMessages(error));
        });
    }
    if (kind === 'mark_received') {
      listLocations()
        .then(setLocations)
        .catch(() => setLocations([]));
    }
  }, [kind, r.id]);

  if (kind === 'issue_refund')
    return (
      <IssueRefundDialog
        orderId={r.orderId}
        orderNo={r.orderNo}
        returnId={r.id}
        defaultAmountPaise={r.refundProposalPaise ?? r.policy?.proposal.refundPaise}
        defaultSource={r.refundMethod ?? undefined}
        defaultReason="return"
        onClose={onClose}
        onCreated={(refund) => onRefundCreated(refund.refundNo)}
      />
    );

  const common = { busy, onClose };
  const courier = options?.[picked]?.courierAccountId ?? '';

  switch (kind) {
    case 'approve': {
      const paise = parseRupees(amount);
      const over = maxApprovePaise != null && paise != null && paise > maxApprovePaise;
      return (
        <Dialog
          {...common}
          title={`Approve return ${r.returnNo}`}
          confirmLabel="Approve return"
          disabled={paise == null || over}
          onConfirm={() =>
            void run(
              () =>
                approveReturn(r.id, {
                  refundProposalPaise: paise ?? undefined,
                  refundMethod: method || undefined,
                  note: text.trim() || undefined,
                }),
              'Return approved.',
            )
          }
        >
          {r.policy?.proposal && <ProposalBreakdown proposal={r.policy.proposal} />}
          <label>
            Refund amount (₹)
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={paise == null || over}
            />
            {maxApprovePaise != null && (
              <span className="faint">At most the proposal, {formatPaise(maxApprovePaise)}</span>
            )}
            {over && <span className="danger">The refund cannot be more than the proposal</span>}
          </label>
          <label>
            Refund method
            <select value={method} onChange={(e) => setMethod(e.target.value as RefundSource)}>
              <option value="">Default (from settings)</option>
              {REFUND_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {REFUND_SOURCE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Note (optional)
            <textarea
              rows={2}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    }
    case 'reject':
      return (
        <Dialog
          {...common}
          danger
          title={`Reject return ${r.returnNo}`}
          confirmLabel="Reject return"
          disabled={text.trim().length < 3}
          onConfirm={() => void run(() => rejectReturn(r.id, text.trim()), 'Return rejected.')}
        >
          <p className="muted">The customer is told the return was not accepted.</p>
          <label>
            Reason
            <textarea
              autoFocus
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    case 'schedule_pickup':
      return (
        <Dialog
          {...common}
          wide
          title="Schedule reverse pickup"
          confirmLabel="Book pickup"
          disabled={!options || (options.length > 0 && !courier)}
          onConfirm={() =>
            void run(
              () => schedulePickup(r.id, courier || undefined),
              'Reverse pickup booked with the courier.',
            )
          }
        >
          {optionErrors.length > 0 && <ErrorList errors={optionErrors} />}
          {!options && <p className="muted">Checking couriers for reverse pickup…</p>}
          {options && options.length === 0 && (
            <p className="muted">
              No courier options returned. Booking uses the default reverse courier.
            </p>
          )}
          {options && options.length > 0 && (
            <div className="option-list" role="radiogroup" aria-label="Reverse courier">
              {options.map((o, i) => (
                <label
                  key={`${o.courierAccountId}-${i}`}
                  className={o.serviceable ? undefined : 'disabled'}
                >
                  <input
                    type="radio"
                    name="courier"
                    disabled={!o.serviceable}
                    checked={picked === i}
                    onChange={() => setPicked(i)}
                  />
                  <span className="grow">
                    <strong>{o.label}</strong>
                    <div className="cell-sub">
                      {o.serviceable ? 'Reverse pickup available' : (o.reason ?? 'Not serviceable')}
                    </div>
                  </span>
                  <span className="num">
                    {o.reversePaise != null ? formatPaise(o.reversePaise) : '—'}
                    <div className="cell-sub">{o.tatDays != null ? `${o.tatDays} d` : ''}</div>
                  </span>
                </label>
              ))}
            </div>
          )}
        </Dialog>
      );
    case 'cancel_pickup':
      return (
        <Dialog
          {...common}
          danger
          title="Cancel reverse pickup"
          confirmLabel="Cancel pickup"
          onConfirm={() => void run(() => cancelPickup(r.id), 'Pickup cancelled.')}
        >
          <p className="muted">
            The courier booking and reverse AWB are cancelled. You can book again afterwards.
          </p>
        </Dialog>
      );
    case 'mark_received':
      return (
        <Dialog
          {...common}
          title="Mark received at warehouse"
          confirmLabel="Mark received"
          onConfirm={() =>
            void run(() => markReturnReceived(r.id, locationId || undefined), 'Marked received.')
          }
        >
          <p className="muted">
            Use this when the parcel reached the warehouse without a courier delivery scan.
          </p>
          <label>
            Received at
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Return location from settings</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        </Dialog>
      );
    case 'grade': {
      const complete = r.items.every((i) => grades[i.id]?.grade);
      return (
        <Dialog
          {...common}
          wide
          title={`QC — ${r.returnNo}`}
          confirmLabel="Save QC result"
          disabled={!complete}
          onConfirm={() =>
            void run(
              () =>
                gradeReturn(r.id, {
                  items: r.items.map((i) => ({
                    itemId: i.id,
                    grade: grades[i.id].grade as QcGrade,
                    notes: grades[i.id].notes.trim() || undefined,
                  })),
                  notes: text.trim() || undefined,
                }),
              'QC saved.',
            )
          }
        >
          <p className="muted">
            Restock and refurbish pass QC and the refund starts. Scrap fails QC.
          </p>
          <div className="table-wrap">
            <table className="orders-table" aria-label="QC grades">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th className="num">Qty</th>
                  <th>Grade</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {r.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <span className="mono">{i.sku}</span>
                      <div className="cell-sub">{i.title}</div>
                    </td>
                    <td className="num">{i.qty}</td>
                    <td>
                      <select
                        aria-label={`Grade for ${i.sku}`}
                        value={grades[i.id]?.grade ?? ''}
                        onChange={(e) =>
                          setGrades({
                            ...grades,
                            [i.id]: { ...grades[i.id], grade: e.target.value as QcGrade },
                          })
                        }
                      >
                        <option value="">Choose</option>
                        {(Object.keys(QC_GRADE_LABELS) as QcGrade[]).map((g) => (
                          <option key={g} value={g}>
                            {QC_GRADE_LABELS[g]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label={`Notes for ${i.sku}`}
                        maxLength={1000}
                        value={grades[i.id]?.notes ?? ''}
                        onChange={(e) =>
                          setGrades({
                            ...grades,
                            [i.id]: { ...grades[i.id], notes: e.target.value },
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label>
            Overall notes (optional)
            <textarea
              rows={2}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    }
    case 'raise_claim':
      return (
        <Dialog
          {...common}
          title="Raise courier claim"
          confirmLabel="Raise claim"
          disabled={!text.trim()}
          onConfirm={() => void run(() => raiseReturnClaim(r.id, text.trim()), 'Claim raised.')}
        >
          <p className="muted">
            For a parcel lost or damaged by the courier, or a wrong item sent back.
          </p>
          <label>
            What happened
            <textarea
              autoFocus
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    case 'close':
      return (
        <Dialog
          {...common}
          title={`Close return ${r.returnNo}`}
          confirmLabel="Close return"
          onConfirm={() => void run(() => closeReturn(r.id, text.trim() || undefined), 'Closed.')}
        >
          <label>
            Note (optional)
            <textarea
              rows={2}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    case 'note':
      return (
        <Dialog
          {...common}
          title="Add note"
          confirmLabel="Add note"
          disabled={!text.trim()}
          onConfirm={() => void run(() => noteReturn(r.id, text.trim()), 'Note added.')}
        >
          <label>
            Note
            <textarea
              autoFocus
              rows={3}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </Dialog>
      );
    default:
      return null;
  }
}
