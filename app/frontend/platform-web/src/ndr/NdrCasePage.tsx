import './ndr.css';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import { formatPaise } from '../orders/totals';
import { sampleDataEnabled } from '../allocation/sampleAllocation';
import {
  ackNdrCourier,
  assignNdr,
  closeNdr,
  getNdrCase,
  logNdrCall,
  markNdrFake,
  noteNdr,
  reattemptNdr,
  rtoNdr,
  sendNdrPrompt,
  simulateNdrReply,
  updateNdrAddress,
} from './api';
import { ageText, deadlineText } from './format';
import { sampleNdrAct, sampleNdrCase } from './sampleNdr';
import {
  AddressInput,
  CALL_OUTCOMES,
  CALL_OUTCOME_LABELS,
  CONTACT_STATUS_LABELS,
  CUSTOMER_RESPONSE_LABELS,
  CallOutcome,
  FINAL_NDR_STATUSES,
  NDR_ACTION_LABELS,
  NDR_TAB_LABELS,
  NdrActionName,
  NdrCaseRecord,
  ReplyButton,
  reasonLabel,
} from './types';

const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

const ACTION_LABELS: Record<NdrActionName, string> = {
  contact: 'Contact customer',
  reattempt: 'Re-attempt',
  update_address: 'Update address',
  rto: 'Convert to RTO',
  mark_fake: 'Mark fake attempt',
  courier_ack: 'Courier answer',
  assign: 'Assign',
  note: 'Add note',
  close: 'Close',
};
const ACTION_ORDER: NdrActionName[] = [
  'contact',
  'reattempt',
  'update_address',
  'courier_ack',
  'mark_fake',
  'rto',
  'assign',
  'note',
  'close',
];

type Dialog = NdrActionName | 'simulate' | null;
const TABS = ['Attempts', 'Customer contact', 'Actions & timeline'] as const;

const statusClass = (status: string) =>
  status === 'delivered_after_ndr'
    ? 'good'
    : status === 'converted_to_rto'
      ? 'critical'
      : FINAL_NDR_STATUSES.includes(status as never)
        ? 'info'
        : 'warn';

/** NDR record (§7.1): attempts, customer contact log, actions with courier acknowledgement. */
export function NdrCasePage(): JSX.Element {
  const { id = '' } = useParams();
  const [c, setCase] = useState<NdrCaseRecord | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Attempts');

  const load = useCallback(async () => {
    setErrors([]);
    if (id.startsWith('sample-')) {
      setSample(true);
      setCase(sampleNdrCase(id));
      return;
    }
    try {
      setCase(await getNdrCase(id));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(
    live: () => Promise<NdrCaseRecord>,
    sampleAction: string,
    payload: Record<string, unknown> = {},
  ) {
    if (!c) return;
    setBusy(true);
    setErrors([]);
    try {
      const next = sample ? { ...sampleNdrAct(c.id, sampleAction, payload) } : await live();
      setCase(next);
      setDialog(null);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  if (!c)
    return (
      <>
        <div className="page-head">
          <div>
            <h1>NDR</h1>
          </div>
          <div className="actions">
            <Link className="button" to="/orders/ndr">
              Back to NDR workbench
            </Link>
          </div>
        </div>
        {errors.length > 0 ? <ErrorList errors={errors} /> : <p className="muted">Loading…</p>}
      </>
    );

  const available = new Set(c.availableActions);
  const showSimulate =
    (import.meta.env.DEV || sampleDataEnabled()) &&
    (c.status === 'open' || c.status === 'awaiting_customer');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            NDR <span className="mono">{c.awb ?? ''}</span>{' '}
            <span className={`flag ${statusClass(c.status)}`}>
              {NDR_TAB_LABELS[c.status] ?? c.status}
            </span>
            {c.priority && <span className="flag critical">Priority</span>}
            {c.fakeAttempt && <span className="flag critical">Fake attempt</span>}
          </h1>
          <p>
            Order <Link to={`/orders/${c.orderId}`}>{c.orderNo}</Link> · Shipment{' '}
            <Link to={`/orders/shipments/${c.shipmentId}`}>{c.awb ?? 'record'}</Link> ·{' '}
            {c.courierName ?? 'Courier'} · attempt {c.attemptNo}
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/ndr">
            Back to NDR workbench
          </Link>
        </div>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}

      <section className="card">
        <div className="toolbar ndr-actions" aria-label="NDR actions">
          {ACTION_ORDER.filter((a) => available.has(a)).map((a) => (
            <button
              key={a}
              type="button"
              className={a === 'rto' ? 'danger' : a === 'reattempt' ? 'primary' : undefined}
              disabled={busy}
              onClick={() => setDialog(a)}
            >
              {ACTION_LABELS[a]}
            </button>
          ))}
          {showSimulate && (
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => setDialog('simulate')}
            >
              Simulate customer reply (dev)
            </button>
          )}
        </div>
        <dl className="kv-grid">
          <KV label="NDR reason">
            {reasonLabel(c.reasonCode, c.reasonLabel)}
            {c.courierReasonRaw && <div className="cell-sub">Courier: {c.courierReasonRaw}</div>}
          </KV>
          <KV label="Raised">
            {formatDateTime(c.raisedAt)} <span className="faint">({ageText(c.ageHours)} ago)</span>
          </KV>
          <KV label="Deadline (courier next attempt)">{deadlineText(c.deadlineAt)}</KV>
          <KV label="Customer contact">
            {CONTACT_STATUS_LABELS[c.contactStatus] ?? c.contactStatus}
          </KV>
          <KV label="Customer response">
            {c.customerResponse ? CUSTOMER_RESPONSE_LABELS[c.customerResponse] : '—'}
          </KV>
          <KV label="Action sent">
            {c.action ? NDR_ACTION_LABELS[c.action] : '—'}
            {c.actionChannel && (
              <div className="cell-sub">
                via {c.actionChannel}
                {c.actionSentAt ? ` · ${formatDateTime(c.actionSentAt)}` : ''}
              </div>
            )}
          </KV>
          <KV label="Courier acknowledgement">
            {c.courierAck ?? '—'}
            {c.courierReference && <div className="cell-sub">Ref {c.courierReference}</div>}
          </KV>
          <KV label="Assigned to">{c.assignedTo ?? 'Unassigned'}</KV>
          <KV label="COD">{c.codAmountPaise ? formatPaise(c.codAmountPaise) : 'Prepaid'}</KV>
          <KV label="Order value">{formatPaise(c.orderValuePaise ?? 0)}</KV>
          <KV label="Customer">
            {c.customer?.name ?? '—'}
            <div className="cell-sub">
              {c.customer?.phoneMasked ?? ''} {c.destinationCity ?? c.customer?.city ?? ''}{' '}
              {c.destinationPincode ?? ''}
            </div>
          </KV>
          <KV label="Outcome">
            {c.outcome ?? '—'}
            {c.closedAt && <div className="cell-sub">{formatDateTime(c.closedAt)}</div>}
          </KV>
        </dl>
        {c.fakeAttemptNote && (
          <p className="muted">
            <strong>Customer statement:</strong> {c.fakeAttemptNote}
          </p>
        )}
      </section>

      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="NDR record">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? 'active' : undefined}
              onClick={() => setTab(t)}
            >
              {t}
              <span className="count">
                {t === 'Attempts'
                  ? c.attempts.length
                  : t === 'Customer contact'
                    ? c.contacts.length
                    : c.events.length}
              </span>
            </button>
          ))}
        </div>
        {tab === 'Attempts' &&
          (c.attempts.length ? (
            <div className="table-wrap">
              <table className="orders-table" aria-label="Attempts">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>When</th>
                    <th>Reason</th>
                    <th>Courier remark</th>
                    <th>Location</th>
                  </tr>
                </thead>
                <tbody>
                  {c.attempts.map((a) => (
                    <tr key={`${a.attemptNo}-${a.at}`}>
                      <td className="num">{a.attemptNo}</td>
                      <td className="nowrap">{formatDateTime(a.at)}</td>
                      <td>{reasonLabel(a.reasonCode, a.reasonLabel)}</td>
                      <td>{a.courierRemark ?? '—'}</td>
                      <td>{a.location ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">No attempts recorded.</div>
          ))}
        {tab === 'Customer contact' &&
          (c.contacts.length ? (
            <div className="table-wrap">
              <table className="orders-table" aria-label="Customer contact">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Channel</th>
                    <th>Direction</th>
                    <th>Template / outcome</th>
                    <th>Status</th>
                    <th>By</th>
                  </tr>
                </thead>
                <tbody>
                  {c.contacts.map((x) => (
                    <tr key={x.id}>
                      <td className="nowrap">{formatDateTime(x.createdAt)}</td>
                      <td>{x.channel}</td>
                      <td>{x.direction === 'out' ? 'To customer' : 'From customer'}</td>
                      <td>
                        {x.outcome
                          ? (CALL_OUTCOME_LABELS[x.outcome as CallOutcome] ?? x.outcome)
                          : (x.template ?? '—')}
                        {x.direction === 'in' && x.body && (
                          <div className="cell-sub">
                            {String(x.body.button ?? x.body.text ?? '')}
                          </div>
                        )}
                      </td>
                      <td>{x.status}</td>
                      <td className="muted">{x.createdBy ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">The customer has not been contacted yet.</div>
          ))}
        {tab === 'Actions & timeline' &&
          (c.events.length ? (
            <ol className="timeline">
              {[...c.events]
                .sort((a, b) => b.at.localeCompare(a.at))
                .map((e) => (
                  <li key={e.id}>
                    <span className="tl-dot" />
                    <div>
                      <strong>{e.summary}</strong>
                      <div className="cell-sub">
                        {e.kind.replace(/_/g, ' ')} · {formatDateTime(e.at)}
                        {e.by ? ` · ${e.by}` : ''}
                      </div>
                    </div>
                  </li>
                ))}
            </ol>
          ) : (
            <div className="empty">No actions yet.</div>
          ))}
      </section>

      {dialog && (
        <ActionDialog
          kind={dialog}
          record={c}
          busy={busy}
          onClose={() => setDialog(null)}
          run={run}
        />
      )}
    </>
  );
}

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function AddressFields({
  value,
  onChange,
}: {
  value: AddressInput;
  onChange: (next: AddressInput) => void;
}) {
  const field = (key: keyof AddressInput, label: string, extra: Record<string, unknown> = {}) => (
    <label>
      {label}
      <input
        value={value[key] ?? ''}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        {...extra}
      />
    </label>
  );
  return (
    <>
      {field('line1', 'Address line 1', { maxLength: 200 })}
      {field('line2', 'Address line 2 (optional)', { maxLength: 200 })}
      {field('landmark', 'Landmark (optional)', { maxLength: 120 })}
      {field('city', 'City', { maxLength: 80 })}
      {field('pincode', 'Pincode', { maxLength: 6, inputMode: 'numeric' })}
      {field('phone', 'Alternate phone (optional)', { maxLength: 15, inputMode: 'tel' })}
    </>
  );
}

const addressValid = (a: AddressInput) =>
  a.line1.trim().length > 2 && /^[1-9]\d{5}$/.test(a.pincode.trim());
const cleanAddress = (a: AddressInput): AddressInput =>
  Object.fromEntries(
    Object.entries(a)
      .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])
      .filter(([, v]) => v),
  ) as unknown as AddressInput;

function ActionDialog({
  kind,
  record: c,
  busy,
  onClose,
  run,
}: {
  kind: Exclude<Dialog, null>;
  record: NdrCaseRecord;
  busy: boolean;
  onClose: () => void;
  run: (
    live: () => Promise<NdrCaseRecord>,
    sampleAction: string,
    payload?: Record<string, unknown>,
  ) => Promise<void>;
}) {
  const [date, setDate] = useState(tomorrow());
  const [text, setText] = useState('');
  const [slot, setSlot] = useState('');
  const [mode, setMode] = useState<'prompt' | 'call'>('prompt');
  const [channel, setChannel] = useState<'whatsapp' | 'sms' | 'email'>('whatsapp');
  const [outcome, setOutcome] = useState<CallOutcome>('answered_will_accept');
  const [accepted, setAccepted] = useState(true);
  const [button, setButton] = useState<ReplyButton>('deliver_tomorrow');
  const [address, setAddress] = useState<AddressInput>({
    line1: '',
    pincode: c.destinationPincode ?? '',
    city: c.destinationCity ?? '',
  });

  let title = kind === 'simulate' ? 'Simulate customer reply' : ACTION_LABELS[kind];
  let body: ReactNode = null;
  let confirm: (() => void) | null = null;
  let confirmLabel = title;
  let danger = false;
  let disabled = false;

  switch (kind) {
    case 'contact': {
      const needsAddress = mode === 'call' && outcome === 'answered_new_address';
      const needsDate = mode === 'call' && outcome === 'answered_reschedule';
      body = (
        <>
          <div className="segmented" role="radiogroup" aria-label="Contact type">
            <label>
              <input type="radio" checked={mode === 'prompt'} onChange={() => setMode('prompt')} />{' '}
              Send prompt
            </label>
            <label>
              <input type="radio" checked={mode === 'call'} onChange={() => setMode('call')} /> Log
              a call
            </label>
          </div>
          {mode === 'prompt' ? (
            <label>
              Channel
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as typeof channel)}
              >
                <option value="whatsapp">WhatsApp (buttons)</option>
                <option value="sms">SMS (link)</option>
                <option value="email">Email</option>
              </select>
            </label>
          ) : (
            <>
              <p className="muted">
                Call {c.customer?.phoneMasked ?? 'the customer'} from your phone, then log what they
                said.
              </p>
              <label>
                Call outcome
                <select value={outcome} onChange={(e) => setOutcome(e.target.value as CallOutcome)}>
                  {CALL_OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {CALL_OUTCOME_LABELS[o]}
                    </option>
                  ))}
                </select>
              </label>
              {needsDate && (
                <label>
                  Deliver on
                  <input
                    type="date"
                    min={tomorrow()}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
              )}
              {needsAddress && <AddressFields value={address} onChange={setAddress} />}
              <label>
                Note (optional)
                <textarea
                  rows={2}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
            </>
          )}
        </>
      );
      confirmLabel = mode === 'prompt' ? 'Send prompt' : 'Log call';
      disabled = needsAddress && !addressValid(address);
      confirm = () =>
        mode === 'prompt'
          ? void run(() => sendNdrPrompt(c.id, channel), 'contact', { channel })
          : void run(
              () =>
                logNdrCall(c.id, {
                  outcome,
                  note: text.trim() || undefined,
                  date: needsDate ? date : undefined,
                  address: needsAddress ? cleanAddress(address) : undefined,
                }),
              'contact',
              { channel: 'call', outcome },
            );
      break;
    }
    case 'reattempt':
      body = (
        <>
          <label>
            Re-attempt on
            <input
              type="date"
              min={tomorrow()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            Time slot (optional)
            <select value={slot} onChange={(e) => setSlot(e.target.value)}>
              <option value="">Any time</option>
              <option value="09:00-13:00">Morning (9–1)</option>
              <option value="13:00-17:00">Afternoon (1–5)</option>
              <option value="17:00-21:00">Evening (5–9)</option>
            </select>
          </label>
          <label>
            Instructions for the courier (optional)
            <textarea
              rows={2}
              maxLength={250}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </>
      );
      confirmLabel = 'Send re-attempt';
      confirm = () =>
        void run(
          () =>
            reattemptNdr(c.id, {
              date,
              instructions: text.trim() || undefined,
              slot: slot || undefined,
            }),
          'reattempt',
          { date },
        );
      break;
    case 'update_address':
      body = (
        <>
          <p className="muted">
            The order's shipping address is updated too, and a re-attempt is sent.
          </p>
          <AddressFields value={address} onChange={setAddress} />
        </>
      );
      confirmLabel = 'Update and re-attempt';
      disabled = !addressValid(address);
      confirm = () =>
        void run(() => updateNdrAddress(c.id, cleanAddress(address)), 'update_address');
      break;
    case 'rto':
      danger = true;
      body = (
        <>
          <p className="muted">The parcel goes back to the warehouse. This cannot be undone.</p>
          <label>
            Reason (optional)
            <input maxLength={250} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        </>
      );
      confirm = () => void run(() => rtoNdr(c.id, text.trim() || undefined), 'rto');
      break;
    case 'mark_fake':
      body = (
        <>
          <p className="muted">
            The courier marked a failed attempt the customer says never happened. A dispute with the
            customer's statement goes to the courier, then a re-attempt.
          </p>
          <label>
            Customer's statement
            <textarea
              autoFocus
              rows={3}
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </>
      );
      disabled = text.trim().length < 3;
      confirm = () =>
        void run(() => markNdrFake(c.id, text.trim()), 'mark_fake', { statement: text.trim() });
      break;
    case 'courier_ack':
      body = (
        <>
          <div className="segmented" role="radiogroup" aria-label="Courier answer">
            <label>
              <input type="radio" checked={accepted} onChange={() => setAccepted(true)} /> Accepted
            </label>
            <label>
              <input type="radio" checked={!accepted} onChange={() => setAccepted(false)} />{' '}
              Rejected
            </label>
          </div>
          <label>
            Courier reference / note (optional)
            <input maxLength={120} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        </>
      );
      confirmLabel = 'Save courier answer';
      confirm = () =>
        void run(
          () => ackNdrCourier(c.id, { accepted, reference: text.trim() || undefined }),
          'courier_ack',
          { accepted },
        );
      break;
    case 'assign':
      body = (
        <label>
          Assign to (empty = unassign)
          <input autoFocus maxLength={128} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      );
      confirm = () =>
        void run(() => assignNdr(c.id, text.trim() || null), 'assign', {
          assignedTo: text.trim() || null,
        });
      break;
    case 'note':
      body = (
        <label>
          Note
          <textarea
            autoFocus
            rows={3}
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      );
      disabled = !text.trim();
      confirm = () => void run(() => noteNdr(c.id, text.trim()), 'note', { note: text.trim() });
      break;
    case 'close':
      body = (
        <label>
          Note (optional)
          <textarea
            rows={2}
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      );
      confirm = () => void run(() => closeNdr(c.id, text.trim() || undefined), 'close');
      break;
    case 'simulate':
      title = 'Simulate customer reply';
      body = (
        <>
          <p className="muted">
            Development only: behaves as if the customer tapped a button on the WhatsApp prompt.
          </p>
          <label>
            Button
            <select value={button} onChange={(e) => setButton(e.target.value as ReplyButton)}>
              <option value="deliver_tomorrow">Deliver tomorrow</option>
              <option value="change_address">Change address</option>
              <option value="cancel_order">Cancel order</option>
            </select>
          </label>
          {button === 'change_address' && <AddressFields value={address} onChange={setAddress} />}
        </>
      );
      confirmLabel = 'Send reply';
      disabled = button === 'change_address' && !addressValid(address);
      confirm = () =>
        void run(
          () =>
            simulateNdrReply(c.id, {
              button,
              address: button === 'change_address' ? cleanAddress(address) : undefined,
            }),
          'simulate_reply',
          { button },
        );
      break;
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {body}
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Go back
          </button>
          <button
            type="button"
            className={danger ? 'danger solid' : 'primary'}
            disabled={busy || disabled || !confirm}
            onClick={() => confirm?.()}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
