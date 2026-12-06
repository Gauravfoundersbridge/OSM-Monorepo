import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createOrder, errorMessages } from './api';
import { ErrorList } from '../components/ErrorList';
import { formatInr, previewTotals } from './totals';
import { CreateOrderInput, OrderLineInput, PaymentMode } from './types';
import {
  friendlyServerMessage,
  normalizePhone,
  normalizePincode,
  validateOrder,
} from './validation';

interface LineDraft {
  key: number;
  sku: string;
  name: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
}

let nextKey = 1;
const emptyLine = (): LineDraft => ({
  key: nextKey++,
  sku: '',
  name: '',
  quantity: '1',
  unitPrice: '',
  discountAmount: '',
  taxRate: '18',
});

const num = (value: string): number | undefined =>
  value.trim() === '' ? undefined : Number(value);

function toLineInput(line: LineDraft): OrderLineInput {
  return {
    sku: line.sku.trim(),
    name: line.name.trim(),
    quantity: Number(line.quantity),
    unitPrice: Number(line.unitPrice || 0),
    discountAmount: num(line.discountAmount),
    taxRate: num(line.taxRate),
  };
}

export function CreateOrderPage(): JSX.Element {
  const navigate = useNavigate();
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [address, setAddress] = useState({
    line1: '',
    line2: '',
    city: '',
    state: '',
    pincode: '',
  });
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('prepaid');
  const [shipping, setShipping] = useState('');
  const [discount, setDiscount] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  // Bring problems into view: the submit button sits far below the error banner.
  useEffect(() => {
    if (errors.length) errorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [errors]);

  const totals = useMemo(
    () => previewTotals(lines.map(toLineInput), num(shipping), num(discount)),
    [lines, shipping, discount],
  );

  const updateLine = (key: number, field: keyof LineDraft, value: string) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, [field]: value } : line)),
    );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    const input: CreateOrderInput = {
      paymentMode,
      customerName: customerName.trim(),
      customerPhone: normalizePhone(customerPhone),
      customerEmail: customerEmail.trim() || undefined,
      shippingAddress: {
        line1: address.line1.trim(),
        line2: address.line2.trim() || undefined,
        city: address.city.trim(),
        state: address.state.trim(),
        pincode: normalizePincode(address.pincode),
      },
      shippingAmount: num(shipping),
      discountAmount: num(discount),
      notes: notes.trim() || undefined,
      lines: lines.map(toLineInput),
    };
    const problems = validateOrder(input);
    if (problems.length) {
      setErrors(problems);
      return;
    }
    setSaving(true);
    try {
      const order = await createOrder(input);
      navigate(`/orders/${order.id}`);
    } catch (error) {
      setErrors(errorMessages(error).map(friendlyServerMessage));
      setSaving(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Create order</h1>
          <p>Manual order entry. Totals are calculated as you type.</p>
        </div>
        <Link className="button" to="/orders/all">
          Cancel
        </Link>
      </div>
      <div ref={errorRef}>{errors.length > 0 && <ErrorList errors={errors} />}</div>
      <form onSubmit={submit}>
        <section className="card">
          <h2>Customer</h2>
          <div className="grid">
            <label>
              Name
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </label>
            <label>
              Mobile
              <input
                required
                inputMode="tel"
                placeholder="98765 43210"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
              />
            </label>
            <label>
              Email (optional)
              <input
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
              />
            </label>
          </div>
        </section>

        <section className="card">
          <h2>Shipping address</h2>
          <div className="grid">
            <label>
              Address line 1
              <input
                required
                value={address.line1}
                onChange={(e) => setAddress({ ...address, line1: e.target.value })}
              />
            </label>
            <label>
              Address line 2
              <input
                value={address.line2}
                onChange={(e) => setAddress({ ...address, line2: e.target.value })}
              />
            </label>
            <label>
              City
              <input
                required
                value={address.city}
                onChange={(e) => setAddress({ ...address, city: e.target.value })}
              />
            </label>
            <label>
              State
              <input
                required
                value={address.state}
                onChange={(e) => setAddress({ ...address, state: e.target.value })}
              />
            </label>
            <label>
              Pincode
              <input
                required
                inputMode="numeric"
                maxLength={6}
                value={address.pincode}
                onChange={(e) => setAddress({ ...address, pincode: e.target.value })}
              />
            </label>
          </div>
        </section>

        <section className="card">
          <h2>Items</h2>
          <div className="table-wrap">
            <table className="lines">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Name</th>
                  <th className="num">Qty</th>
                  <th className="num">Unit price (₹)</th>
                  <th className="num">Discount (₹)</th>
                  <th className="num">Tax %</th>
                  <th className="num">Line total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={line.key}>
                    <td>
                      <input
                        aria-label={`SKU ${index + 1}`}
                        required
                        value={line.sku}
                        onChange={(e) => updateLine(line.key, 'sku', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Name ${index + 1}`}
                        required
                        value={line.name}
                        onChange={(e) => updateLine(line.key, 'name', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Quantity ${index + 1}`}
                        type="number"
                        min={1}
                        step={1}
                        required
                        value={line.quantity}
                        onChange={(e) => updateLine(line.key, 'quantity', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Unit price ${index + 1}`}
                        type="number"
                        min={0}
                        step="0.01"
                        required
                        value={line.unitPrice}
                        onChange={(e) => updateLine(line.key, 'unitPrice', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Discount ${index + 1}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={line.discountAmount}
                        onChange={(e) => updateLine(line.key, 'discountAmount', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Tax rate ${index + 1}`}
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={line.taxRate}
                        onChange={(e) => updateLine(line.key, 'taxRate', e.target.value)}
                      />
                    </td>
                    <td className="num">{formatInr(totals.lineTotals[index] ?? 0)}</td>
                    <td>
                      <button
                        type="button"
                        className="danger"
                        aria-label={`Remove item ${index + 1}`}
                        disabled={lines.length === 1}
                        onClick={() =>
                          setLines((current) => current.filter((l) => l.key !== line.key))
                        }
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <button type="button" onClick={() => setLines((current) => [...current, emptyLine()])}>
              Add item
            </button>
          </p>
        </section>

        <section className="card">
          <h2>Payment and totals</h2>
          <div className="grid">
            <label>
              Payment mode
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
              >
                <option value="prepaid">Prepaid</option>
                <option value="cod">Cash on delivery</option>
              </select>
            </label>
            <label>
              Shipping charge (₹)
              <input
                type="number"
                min={0}
                step="0.01"
                value={shipping}
                onChange={(e) => setShipping(e.target.value)}
              />
            </label>
            <label>
              Order discount (₹)
              <input
                type="number"
                min={0}
                step="0.01"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </label>
            <label>
              Notes
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          <div className="totals" aria-label="Order totals">
            <div>
              <span>Subtotal</span>
              <span>{formatInr(totals.subtotal)}</span>
            </div>
            <div>
              <span>Discount</span>
              <span>−{formatInr(totals.discount)}</span>
            </div>
            <div>
              <span>Tax</span>
              <span>{formatInr(totals.tax)}</span>
            </div>
            <div>
              <span>Shipping</span>
              <span>{formatInr(totals.shipping)}</span>
            </div>
            <div className="grand">
              <span>Total</span>
              <span data-testid="grand-total">{formatInr(totals.total)}</span>
            </div>
            {paymentMode === 'cod' && (
              <div className="muted">
                <span>Collect on delivery</span>
                <span>{formatInr(totals.total)}</span>
              </div>
            )}
          </div>
        </section>

        <div className="toolbar">
          <span className={errors.length ? 'danger' : 'muted'} role="status">
            {errors.length
              ? `Please fix ${errors.length} ${errors.length === 1 ? 'problem' : 'problems'} listed at the top.`
              : 'Totals are recalculated by the server when the order is saved.'}
          </span>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Create order'}
          </button>
        </div>
      </form>
    </>
  );
}
