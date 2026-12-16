import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { paiseToInput, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useEntity } from '../../entityContext';
import { blankReceiveRow, ReceiveRow, receiveInput } from '../purchaseForm';
import { createReceive } from '../purchasesApi';
import { PurchaseSetup, usePurchaseSetup } from '../usePurchaseSetup';

/** Goods received without a purchase order (with one, use "Receive goods" on the order). */
export function ReceiveFormPage(): JSX.Element {
  const setup = usePurchaseSetup();
  if (setup.loading && !setup.data) return <Loading />;
  if (!setup.data) return <ErrorList errors={setup.errors} />;
  return <ReceiveForm {...setup.data} />;
}

function ReceiveForm({ vendors, items }: PurchaseSetup): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const goods = items.filter((i) => i.itemType !== 'service');
  const [vendorId, setVendorId] = useState('');
  const [date, setDate] = useState(todayIso());
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<ReceiveRow[]>(() => [blankReceiveRow()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const setRow = (key: number, change: Partial<ReceiveRow>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { input, problems } = receiveInput(vendorId, date, notes, rows);
    setErrors(problems);
    if (!input) return;
    setBusy(true);
    try {
      const saved = await createReceive(entity.id, input);
      navigate(`/accounting/purchase-receives/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PageHeader
        title="Record goods received"
        subtitle="Stock in without a purchase order. With an order, open it and choose Receive goods."
        actions={
          <>
            <Link className="button" to="/accounting/purchase-receives">
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <section className="card">
        <div className="grid">
          <label>
            Vendor*
            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">Select a vendor</option>
              {vendors
                .filter((v) => v.isActive)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.displayName}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Date received*
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
      </section>
      <section className="card flush">
        <table className="lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Quantity</th>
              <th className="num">Unit cost ₹</th>
              <th aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key}>
                <td>
                  <select
                    aria-label={`Item for line ${i + 1}`}
                    value={r.itemId}
                    onChange={(e) => {
                      const item = goods.find((g) => g.id === e.target.value);
                      setRow(r.key, {
                        itemId: e.target.value,
                        unitCost:
                          item?.purchasePricePaise != null
                            ? paiseToInput(item.purchasePricePaise)
                            : r.unitCost,
                      });
                    }}
                  >
                    <option value="">Select an item</option>
                    {goods.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                        {g.sku ? ` · ${g.sku}` : ''}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`Quantity for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={r.quantity}
                    onChange={(e) => setRow(r.key, { quantity: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Unit cost for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    placeholder="Item's purchase price"
                    value={r.unitCost}
                    onChange={(e) => setRow(r.key, { unitCost: e.target.value })}
                  />
                </td>
                <td>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="pad">
          <button type="button" onClick={() => setRows((all) => [...all, blankReceiveRow()])}>
            + Add line
          </button>
        </div>
      </section>
    </form>
  );
}
