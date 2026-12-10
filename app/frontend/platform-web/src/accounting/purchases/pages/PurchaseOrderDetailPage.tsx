import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { ReasonModal } from '../../receivables/components/ReceivableParts';
import { ConfirmDeleteModal } from '../components/PayableParts';
import { PurchaseLinesView, PurchaseTaxFacts, PurchaseTotals } from '../components/PurchaseView';
import { PO_STATUS_LABELS, PO_STATUS_TONES, quantityLines } from '../purchaseForm';
import {
  billPurchaseOrder,
  deletePurchaseOrder,
  getPurchaseOrder,
  purchaseOrderAction,
  receivePurchaseOrder,
} from '../purchasesApi';
import { PoLine, PurchaseOrderView } from '../purchaseTypes';

type Dialog = 'receive' | 'bill' | 'close' | 'cancel' | 'delete' | null;

/** One purchase order (Zoho PO view): lines with received and billed, receipts, bills, actions. */
export function PurchaseOrderDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const data = useAsync(() => getPurchaseOrder(id), id);
  const [errors, setErrors] = useState<string[]>(
    () => (location.state as { errors?: string[] } | null)?.errors ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const po = data.data;
  const can = (a: PurchaseOrderView['actions'][number]) => po.actions.includes(a);

  async function act(work: () => Promise<PurchaseOrderView>) {
    setErrors([]);
    setBusy(true);
    try {
      data.setData(await work());
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={
          <>
            {po.poNo ?? 'Draft purchase order'}{' '}
            <Badge tone={PO_STATUS_TONES[po.displayStatus]}>
              {PO_STATUS_LABELS[po.displayStatus]}
            </Badge>
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/vendors/${po.vendorId}`}>{po.vendorName}</Link> ·{' '}
            {formatDate(po.poDate)}
            {po.expectedDate && ` · expected ${formatDate(po.expectedDate)}`}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/purchase-orders">
              Back
            </Link>
            {can('delete') && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setDialog('delete')}
              >
                Delete
              </button>
            )}
            {can('edit') && (
              <Link className="button" to={`/accounting/purchase-orders/${po.id}/edit`}>
                Edit
              </Link>
            )}
            {can('issue') && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => act(() => purchaseOrderAction(po.id, 'issue'))}
              >
                Issue
              </button>
            )}
            {can('receive') && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => setDialog('receive')}
              >
                Receive goods
              </button>
            )}
            {can('bill') && (
              <button type="button" disabled={busy} onClick={() => setDialog('bill')}>
                Convert to bill
              </button>
            )}
            {can('close') && (
              <button type="button" disabled={busy} onClick={() => setDialog('close')}>
                Close
              </button>
            )}
            {can('reopen') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => purchaseOrderAction(po.id, 'reopen'))}
              >
                Reopen
              </button>
            )}
            {can('cancel') && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setDialog('cancel')}
              >
                Cancel order
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {po.status === 'draft' && (
        <p className="notice">Draft: no number yet. Issue it to give it its number and send it.</p>
      )}
      {po.statusNote && (po.status === 'closed' || po.status === 'cancelled') && (
        <p className="notice">
          {po.status === 'closed' ? 'Closed' : 'Cancelled'}: {po.statusNote}
        </p>
      )}

      <section className="card">
        <div className="grid">
          <div className="details">
            <h3>Tax</h3>
            <dl>
              <PurchaseTaxFacts doc={po} />
            </dl>
          </div>
          <div className="details">
            <h3>Details</h3>
            <dl>
              <dt>Reference</dt>
              <dd>{po.referenceNo ?? '—'}</dd>
              {po.terms && (
                <>
                  <dt>Terms</dt>
                  <dd>{po.terms}</dd>
                </>
              )}
              {po.notes && (
                <>
                  <dt>Notes</dt>
                  <dd>{po.notes}</dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </section>

      <PurchaseLinesView
        lines={po.lines}
        extra={{
          heads: ['Received', 'Billed'],
          cells: (l: PoLine) => [String(l.receivedQuantity), String(l.billedQuantity)],
        }}
      />

      <div className="grid two">
        <section className="card">
          <h3>Goods received</h3>
          {po.receives.length ? (
            <table>
              <tbody>
                {po.receives.map((r) => (
                  <tr key={r.id} className={r.status === 'void' ? 'inactive' : ''}>
                    <td>
                      <Link to={`/accounting/purchase-receives/${r.id}`}>{r.receiveNo}</Link>
                    </td>
                    <td>{formatDate(r.receiveDate)}</td>
                    <td>{r.status === 'void' ? 'Void' : ''}</td>
                    <td className="num">{formatInr(r.valuePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted small">Nothing received yet.</p>
          )}
          <h3>Bills</h3>
          {po.bills.length ? (
            <table>
              <tbody>
                {po.bills.map((b) => (
                  <tr key={b.id} className={b.status === 'void' ? 'inactive' : ''}>
                    <td>
                      <Link to={`/accounting/bills/${b.id}`}>{b.billNo}</Link>
                    </td>
                    <td>{formatDate(b.billDate)}</td>
                    <td>
                      {b.status === 'draft' ? 'Draft' : b.status === 'void' ? 'Void' : 'Posted'}
                    </td>
                    <td className="num">{formatInr(b.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted small">Not billed yet.</p>
          )}
        </section>
        <PurchaseTotals doc={po} label="Order totals" />
      </div>

      {dialog === 'receive' && (
        <QuantitiesModal
          title={`Receive goods on ${po.poNo}`}
          action="Record goods received"
          lines={po.lines.filter((l) => l.itemId && !l.isService)}
          left={(l) => Math.max(0, l.quantity - l.receivedQuantity)}
          leftLabel="To receive"
          note="Posts Dr Inventory, Cr Goods received not invoiced at the order rate."
          onClose={() => setDialog(null)}
          onSubmit={({ date, lines }) =>
            receivePurchaseOrder(po.id, { date, lines }).then((r) =>
              navigate(`/accounting/purchase-receives/${r.id}`),
            )
          }
        />
      )}
      {dialog === 'bill' && (
        <QuantitiesModal
          title={`Convert ${po.poNo} to a bill`}
          action="Create draft bill"
          withBillNo
          lines={po.lines}
          left={(l) =>
            Math.max(
              0,
              (l.isService || !l.itemId ? l.quantity : l.receivedQuantity) - l.billedQuantity,
            )
          }
          leftLabel="To bill"
          note="Makes a draft bill from the order. Check it against the vendor's bill, then post."
          onClose={() => setDialog(null)}
          onSubmit={({ date, lines, billNo }) =>
            billPurchaseOrder(po.id, { billNo: billNo!, date, lines }).then((b) =>
              navigate(`/accounting/bills/${b.id}/edit`),
            )
          }
        />
      )}
      {(dialog === 'close' || dialog === 'cancel') && (
        <ReasonModal
          title={dialog === 'close' ? `Close ${po.poNo}` : `Cancel ${po.poNo ?? 'order'}`}
          action={dialog === 'close' ? 'Close order' : 'Cancel order'}
          onClose={() => setDialog(null)}
          onSubmit={(note) =>
            purchaseOrderAction(po.id, dialog, note).then((v) => {
              setDialog(null);
              data.setData(v);
            })
          }
        >
          <p>
            {dialog === 'close'
              ? 'Closing stops further receiving and billing; what is left is not expected.'
              : 'Cancelling stops the order. Nothing was received or billed on it.'}
          </p>
        </ReasonModal>
      )}
      {dialog === 'delete' && (
        <ConfirmDeleteModal
          what="purchase order"
          onClose={() => setDialog(null)}
          onDelete={() =>
            deletePurchaseOrder(po.id).then(() => navigate('/accounting/purchase-orders'))
          }
        />
      )}
    </>
  );
}

function QuantitiesModal({
  title,
  action,
  lines,
  left,
  leftLabel,
  note,
  withBillNo,
  onSubmit,
  onClose,
}: {
  title: string;
  action: string;
  lines: PoLine[];
  left: (l: PoLine) => number;
  leftLabel: string;
  note: string;
  withBillNo?: boolean;
  onSubmit: (input: {
    date: string;
    lines: Array<{ lineId: string; quantity: number }>;
    billNo?: string;
  }) => Promise<unknown>;
  onClose: () => void;
}): JSX.Element {
  const [date, setDate] = useState(todayIso());
  const [billNo, setBillNo] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, left(l) > 0 ? String(left(l)) : ''])),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = quantityLines(lines, typed);
    const problems = [...built.problems];
    if (withBillNo && !billNo.trim()) problems.unshift("Enter the vendor's bill number");
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await onSubmit({ date, lines: built.lines, billNo: billNo.trim() || undefined });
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
          <button type="submit" form="qty-form" className="primary" disabled={busy}>
            {action}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p className="small muted">{note}</p>
      <form id="qty-form" className="stack" onSubmit={submit}>
        <div className="grid two">
          {withBillNo && (
            <label>
              Bill#*
              <input value={billNo} onChange={(e) => setBillNo(e.target.value)} />
            </label>
          )}
          <label>
            Date*
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        {lines.length === 0 ? (
          <p className="muted">No goods lines on this order to receive.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Item</th>
                <th className="num">Ordered</th>
                <th className="num">{leftLabel}</th>
                <th className="num">Quantity</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.lineNo}</td>
                  <td>{l.description}</td>
                  <td className="num">{l.quantity}</td>
                  <td className="num">{left(l)}</td>
                  <td>
                    <input
                      aria-label={`Quantity for line ${l.lineNo}`}
                      className="num"
                      inputMode="decimal"
                      value={typed[l.id] ?? ''}
                      onChange={(e) => setTyped((t) => ({ ...t, [l.id]: e.target.value }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </form>
    </Modal>
  );
}
