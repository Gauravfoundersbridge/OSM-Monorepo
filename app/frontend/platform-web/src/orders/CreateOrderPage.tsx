import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createOrder, errorMessages, listLocations, lookupPincode, searchSkus } from './api';
import { SAMPLE_LOCATIONS, SAMPLE_SKUS, sampleDataEnabled, samplePincode } from './sampleOrders';
import { ErrorList } from '../components/ErrorList';
import { formatInr, previewTotals } from './totals';
import { CreateOrderInput, Location, OrderLineInput, PaymentMode, Sku } from './types';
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
  const [customerNote, setCustomerNote] = useState('');
  const [isB2b, setIsB2b] = useState(false);
  const [po, setPo] = useState({ number: '', date: '', termsDays: '' });
  const [priority, setPriority] = useState(false);
  const [isGift, setIsGift] = useState(false);
  const [giftwrap, setGiftwrap] = useState('');
  const [codCharge, setCodCharge] = useState('');
  const [tags, setTags] = useState('');
  const [shipFrom, setShipFrom] = useState('');
  const [promiseDate, setPromiseDate] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [skuOptions, setSkuOptions] = useState<Sku[]>([]);
  const [skuQuery, setSkuQuery] = useState('');
  const [pincodeHint, setPincodeHint] = useState('');
  const autoFilled = useRef({ city: '', state: '' });
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  // Bring problems into view: the submit button sits far below the error banner.
  useEffect(() => {
    if (errors.length) errorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [errors]);

  // Ship-from choices (GET /v1/locations); the default location is preselected.
  useEffect(() => {
    let active = true;
    listLocations()
      .then((items) => (items.length || !sampleDataEnabled() ? items : SAMPLE_LOCATIONS))
      .catch(() => (sampleDataEnabled() ? SAMPLE_LOCATIONS : []))
      .then((items) => {
        if (!active) return;
        setLocations(items);
        const preferred = items.find((l) => l.isDefault);
        if (preferred && !preferred.id.startsWith('sample-')) setShipFrom(preferred.id);
      });
    return () => {
      active = false;
    };
  }, []);

  // SKU lookup (GET /v1/skus?search=) as the user types in any SKU box.
  useEffect(() => {
    const query = skuQuery.trim();
    if (query.length < 2) return;
    let active = true;
    const local = () =>
      sampleDataEnabled()
        ? SAMPLE_SKUS.filter((s) => s.sku.toLowerCase().includes(query.toLowerCase()))
        : [];
    const timer = setTimeout(() => {
      searchSkus(query)
        .then((items) => (items.length ? items : local()))
        .catch(local)
        .then((items) => active && setSkuOptions(items));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [skuQuery]);

  // Pincode lookup (GET /v1/pincodes/:pincode) fills city and state unless the user typed them.
  useEffect(() => {
    const pin = normalizePincode(address.pincode);
    if (!/^[1-9]\d{5}$/.test(pin)) {
      setPincodeHint('');
      return;
    }
    let active = true;
    lookupPincode(pin)
      .catch(() => {
        const hit = sampleDataEnabled() ? samplePincode(pin) : null;
        if (!hit) throw new Error('not found');
        return hit;
      })
      .then((info) => {
        if (!active) return;
        setAddress((current) => {
          const next = { ...current };
          if (!current.city || current.city === autoFilled.current.city) next.city = info.city;
          if (!current.state || current.state === autoFilled.current.state) next.state = info.state;
          autoFilled.current = { city: info.city, state: info.state };
          return next;
        });
        setPincodeHint(`${info.city}, ${info.state}${info.zone ? ` · zone ${info.zone}` : ''}`);
      })
      .catch(() => active && setPincodeHint('Pincode not found. Enter city and state yourself.'));
    return () => {
      active = false;
    };
  }, [address.pincode]);

  function onSkuChange(key: number, value: string) {
    setSkuQuery(value);
    const match = skuOptions.find((s) => s.sku === value);
    setLines((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        if (!match) return { ...line, sku: value };
        const price = match.pricePaise ?? match.mrpPaise;
        return {
          ...line,
          sku: value,
          name: line.name || match.title,
          unitPrice: line.unitPrice || (price != null ? (price / 100).toFixed(2) : ''),
          taxRate: match.taxRate != null ? String(Number(match.taxRate)) : line.taxRate,
        };
      }),
    );
  }

  const totals = useMemo(
    () => previewTotals(lines.map(toLineInput), num(shipping), num(discount)),
    [lines, shipping, discount],
  );
  const codExtra = paymentMode === 'cod' ? (num(codCharge) ?? 0) : 0;
  const giftExtra = isGift ? (num(giftwrap) ?? 0) : 0;
  const grandTotal = Math.round((totals.total + codExtra + giftExtra) * 100) / 100;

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
      codChargeAmount: paymentMode === 'cod' ? num(codCharge) : undefined,
      giftwrapAmount: isGift ? num(giftwrap) : undefined,
      notes: notes.trim() || undefined,
      customerNote: customerNote.trim() || undefined,
      priority: priority || undefined,
      isGift: isGift || undefined,
      isB2b: isB2b || undefined,
      poNumber: isB2b ? po.number.trim() || undefined : undefined,
      poDate: isB2b ? po.date || undefined : undefined,
      paymentTermsDays: isB2b ? num(po.termsDays) : undefined,
      shipFromLocationId: shipFrom || undefined,
      promiseDate: promiseDate || undefined,
      tags: tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      lines: lines.map(toLineInput),
    };
    if (!input.tags?.length) delete input.tags;
    const problems = validateOrder(input);
    if (paymentMode === 'credit' && !isB2b)
      problems.push('Credit is available for B2B orders only.');
    if (isB2b && !po.number.trim()) problems.push('Enter the PO number for a B2B order.');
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
          <h2>Order details</h2>
          <div className="grid">
            <label>
              Channel
              <select
                value="manual"
                disabled
                title="Phone and POS channels arrive with channel connections (Phase 10)"
              >
                <option value="manual">Manual</option>
              </select>
            </label>
            <label>
              Ship-from location
              <select value={shipFrom} onChange={(e) => setShipFrom(e.target.value)}>
                <option value="">Default location</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id} disabled={l.id.startsWith('sample-')}>
                    {l.name}
                    {l.id.startsWith('sample-') ? ' (sample)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Promise date
              <input
                type="date"
                value={promiseDate}
                onChange={(e) => setPromiseDate(e.target.value)}
              />
            </label>
            <label>
              Tags (comma separated)
              <input
                value={tags}
                placeholder="VIP, Festive"
                onChange={(e) => setTags(e.target.value)}
              />
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={priority}
                onChange={(e) => setPriority(e.target.checked)}
              />
              Priority order
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={isGift}
                onChange={(e) => setIsGift(e.target.checked)}
              />
              Gift order
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={isB2b}
                onChange={(e) => {
                  setIsB2b(e.target.checked);
                  if (!e.target.checked && paymentMode === 'credit') setPaymentMode('prepaid');
                }}
              />
              B2B order
            </label>
          </div>
          {isB2b && (
            <div className="grid row-gap" aria-label="B2B details">
              <label>
                PO number
                <input
                  value={po.number}
                  maxLength={64}
                  onChange={(e) => setPo({ ...po, number: e.target.value })}
                />
              </label>
              <label>
                PO date
                <input
                  type="date"
                  value={po.date}
                  onChange={(e) => setPo({ ...po, date: e.target.value })}
                />
              </label>
              <label>
                Payment terms (days)
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={po.termsDays}
                  onChange={(e) => setPo({ ...po, termsDays: e.target.value })}
                />
              </label>
              <p className="faint">
                GST details, price lists, credit limit check and delivery schedule arrive with B2B
                settings (Phase 9).
              </p>
            </div>
          )}
        </section>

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
            {pincodeHint && (
              <p className="faint pincode-hint" role="note">
                {pincodeHint}
              </p>
            )}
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
                        list="sku-options"
                        value={line.sku}
                        onChange={(e) => onSkuChange(line.key, e.target.value)}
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
          <datalist id="sku-options">
            {skuOptions.map((s) => (
              <option key={s.id} value={s.sku}>
                {s.title}
              </option>
            ))}
          </datalist>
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
                {isB2b && <option value="credit">Credit (B2B)</option>}
              </select>
            </label>
            {paymentMode === 'cod' && (
              <label>
                COD charge (₹)
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={codCharge}
                  onChange={(e) => setCodCharge(e.target.value)}
                />
              </label>
            )}
            {isGift && (
              <label>
                Gift wrap (₹)
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={giftwrap}
                  onChange={(e) => setGiftwrap(e.target.value)}
                />
              </label>
            )}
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
              Internal note
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
            <label>
              Customer note
              <textarea
                rows={2}
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
              />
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
            {codExtra > 0 && (
              <div>
                <span>COD charge</span>
                <span>{formatInr(codExtra)}</span>
              </div>
            )}
            {giftExtra > 0 && (
              <div>
                <span>Gift wrap</span>
                <span>{formatInr(giftExtra)}</span>
              </div>
            )}
            <div className="grand">
              <span>Total</span>
              <span data-testid="grand-total">{formatInr(grandTotal)}</span>
            </div>
            {paymentMode === 'cod' && (
              <div className="muted">
                <span>Collect on delivery</span>
                <span>{formatInr(grandTotal)}</span>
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
