import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr, monthOf, todayIso } from '../../../shared/format';
import { EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { tcsRegister } from '../gstApi';

const ACCOUNT_LABEL: Record<string, string> = {
  tcs_payable: 'Collected by you (206C(1H))',
  tcs_receivable_gst: 'GST TCS by marketplaces',
  tcs_receivable_206c: 'TCS collected on you (206C)',
};

/** Spec 3 §8.2 TCS: collected by you, and collected on you (marketplace GST TCS, 206C). */
export function TcsRegisterPage(): JSX.Element {
  const { entity } = useEntity();
  const month = monthOf(todayIso());
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const data = useAsync(() => tcsRegister(entity.id, from, to), `${entity.id}|tcs|${from}|${to}`);
  const r = data.data;
  return (
    <>
      <PageHeader
        title="TCS Register"
        subtitle="Tax collected at source: what you collected from buyers, and what marketplaces (1% GST TCS) and others collected on your sales, which is a credit you claim."
      />
      <div className="filters">
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !data.data ? (
        <Loading />
      ) : (
        r && (
          <>
            <div className="cards">
              <div className="card stat">
                <span className="muted">Collected by you</span>
                <strong>{formatInr(r.totals.collectedPaise)}</strong>
                <span className="small muted">to pay to the government</span>
              </div>
              <div className="card stat">
                <span className="muted">GST TCS receivable</span>
                <strong>{formatInr(r.totals.gstTcsReceivablePaise)}</strong>
                <span className="small muted">claimed in the cash ledger</span>
              </div>
              <div className="card stat">
                <span className="muted">206C receivable</span>
                <strong>{formatInr(r.totals.tcs206cReceivablePaise)}</strong>
                <span className="small muted">credit in your income tax</span>
              </div>
            </div>
            {!r.items.length ? (
              <EmptyState title="No TCS in these dates">
                <p className="muted">
                  Marketplace settlements bring GST TCS when they are linked to Books (with Recon,
                  B7).
                </p>
              </EmptyState>
            ) : (
              <div className="card flush">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Journal</th>
                        <th>Kind</th>
                        <th>Party</th>
                        <th>Narration</th>
                        <th className="num">Debit</th>
                        <th className="num">Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.items.map((i, k) => (
                        <tr key={`${i.journalId}|${k}`}>
                          <td className="nowrap">{formatDate(i.date)}</td>
                          <td>
                            <Link to={`/accounting/journals/${i.journalId}`}>
                              {i.journalNo ?? 'Journal'}
                            </Link>
                          </td>
                          <td>{ACCOUNT_LABEL[i.account] ?? i.accountName}</td>
                          <td>{i.party ?? '—'}</td>
                          <td className="clip">{i.narration}</td>
                          <td className="num">{i.debitPaise ? formatInr(i.debitPaise) : ''}</td>
                          <td className="num">{i.creditPaise ? formatInr(i.creditPaise) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )
      )}
    </>
  );
}
