import { formatInr } from '../../../shared/format';
import { Item } from '../../contacts/contactTypes';
import { GstComputation, TaxRate } from '../../tax/taxTypes';
import { Account } from '../../types';
import { blankPurchaseRow, costAccounts, PurchaseRow, rowWithPurchaseItem } from '../purchaseForm';

const filled = (r: PurchaseRow) => !!(r.itemId || r.description.trim() || r.price.trim());

/**
 * The items grid of a purchase document (order, bill, vendor credit): item, the account the
 * line debits, quantity, rate, tax and "ITC blocked" (s.17(5): the GST becomes cost).
 */
export function PurchaseLinesTable({
  rows,
  items,
  rates,
  accounts,
  gst,
  onRows,
  showAccount = true,
  receives,
}: {
  rows: PurchaseRow[];
  items: Item[];
  rates: TaxRate[];
  accounts: Account[];
  gst: GstComputation | null;
  onRows: (change: (rows: PurchaseRow[]) => PurchaseRow[]) => void;
  showAccount?: boolean;
  /** Bills only: goods receipts a freight or duty line can be added to (landed cost). */
  receives?: Array<{ id: string; receiveNo: string; vendorName: string }>;
}): JSX.Element {
  const setRow = (key: number, change: Partial<PurchaseRow>) =>
    onRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const chooseItem = (key: number, itemId: string) =>
    onRows((all) =>
      all.map((r) =>
        r.key === key
          ? rowWithPurchaseItem(
              r,
              items.find((i) => i.id === itemId),
            )
          : r,
      ),
    );
  const filledKeys = rows.filter(filled).map((r) => r.key);
  const choices = costAccounts(accounts);
  const optionsFor = (row: PurchaseRow) => {
    const current = accounts.find((a) => a.id === row.accountId);
    return current && !choices.includes(current) ? [current, ...choices] : choices;
  };

  return (
    <section className="card flush">
      <table className="lines invoice-lines">
        <thead>
          <tr>
            <th>Item</th>
            <th>Description</th>
            {showAccount && <th>Account</th>}
            <th className="num">Qty</th>
            <th className="num">Rate ₹</th>
            <th className="num">Discount ₹</th>
            <th>Tax</th>
            <th title="Input tax credit blocked (s.17(5)): the GST is added to the cost">
              ITC blocked
            </th>
            <th className="num">Amount</th>
            <th aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const at = filledKeys.indexOf(row.key);
            const result = at >= 0 ? gst?.lines[at] : undefined;
            const n = i + 1;
            return (
              <tr key={row.key}>
                <td>
                  <select
                    aria-label={`Item for line ${n}`}
                    value={row.itemId}
                    onChange={(e) => chooseItem(row.key, e.target.value)}
                  >
                    <option value="">Custom line</option>
                    {items
                      .filter((it) => it.isActive !== false || it.id === row.itemId)
                      .map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name}
                        </option>
                      ))}
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`Description for line ${n}`}
                    value={row.description}
                    onChange={(e) => setRow(row.key, { description: e.target.value })}
                  />
                  {!row.itemId && (
                    <input
                      aria-label={`HSN for line ${n}`}
                      className="code small"
                      placeholder="HSN/SAC"
                      maxLength={8}
                      value={row.hsnSac}
                      onChange={(e) => setRow(row.key, { hsnSac: e.target.value })}
                    />
                  )}
                  {receives && (row.isService || !row.itemId) && (
                    <select
                      aria-label={`Landed cost for line ${n}`}
                      className="small"
                      value={row.landedCostReceiveId ?? ''}
                      onChange={(e) =>
                        setRow(row.key, { landedCostReceiveId: e.target.value || undefined })
                      }
                    >
                      <option value="">Not landed cost</option>
                      {receives.map((r) => (
                        <option key={r.id} value={r.id}>
                          Landed cost on {r.receiveNo} ({r.vendorName})
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                {showAccount && (
                  <td>
                    <select
                      aria-label={`Account for line ${n}`}
                      value={row.accountId}
                      onChange={(e) => setRow(row.key, { accountId: e.target.value })}
                    >
                      <option value="">{row.itemId ? "Item's account" : 'Select'}</option>
                      {optionsFor(row).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                )}
                <td>
                  <input
                    aria-label={`Quantity for line ${n}`}
                    className="num"
                    inputMode="decimal"
                    value={row.quantity}
                    onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Rate for line ${n}`}
                    className="num"
                    inputMode="decimal"
                    value={row.price}
                    onChange={(e) => setRow(row.key, { price: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Discount for line ${n}`}
                    className="num"
                    inputMode="decimal"
                    value={row.discount}
                    onChange={(e) => setRow(row.key, { discount: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Tax for line ${n}`}
                    value={row.taxCode}
                    onChange={(e) => setRow(row.key, { taxCode: e.target.value })}
                  >
                    <option value="">Select</option>
                    {rates.map((r) => (
                      <option key={r.id} value={r.code}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`ITC blocked for line ${n}`}
                    checked={row.itcBlocked}
                    onChange={(e) => setRow(row.key, { itcBlocked: e.target.checked })}
                  />
                </td>
                <td className="num">{result ? formatInr(result.taxablePaise) : ''}</td>
                <td>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Remove line ${n}`}
                      onClick={() => onRows((all) => all.filter((r) => r.key !== row.key))}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="pad">
        <button type="button" onClick={() => onRows((all) => [...all, blankPurchaseRow()])}>
          + Add line
        </button>
      </div>
    </section>
  );
}
