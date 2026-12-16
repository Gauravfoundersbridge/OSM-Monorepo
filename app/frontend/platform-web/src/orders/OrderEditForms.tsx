import { FormEvent, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isConflict, replaceLines, updateOrder, updateShippingAddress } from './api';
import { isSampleId, sampleUpdateOrder } from './sampleOrders';
import { Address, Location, OrderDetail } from './types';

export const CONFLICT_MESSAGE =
  'This order was changed by someone else meanwhile. Reload to see the latest version, then make your change again.';

/** Edit errors: a 409 from the version check (If-Match) gets the plain "changed meanwhile" text. */
function editErrors(error: unknown): { messages: string[]; conflict: boolean } {
  if (isConflict(error)) return { messages: [CONFLICT_MESSAGE], conflict: true };
  return { messages: errorMessages(error), conflict: false };
}

interface FormProps {
  order: OrderDetail;
  onSaved: (order: OrderDetail) => void;
  onCancel: () => void;
  onReload: () => void;
}

function useSave(order: OrderDetail, onSaved: (o: OrderDetail) => void) {
  const [errors, setErrors] = useState<string[]>([]);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  async function save(
    real: () => Promise<OrderDetail>,
    sampleChanges: Partial<OrderDetail>,
  ): Promise<void> {
    setErrors([]);
    setConflict(false);
    setSaving(true);
    try {
      onSaved(isSampleId(order.id) ? sampleUpdateOrder(order.id, sampleChanges) : await real());
    } catch (error) {
      const result = editErrors(error);
      setErrors(result.messages);
      setConflict(result.conflict);
    } finally {
      setSaving(false);
    }
  }
  return { errors, conflict, saving, save };
}

function FormErrors({
  errors,
  conflict,
  onReload,
}: {
  errors: string[];
  conflict: boolean;
  onReload: () => void;
}) {
  if (!errors.length) return null;
  return (
    <>
      <ErrorList errors={errors} />
      {conflict && (
        <p>
          <button type="button" onClick={onReload}>
            Reload order
          </button>
        </p>
      )}
    </>
  );
}

/** Header fields editable before Shipped (contract: PATCH /v1/orders/:id with If-Match). */
export function EditHeaderForm({
  order,
  locations,
  onSaved,
  onCancel,
  onReload,
}: FormProps & { locations: Location[] }): JSX.Element {
  const [form, setForm] = useState({
    customerName: order.customerName,
    customerEmail: order.customerEmail ?? '',
    priority: order.priority,
    isGift: order.isGift,
    shipFromLocationId: order.shipFromLocationId ?? '',
    promiseDate: order.promiseDate?.slice(0, 10) ?? '',
    customerNote: order.customerNote ?? '',
    notes: order.notes ?? '',
  });
  const { errors, conflict, saving, save } = useSave(order, onSaved);

  function submit(event: FormEvent) {
    event.preventDefault();
    const changes = {
      customerName: form.customerName.trim(),
      customerEmail: form.customerEmail.trim() || null,
      priority: form.priority,
      isGift: form.isGift,
      shipFromLocationId: form.shipFromLocationId || null,
      promiseDate: form.promiseDate || null,
      customerNote: form.customerNote.trim() || null,
      notes: form.notes.trim() || null,
    };
    void save(() => updateOrder(order.id, order.version, changes), changes);
  }

  return (
    <form className="card edit-form" aria-label="Edit order" onSubmit={submit}>
      <h2>Edit order</h2>
      <FormErrors errors={errors} conflict={conflict} onReload={onReload} />
      <div className="grid">
        <label>
          Customer name
          <input
            required
            value={form.customerName}
            onChange={(e) => setForm({ ...form, customerName: e.target.value })}
          />
        </label>
        <label>
          Customer email
          <input
            type="email"
            value={form.customerEmail}
            onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
          />
        </label>
        <label>
          Ship-from location
          <select
            value={form.shipFromLocationId}
            onChange={(e) => setForm({ ...form, shipFromLocationId: e.target.value })}
          >
            <option value="">Default location</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Promise date
          <input
            type="date"
            value={form.promiseDate}
            onChange={(e) => setForm({ ...form, promiseDate: e.target.value })}
          />
        </label>
        <label>
          Customer note
          <textarea
            rows={2}
            value={form.customerNote}
            onChange={(e) => setForm({ ...form, customerNote: e.target.value })}
          />
        </label>
        <label>
          Internal note
          <textarea
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={form.priority}
            onChange={(e) => setForm({ ...form, priority: e.target.checked })}
          />
          Priority order
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={form.isGift}
            onChange={(e) => setForm({ ...form, isGift: e.target.checked })}
          />
          Gift order
        </label>
      </div>
      <div className="toolbar">
        <span className="faint">Saved against version {order.version}.</span>
        <div className="actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </form>
  );
}

interface LineDraft {
  key: number;
  sku: string;
  title: string;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
}

/** Replace lines (PUT /v1/orders/:id/lines) while received, pending confirmation, confirmed or on hold. */
export function EditLinesForm({ order, onSaved, onCancel, onReload }: FormProps): JSX.Element {
  const [lines, setLines] = useState<LineDraft[]>(
    (order.lines ?? []).map((l, i) => ({
      key: i,
      sku: l.sku,
      title: l.titleSnapshot,
      qty: String(l.qtyOrdered),
      unitPrice: (l.unitPricePaise / 100).toFixed(2),
      discount: (l.discountPaise / 100).toFixed(2),
      taxRate: String(Number(l.taxRate)),
    })),
  );
  const { errors, conflict, saving, save } = useSave(order, onSaved);
  const set = (key: number, field: keyof LineDraft, value: string) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, [field]: value } : l)));

  function submit(event: FormEvent) {
    event.preventDefault();
    const body = lines.map((l) => ({
      sku: l.sku.trim(),
      title: l.title.trim(),
      qty: Number(l.qty),
      unitPricePaise: Math.round(Number(l.unitPrice || 0) * 100),
      discountPaise: Math.round(Number(l.discount || 0) * 100),
      taxRate: Number(l.taxRate || 0),
    }));
    const sampleLines = body.map((l, i) => {
      const taxable = l.unitPricePaise * l.qty - l.discountPaise;
      const tax = Math.round((taxable * l.taxRate) / 100);
      return {
        ...(order.lines?.[i] ?? order.lines![0]),
        id: `${order.id}-e${i}`,
        lineNo: i + 1,
        sku: l.sku,
        titleSnapshot: l.title,
        qtyOrdered: l.qty,
        unitPricePaise: l.unitPricePaise,
        discountPaise: l.discountPaise,
        taxRate: l.taxRate.toFixed(2),
        taxPaise: tax,
        lineTotalPaise: taxable + tax,
      };
    });
    const subtotal = body.reduce((a, l) => a + l.unitPricePaise * l.qty, 0);
    const tax = sampleLines.reduce((a, l) => a + l.taxPaise, 0);
    const discount = body.reduce((a, l) => a + l.discountPaise, 0);
    const total = subtotal - discount + tax + order.shippingChargedPaise;
    void save(() => replaceLines(order.id, order.version, body), {
      lines: sampleLines,
      lineCount: sampleLines.length,
      subtotalPaise: subtotal,
      taxPaise: tax,
      discountPaise: discount,
      totalPaise: total,
      codToCollectPaise: order.paymentMode === 'cod' ? total : 0,
    });
  }

  return (
    <form className="card edit-form" aria-label="Edit items" onSubmit={submit}>
      <h2>Edit items</h2>
      <FormErrors errors={errors} conflict={conflict} onReload={onReload} />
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
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.key}>
                <td>
                  <input
                    aria-label={`Edit SKU ${i + 1}`}
                    required
                    value={l.sku}
                    onChange={(e) => set(l.key, 'sku', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Edit name ${i + 1}`}
                    required
                    value={l.title}
                    onChange={(e) => set(l.key, 'title', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Edit quantity ${i + 1}`}
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={l.qty}
                    onChange={(e) => set(l.key, 'qty', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Edit unit price ${i + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={l.unitPrice}
                    onChange={(e) => set(l.key, 'unitPrice', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Edit discount ${i + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={l.discount}
                    onChange={(e) => set(l.key, 'discount', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Edit tax rate ${i + 1}`}
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={l.taxRate}
                    onChange={(e) => set(l.key, 'taxRate', e.target.value)}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="danger"
                    aria-label={`Remove line ${i + 1}`}
                    disabled={lines.length === 1}
                    onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="toolbar">
        <button
          type="button"
          onClick={() =>
            setLines((all) => [
              ...all,
              {
                key: Date.now(),
                sku: '',
                title: '',
                qty: '1',
                unitPrice: '',
                discount: '',
                taxRate: '18',
              },
            ])
          }
        >
          Add line
        </button>
        <div className="actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save items'}
          </button>
        </div>
      </div>
      <p className="faint">Totals are recalculated by the server.</p>
    </form>
  );
}

/** PUT /v1/orders/:id/shipping-address (before Shipped); a bad pincode raises an exception flag. */
export function EditAddressForm({ order, onSaved, onCancel, onReload }: FormProps): JSX.Element {
  const [address, setAddress] = useState<Address>({ ...order.shippingAddress });
  const { errors, conflict, saving, save } = useSave(order, onSaved);
  const field = (name: keyof Address, label: string, required = false) => (
    <label>
      {label}
      <input
        required={required}
        value={address[name] ?? ''}
        onChange={(e) => setAddress({ ...address, [name]: e.target.value })}
      />
    </label>
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    const clean = { ...address, pincode: address.pincode.replace(/\s/g, '') };
    const invalid = !/^[1-9]\d{5}$/.test(clean.pincode);
    void save(() => updateShippingAddress(order.id, order.version, { ...clean }), {
      shippingAddress: clean,
      exceptions: invalid
        ? [...new Set([...order.exceptions, 'invalid_address'])]
        : order.exceptions.filter((e) => e !== 'invalid_address'),
    });
  }
  return (
    <form className="card edit-form" aria-label="Edit shipping address" onSubmit={submit}>
      <h2>Edit shipping address</h2>
      <FormErrors errors={errors} conflict={conflict} onReload={onReload} />
      <div className="grid">
        {field('line1', 'Address line 1', true)}
        {field('line2', 'Address line 2')}
        {field('landmark', 'Landmark')}
        {field('city', 'City', true)}
        {field('state', 'State', true)}
        {field('pincode', 'Pincode', true)}
      </div>
      <div className="toolbar">
        <span className="faint">Serviceability is re-checked when couriers arrive (Phase 2).</span>
        <div className="actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save address'}
          </button>
        </div>
      </div>
    </form>
  );
}
