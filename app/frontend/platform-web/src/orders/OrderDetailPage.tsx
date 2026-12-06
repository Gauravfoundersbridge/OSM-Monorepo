import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { cancelOrder, errorMessages, getOrder } from './api';
import { ErrorList } from '../components/ErrorList';
import { StatusBadge } from '../components/StatusBadge';
import { formatInr } from './totals';
import { CANCELLABLE_STATUSES, Order } from './types';

export function OrderDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reason, setReason] = useState('');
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
      const updated = await cancelOrder(id, reason.trim());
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
          <h1>{order ? `Order ${order.orderNumber}` : 'Order'}</h1>
          {order && (
            <p>
              {order.channel.toUpperCase()} order · placed{' '}
              {new Date(order.orderedAt).toLocaleString('en-IN')}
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
                  <input value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
                <div className="toolbar">
                  <button type="button" onClick={() => setShowCancel(false)}>
                    Keep order
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={cancelling || reason.trim() === ''}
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
                {order.cancellationReason ? ` — ${order.cancellationReason}` : ''}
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
                <div>{order.paymentMode === 'cod' ? 'Cash on delivery' : 'Prepaid'}</div>
                <div className="muted">
                  {order.paymentMode === 'cod'
                    ? `Collect ${formatInr(order.codAmount)}`
                    : `Paid ${formatInr(order.totalAmount)}`}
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
                      <td>{line.lineNumber}</td>
                      <td>{line.sku}</td>
                      <td>{line.name}</td>
                      <td className="num">{line.quantity}</td>
                      <td className="num">{formatInr(line.unitPrice)}</td>
                      <td className="num">{formatInr(line.discountAmount)}</td>
                      <td className="num">
                        {formatInr(line.taxAmount)}{' '}
                        <span className="muted">({Number(line.taxRate)}%)</span>
                      </td>
                      <td className="num">{formatInr(line.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="totals">
              <div>
                <span>Subtotal</span>
                <span>{formatInr(order.subtotalAmount)}</span>
              </div>
              <div>
                <span>Discount</span>
                <span>−{formatInr(order.discountAmount)}</span>
              </div>
              <div>
                <span>Tax</span>
                <span>{formatInr(order.taxAmount)}</span>
              </div>
              <div>
                <span>Shipping</span>
                <span>{formatInr(order.shippingAmount)}</span>
              </div>
              <div className="grand">
                <span>Total</span>
                <span>{formatInr(order.totalAmount)}</span>
              </div>
              {order.paymentMode === 'cod' && (
                <div className="muted">
                  <span>Collect on delivery</span>
                  <span>{formatInr(order.codAmount)}</span>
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
