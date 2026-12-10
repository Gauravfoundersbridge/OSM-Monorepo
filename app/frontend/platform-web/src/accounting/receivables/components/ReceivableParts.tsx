import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput, parseRupees, todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listAccounts } from '../../api';
import { useEntity } from '../../entityContext';
import { listInvoices } from '../../invoices/invoicesApi';
import {
  allocationsFrom,
  autoAllocate,
  MODE_LABELS,
  moneyAccounts,
  openInvoices,
} from '../paymentForm';
import { undoApplication } from '../receivablesApi';
import { Allocation, Application, PaymentMode, RefundInput } from '../receivableTypes';

/** What an application is, in words. */
function applicationLabel(a: Application): string {
  if (a.sourceKind === 'write_off') return 'Write-off';
  if (a.targetKind === 'refund')
    return `Refund${a.refundMode ? ` · ${MODE_LABELS[a.refundMode]}` : ''}`;
  return a.sourceKind === 'payment' ? 'Payment' : 'Credit note';
}

/**
 * Uses of a payment or credit note (or, on an invoice, what paid it), each with Undo.
 * `side` decides the "on" column: the invoice (from a payment/credit) or the source (on an invoice).
 */
export function ApplicationsTable({
  applications,
  side,
  onChanged,
  canUndo = true,
}: {
  applications: Application[];
  side: 'source' | 'invoice';
  onChanged: () => void;
  canUndo?: boolean;
}): JSX.Element {
  const [undoing, setUndoing] = useState<Application | null>(null);
  if (!applications.length) return <p className="muted small pad">Nothing yet.</p>;
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Type</th>
            <th>{side === 'source' ? 'Invoice / paid from' : 'Payment / credit'}</th>
            <th>Journal</th>
            <th className="num">Amount</th>
            <th>Status</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {applications.map((a) => (
            <tr key={a.id} className={a.status === 'undone' ? 'inactive' : ''}>
              <td>{formatDate(a.appliedDate)}</td>
              <td>{applicationLabel(a)}</td>
              <td>
                {side === 'source' ? (
                  a.invoiceId ? (
                    <Link to={`/accounting/invoices/${a.invoiceId}`}>{a.invoiceNo}</Link>
                  ) : (
                    (a.referenceNo ?? a.note ?? '')
                  )
                ) : a.paymentId ? (
                  <Link to={`/accounting/payments-received/${a.paymentId}`}>{a.sourceNo}</Link>
                ) : a.creditNoteId ? (
                  <Link to={`/accounting/credit-notes/${a.creditNoteId}`}>{a.sourceNo}</Link>
                ) : (
                  (a.note ?? '')
                )}
              </td>
              <td>
                {a.journalId ? (
                  <Link to={`/accounting/journals/${a.journalId}`}>{a.journalNo}</Link>
                ) : (
                  <span className="muted small">in {a.journalNo}</span>
                )}
              </td>
              <td className="num">{formatInr(a.amountPaise)}</td>
              <td>
                {a.status === 'active' ? (
                  <Badge tone="success">Active</Badge>
                ) : (
                  <Badge tone="neutral">Undone</Badge>
                )}
              </td>
              <td>
                {canUndo && a.status === 'active' && (
                  <button type="button" onClick={() => setUndoing(a)}>
                    Undo
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {undoing && (
        <UndoModal
          application={undoing}
          onClose={() => setUndoing(null)}
          onDone={() => {
            setUndoing(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function UndoModal({
  application,
  onClose,
  onDone,
}: {
  application: Application;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [date, setDate] = useState(application.appliedDate);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const what =
    application.sourceKind === 'write_off'
      ? `the write-off of ${formatInr(application.amountPaise)} is reversed and ${application.invoiceNo} is owed again`
      : application.targetKind === 'refund'
        ? `the refund of ${formatInr(application.amountPaise)} is reversed and the amount is available again`
        : `${formatInr(application.amountPaise)} comes off ${application.invoiceNo}, which is owed again; ${application.sourceNo} has it to use again`;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await undoApplication(application.id, date);
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Undo this?"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="undo-form" className="primary" disabled={busy}>
            Undo
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p>A journal records the undo: {what}.</p>
      <form id="undo-form" className="stack" onSubmit={submit}>
        <label>
          Date of the undo
          <input
            type="date"
            required
            min={application.appliedDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}

/** Applies spare credit (advance or credit note) to the customer's open invoices. */
export function ApplyCreditModal({
  title,
  customerId,
  availablePaise,
  minDate,
  onApply,
  onClose,
}: {
  title: string;
  customerId: string;
  availablePaise: number;
  minDate: string;
  onApply: (allocations: Allocation[], date: string) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const invoices = useAsync(
    async () => openInvoices((await listInvoices(entity.id, { customerId, pageSize: 500 })).items),
    `${entity.id}|${customerId}|open`,
  );
  const today = todayIso();
  const [date, setDate] = useState(today < minDate ? minDate : today);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const open = invoices.data ?? [];
  const built = allocationsFrom(typed, open, availablePaise);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (built.problems.length) return setErrors(built.problems);
    setBusy(true);
    try {
      await onApply(built.allocations, date);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="apply-form" className="primary" disabled={busy}>
            Apply {built.totalPaise ? formatInr(built.totalPaise) : ''}
          </button>
        </>
      }
    >
      <ErrorList errors={errors.length ? errors : invoices.errors} />
      <p>
        Available: <strong>{formatInr(availablePaise)}</strong>. Type how much goes on each invoice,
        or{' '}
        <button
          type="button"
          className="link"
          onClick={() =>
            setTyped(
              Object.fromEntries(
                Object.entries(autoAllocate(open, availablePaise)).map(([k, v]) => [
                  k,
                  paiseToInput(v),
                ]),
              ),
            )
          }
        >
          fill oldest first
        </button>
        .
      </p>
      <form id="apply-form" className="stack" onSubmit={submit}>
        <label className="pair-even">
          Date
          <input
            type="date"
            required
            min={minDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {invoices.loading && !invoices.data && <Loading />}
        {invoices.data && open.length === 0 && (
          <p className="muted">This customer has no unpaid invoices.</p>
        )}
        {open.length > 0 && (
          <OpenInvoicesTable
            invoices={open}
            typed={typed}
            onType={(id, value) => setTyped((t) => ({ ...t, [id]: value }))}
          />
        )}
      </form>
    </Modal>
  );
}

/** Open invoices with an amount box each (payment form, apply dialog). */
export function OpenInvoicesTable({
  invoices,
  typed,
  onType,
}: {
  invoices: Array<{
    id: string;
    invoiceNo: string | null;
    invoiceDate: string;
    dueDate: string;
    totalPaise: number;
    balancePaise: number;
  }>;
  typed: Record<string, string>;
  onType: (invoiceId: string, value: string) => void;
}): JSX.Element {
  return (
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Invoice#</th>
          <th>Due date</th>
          <th className="num">Amount</th>
          <th className="num">Balance due</th>
          <th className="num">Payment ₹</th>
        </tr>
      </thead>
      <tbody>
        {invoices.map((inv) => (
          <tr key={inv.id}>
            <td>{formatDate(inv.invoiceDate)}</td>
            <td>{inv.invoiceNo}</td>
            <td>{formatDate(inv.dueDate)}</td>
            <td className="num">{formatInr(inv.totalPaise)}</td>
            <td className="num">{formatInr(inv.balancePaise)}</td>
            <td>
              <div className="alloc">
                <button
                  type="button"
                  className="link small"
                  onClick={() => onType(inv.id, paiseToInput(inv.balancePaise))}
                >
                  Pay in full
                </button>
                <input
                  aria-label={`Payment for ${inv.invoiceNo}`}
                  className="num"
                  inputMode="decimal"
                  value={typed[inv.id] ?? ''}
                  onChange={(e) => onType(inv.id, e.target.value)}
                />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Pays spare credit back from a bank or cash account. */
export function RefundModal({
  title,
  availablePaise,
  minDate,
  onRefund,
  onClose,
  accountLabel = 'Paid from',
}: {
  title: string;
  availablePaise: number;
  minDate: string;
  /** "Paid from" when we pay a customer back; "Deposited to" when a vendor pays us. */
  accountLabel?: string;
  onRefund: (input: RefundInput) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const accounts = useAsync(() => listAccounts(entity.id), `${entity.id}|accounts`);
  const today = todayIso();
  const [date, setDate] = useState(today < minDate ? minDate : today);
  const [amount, setAmount] = useState(paiseToInput(availablePaise));
  const [amountTyped, setAmountTyped] = useState(false);
  // Until the user types an amount, it follows what is available.
  useEffect(() => {
    if (!amountTyped) setAmount(paiseToInput(availablePaise));
  }, [availablePaise, amountTyped]);
  const [accountId, setAccountId] = useState('');
  const [mode, setMode] = useState<PaymentMode>('bank_transfer');
  const [referenceNo, setReferenceNo] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const options = moneyAccounts(accounts.data ?? []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: string[] = [];
    const paise = parseRupees(amount);
    if (paise === null || paise <= 0) problems.push('Enter the amount refunded');
    else if (paise > availablePaise)
      problems.push(`More than the ${formatInr(availablePaise)} available`);
    if (!accountId) problems.push(`Choose the account (${accountLabel.toLowerCase()})`);
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await onRefund({
        date,
        amountPaise: paise!,
        accountId,
        mode,
        referenceNo: referenceNo.trim() || undefined,
        note: note.trim() || undefined,
      });
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="refund-form" className="primary" disabled={busy}>
            Record refund
          </button>
        </>
      }
    >
      <ErrorList errors={errors.length ? errors : accounts.errors} />
      <p>Available to refund: {formatInr(availablePaise)}.</p>
      <form id="refund-form" className="stack" onSubmit={submit}>
        <label>
          Date*
          <input
            type="date"
            required
            min={minDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          Amount ₹*
          <input
            className="num"
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setAmountTyped(true);
              setAmount(e.target.value);
            }}
          />
        </label>
        <label>
          {accountLabel}*
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Select a bank or cash account</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Mode
          <select value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
            {Object.entries(MODE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reference
          <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} />
        </label>
        <label>
          Note
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}

/** Asks for a reason (and a date when `withDate`), e.g. void or write-off. */
export function ReasonModal({
  title,
  action,
  children,
  withDate,
  minDate,
  onSubmit,
  onClose,
}: {
  title: string;
  action: string;
  children: ReactNode;
  withDate?: boolean;
  minDate?: string;
  onSubmit: (reason: string, date: string) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const today = todayIso();
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(minDate && today < minDate ? minDate : today);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await onSubmit(reason.trim(), date);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="reason-form" className="primary danger" disabled={busy}>
            {action}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      {children}
      <form id="reason-form" className="stack" onSubmit={submit}>
        {withDate && (
          <label>
            Date*
            <input
              type="date"
              required
              min={minDate}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
        )}
        <label>
          Reason*
          <input
            required
            minLength={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}
