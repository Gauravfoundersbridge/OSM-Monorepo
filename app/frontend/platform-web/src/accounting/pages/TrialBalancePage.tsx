import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  fiscalYearOf,
  formatAmountOrBlank,
  formatAmount,
  formatDate,
  todayIso,
} from '../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { GROUP_LABELS } from '../accountTree';
import { trialBalance } from '../api';
import { PeriodPicker, Range } from '../components/PeriodPicker';
import { useEntity } from '../entityContext';
import { AccountGroup } from '../types';

const ORDER: AccountGroup[] = ['asset', 'liability', 'equity', 'income', 'expense'];

/** Trial balance: opening, period debits and credits, closing, per account, grouped. */
export function TrialBalancePage(): JSX.Element {
  const { entity } = useEntity();
  const [range, setRange] = useState<Range>(() => fiscalYearOf(todayIso(), entity.fyStartMonth));
  const valid = range.from && range.to && range.from <= range.to;
  const tb = useAsync(
    () => (valid ? trialBalance(entity.id, range.from, range.to) : Promise.resolve(null)),
    `${entity.id}:${range.from}:${range.to}`,
  );
  const ledger = (accountId: string) =>
    `/accounting/reports/general-ledger?accountId=${accountId}&from=${range.from}&to=${range.to}`;

  return (
    <>
      <PageHeader
        title="Trial Balance"
        subtitle={`${entity.name} · ${formatDate(range.from)} to ${formatDate(range.to)}`}
        actions={
          tb.data && (
            <Badge tone={tb.data.balanced ? 'success' : 'danger'}>
              {tb.data.balanced ? 'Balanced' : 'Not balanced'}
            </Badge>
          )
        }
      />
      <PeriodPicker value={range} onChange={setRange} />
      <ErrorList errors={[...tb.errors, ...(valid ? [] : ['Choose a valid date range'])]} />
      {tb.loading && !tb.data && <Loading what="trial balance" />}
      {tb.data && tb.data.rows.length === 0 && <EmptyState title="No entries in this period" />}
      {tb.data && tb.data.rows.length > 0 && (
        <section className="card flush">
          <div className="table-wrap">
            <table className="report">
              <thead>
                <tr>
                  <th rowSpan={2}>Account</th>
                  <th colSpan={2} className="center">
                    Opening
                  </th>
                  <th colSpan={2} className="center">
                    For the period
                  </th>
                  <th colSpan={2} className="center">
                    Closing
                  </th>
                </tr>
                <tr>
                  {['Debit', 'Credit', 'Debit', 'Credit', 'Debit', 'Credit'].map((label, i) => (
                    <th key={i} className="num">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              {ORDER.map((group) => {
                const rows = tb.data!.rows.filter((r) => r.group === group);
                if (!rows.length) return null;
                return (
                  <tbody key={group}>
                    <tr className="group-row">
                      <td colSpan={7}>{GROUP_LABELS[group]}</td>
                    </tr>
                    {rows.map((row) => (
                      <tr key={row.accountId}>
                        <td>
                          <Link to={ledger(row.accountId)}>
                            {row.code} · {row.name}
                          </Link>
                        </td>
                        <td className="num">{formatAmountOrBlank(row.openingDebitPaise)}</td>
                        <td className="num">{formatAmountOrBlank(row.openingCreditPaise)}</td>
                        <td className="num">{formatAmountOrBlank(row.debitPaise)}</td>
                        <td className="num">{formatAmountOrBlank(row.creditPaise)}</td>
                        <td className="num">{formatAmountOrBlank(row.closingDebitPaise)}</td>
                        <td className="num">{formatAmountOrBlank(row.closingCreditPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                );
              })}
              <tfoot>
                <tr className="grand">
                  <td>Total</td>
                  <td className="num">{formatAmount(tb.data.totals.openingDebitPaise)}</td>
                  <td className="num">{formatAmount(tb.data.totals.openingCreditPaise)}</td>
                  <td className="num">{formatAmount(tb.data.totals.debitPaise)}</td>
                  <td className="num">{formatAmount(tb.data.totals.creditPaise)}</td>
                  <td className="num">{formatAmount(tb.data.totals.closingDebitPaise)}</td>
                  <td className="num">{formatAmount(tb.data.totals.closingCreditPaise)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
