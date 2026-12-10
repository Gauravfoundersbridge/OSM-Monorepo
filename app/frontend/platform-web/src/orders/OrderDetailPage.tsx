import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { cancelOrder, errorMessages, getOrder } from './api';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import { formatPaise } from './totals';
import { CANCEL_REASONS, CANCELLABLE_STATUSES, CancelReason, Order, PAYMENT_LABELS } from './types';

export function OrderDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reason, setReason] = useState<CancelReason | ''>('');
  const [note, setNote] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [showCancel, setShowCancel] = useState(false);

  useEffect(() => {
    let active = true;
    getOrder(id)
      .then((value) => active && setOrder(value))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [id]);

  async function confirmCancel() {
    setErrors([]);
    setCancelling(true);
    try {
      if (!reason) return;
      const updated = await cancelOrder(id, reason, note.trim() || undefined);
      setOrder((current) => (current ? { ...current, ...updated, lines: current.lines } : updated));
      setShowCancel(false);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setCancelling(false);
    }
  }

  const canCancel = order !== null && CANCELLABLE_STATUSES.includes(order.status);
  const address = order?.shippingAddress;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{order ? `Order ${order.orderNo}` : 'Order'}</h1>
          {order && (
            <p>
              {order.channel.toUpperCase()} order · placed{' '}
              {new Date(order.orderDate).toLocaleString('en-IN')}
            </p>
          )}
        </div>
        <Link className="button" to="/orders/all">
          Back to orders
        </Link>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!order && errors.length === 0 && <p className="muted">Loading…</p>}
      {order && (
        <>
          <section className="card">
            <div className="toolbar">
              <StatusBadge status={order.status} />
              {canCancel && !showCancel && (
                <button type="button" className="danger" onClick={() => setShowCancel(true)}>
                  Cancel order
                </button>
              )}
            </div>
            {showCancel && (
              <div className="grid">
                <label>
                  Reason for cancelling
                  <select
                    value={reason}
                    onChange={(e) => setReason(e.target.value as CancelReason | '')}
                  >
                    <option value="">Choose a reason</option>
                    {CANCEL_REASONS.map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Note (optional)
                  <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                </label>
                <div className="toolbar">
                  <button type="button" onClick={() => setShowCancel(false)}>
                    Keep order
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={cancelling || reason === ''}
                    onClick={confirmCancel}
                  >
                    {cancelling ? 'Cancelling…' : 'Confirm cancel'}
                  </button>
                </div>
              </div>
            )}
            {order.status === 'cancelled' && (
              <p className="muted">
                Cancelled
                {order.cancelledAt
                  ? ` on ${new Date(order.cancelledAt).toLocaleString('en-IN')}`
                  : ''}
                {order.cancelReasonCode
                  ? ` — ${CANCEL_REASONS.find(([code]) => code === order.cancelReasonCode)?.[1] ?? order.cancelReasonCode}`
                  : ''}
                {order.cancelNote ? ` (${order.cancelNote})` : ''}
              </p>
            )}
            <div className="detail-grid row-gap">
              <div>
                <h3>Customer</h3>
                <div>{order.customerName}</div>
                <div className="muted">{order.customerPhone}</div>
                {order.customerEmail && <div className="muted">{order.customerEmail}</div>}
              </div>
              <div>
                <h3>Ship to</h3>
                {address && (
                  <>
                    <div>{address.line1}</div>
                    {address.line2 && <div>{address.line2}</div>}
                    <div>
                      {address.city}, {address.state} {address.pincode}
                    </div>
                  </>
                )}
              </div>
              <div>
                <h3>Payment</h3>
                <div>
                  {order.paymentMode === 'cod'
                    ? 'Cash on delivery'
                    : PAYMENT_LABELS[order.paymentMode]}
                </div>
                <div className="muted">
                  {order.codToCollectPaise > 0
                    ? `Collect ${formatPaise(order.codToCollectPaise)}`
                    : `Paid ${formatPaise(order.paidPaise)}`}
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <h2>Items</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>SKU</th>
                    <th>Name</th>
                    <th className="num">Qty</th>
                    <th className="num">Unit price</th>
                    <th className="num">Discount</th>
                    <th className="num">Tax</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {order.lines?.map((line) => (
                    <tr key={line.id}>
                      <td>{line.lineNo}</td>
                      <td>{line.sku}</td>
                      <td>{line.titleSnapshot}</td>
                      <td className="num">{line.qtyOrdered}</td>
                      <td className="num">{formatPaise(line.unitPricePaise)}</td>
                      <td className="num">{formatPaise(line.discountPaise)}</td>
                      <td className="num">
                        {formatPaise(line.taxPaise)}{' '}
                        <span className="muted">({Number(line.taxRate)}%)</span>
                      </td>
                      <td className="num">{formatPaise(line.lineTotalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="totals">
              <div>
                <span>Subtotal</span>
                <span>{formatPaise(order.subtotalPaise)}</span>
              </div>
              <div>
                <span>Discount</span>
                <span>−{formatPaise(order.discountPaise)}</span>
              </div>
              <div>
                <span>Tax</span>
                <span>{formatPaise(order.taxPaise)}</span>
              </div>
              <div>
                <span>Shipping</span>
                <span>{formatPaise(order.shippingChargedPaise)}</span>
              </div>
              <div className="grand">
                <span>Total</span>
                <span>{formatPaise(order.totalPaise)}</span>
              </div>
              {order.codToCollectPaise > 0 && (
                <div className="muted">
                  <span>Collect on delivery</span>
                  <span>{formatPaise(order.codToCollectPaise)}</span>
                </div>
              )}
            </div>
          </section>
          {order.notes && (
            <section className="card">
              <h2>Notes</h2>
              <p>{order.notes}</p>
            </section>
          )}
        </>
      )}
    </>
  );
}
