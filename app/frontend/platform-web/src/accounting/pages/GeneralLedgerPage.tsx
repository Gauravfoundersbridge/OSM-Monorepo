import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  fiscalYearOf,
  formatAmount,
  formatAmountOrBlank,
  formatDate,
  todayIso,
} from '../../shared/format';
import { EmptyState, ErrorList, Loading, PageHeader, Pager } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { sideOf } from '../accountTree';
import { generalLedger } from '../api';
import { AccountSelect } from '../components/AccountSelect';
import { PeriodPicker } from '../components/PeriodPicker';
import { useEntity } from '../entityContext';
import { SOURCE_LABELS } from '../labels';
import { JournalSource } from '../types';
import { useChart } from '../useChart';

const balance = (paise: number) =>
  paise === 0 ? '0.00' : `${formatAmount(Math.abs(paise))} ${sideOf(paise)}`;

/** General ledger of one account with running balance. Account and dates live in the URL. */
export function GeneralLedgerPage(): JSX.Element {
  const { entity } = useEntity();
  const chart = useChart(entity.id);
  const [params, setParams] = useSearchParams();
  const fy = fiscalYearOf(todayIso(), entity.fyStartMonth);
  const accountId = params.get('accountId') ?? '';
  const from = params.get('from') ?? fy.from;
  const to = params.get('to') ?? fy.to;
  const [page, setPage] = useState(1);
  const update = (patch: Record<string, string>) => {
    setPage(1);
    setParams({ accountId, from, to, ...patch });
  };

  const gl = useAsync(
    () =>
      accountId && from <= to
        ? generalLedger(entity.id, accountId, from, to, page)
        : Promise.resolve(null),
    `${entity.id}:${accountId}:${from}:${to}:${page}`,
  );

  return (
    <>
      <PageHeader
        title="General Ledger"
        subtitle={
          gl.data
            ? `${gl.data.account.code} · ${gl.data.account.name} · ${formatDate(from)} to ${formatDate(to)}`
            : undefined
        }
      />
      <div className="filters">
        {chart.data && (
          <AccountSelect
            label="Account"
            accounts={chart.data.accounts}
            types={chart.data.types}
            value={accountId}
            onChange={(id) => update({ accountId: id })}
          />
        )}
      </div>
      <PeriodPicker
        value={{ from, to }}
        onChange={(range) => update({ from: range.from, to: range.to })}
      />
      <ErrorList errors={[...chart.errors, ...gl.errors]} />
      {!accountId && <EmptyState title="Choose an account to see its ledger" />}
      {accountId && gl.loading && !gl.data && <Loading what="ledger" />}
      {gl.data && (
        <section className="card flush">
          <div className="table-wrap">
            <table className="report">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Journal#</th>
                  <th>Details</th>
                  <th>Source</th>
                  <th className="num">Debit</th>
                  <th className="num">Credit</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="group-row">
                  <td colSpan={6}>Opening balance as of {formatDate(from)}</td>
                  <td className="num">{balance(gl.data.openingPaise)}</td>
                </tr>
                {gl.data.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      No entries in this period.
                    </td>
                  </tr>
                )}
                {gl.data.rows.map((row, i) => (
                  <tr key={`${row.journalId}-${i}`}>
                    <td>{formatDate(row.journalDate)}</td>
                    <td>
                      <Link to={`/accounting/journals/${row.journalId}`}>{row.journalNo}</Link>
                    </td>
                    <td>
                      {row.narration}
                      {row.description && <div className="muted small">{row.description}</div>}
                      {row.subLedgerId && (
                        <div className="muted small">
                          {row.subLedgerKind}: {row.subLedgerId}
                        </div>
                      )}
                    </td>
                    <td className="muted">
                      {SOURCE_LABELS[row.sourceKind as JournalSource] ?? row.sourceKind}
                    </td>
                    <td className="num">{formatAmountOrBlank(row.debitPaise)}</td>
                    <td className="num">{formatAmountOrBlank(row.creditPaise)}</td>
                    <td className="num">{balance(row.balancePaise)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="grand">
                  <td colSpan={4}>Totals and closing balance as of {formatDate(to)}</td>
                  <td className="num">{formatAmount(gl.data.totalDebitPaise)}</td>
                  <td className="num">{formatAmount(gl.data.totalCreditPaise)}</td>
                  <td className="num">{balance(gl.data.closingPaise)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <Pager page={page} pageSize={gl.data.pageSize} total={gl.data.total} onPage={setPage} />
        </section>
      )}
    </>
  );
}
