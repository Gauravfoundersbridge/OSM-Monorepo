import { formatAmount } from '../../shared/format';
import { blankRow, LineRow, LinesCheck } from '../journalLines';
import { Account, AccountTypeOption } from '../types';
import { AccountSelect } from './AccountSelect';

/**
 * Zoho-style journal grid: account, description, debit, credit, with live totals and the
 * difference shown until the entry balances. Used by journals, templates and recurring.
 */
export function LinesEditor({
  rows,
  onChange,
  check,
  accounts,
  types,
}: {
  rows: LineRow[];
  onChange: (rows: LineRow[]) => void;
  check: LinesCheck;
  accounts: Account[];
  types: AccountTypeOption[];
}): JSX.Element {
  const update = (key: string, patch: Partial<LineRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const remove = (key: string) =>
    onChange(rows.length > 2 ? rows.filter((r) => r.key !== key) : rows);

  return (
    <div className="table-wrap">
      <table className="lines">
        <thead>
          <tr>
            <th style={{ width: '34%' }}>Account</th>
            <th>Description</th>
            <th className="num" style={{ width: '15%' }}>
              Debits
            </th>
            <th className="num" style={{ width: '15%' }}>
              Credits
            </th>
            <th aria-label="Remove" style={{ width: 32 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.key}>
              <td>
                <AccountSelect
                  label={`Account for row ${index + 1}`}
                  accounts={accounts}
                  types={types}
                  value={row.accountId}
                  onChange={(accountId) => update(row.key, { accountId })}
                />
              </td>
              <td>
                <input
                  aria-label={`Description for row ${index + 1}`}
                  value={row.description}
                  onChange={(e) => update(row.key, { description: e.target.value })}
                />
              </td>
              <td className="num">
                <input
                  aria-label={`Debit for row ${index + 1}`}
                  inputMode="decimal"
                  className="num"
                  value={row.debit}
                  onChange={(e) =>
                    update(row.key, {
                      debit: e.target.value,
                      ...(e.target.value ? { credit: '' } : {}),
                    })
                  }
                />
              </td>
              <td className="num">
                <input
                  aria-label={`Credit for row ${index + 1}`}
                  inputMode="decimal"
                  className="num"
                  value={row.credit}
                  onChange={(e) =>
                    update(row.key, {
                      credit: e.target.value,
                      ...(e.target.value ? { debit: '' } : {}),
                    })
                  }
                />
              </td>
              <td>
                <button
                  type="button"
                  className="icon"
                  aria-label={`Remove row ${index + 1}`}
                  disabled={rows.length <= 2}
                  onClick={() => remove(row.key)}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>
              <button type="button" onClick={() => onChange([...rows, blankRow()])}>
                + Add another line
              </button>
            </td>
            <td className="num total">{formatAmount(check.debitPaise)}</td>
            <td className="num total">{formatAmount(check.creditPaise)}</td>
            <td />
          </tr>
          <tr>
            <td colSpan={2} className="num muted">
              Difference
            </td>
            <td colSpan={2} className={check.differencePaise === 0 ? 'num ok' : 'num off'}>
              {check.differencePaise === 0
                ? 'Balanced'
                : `${formatAmount(Math.abs(check.differencePaise))} ${check.differencePaise > 0 ? 'more debit' : 'more credit'}`}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
