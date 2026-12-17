import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { lastMonthEnd } from '../../close/closeForm';
import { ReasonModal } from '../../gst/components/ReasonModal';
import { useEntity } from '../../entityContext';
import {
  listRevaluations,
  previewRevaluation,
  Revaluation,
  runRevaluation,
  undoRevaluation,
} from '../fxApi';
import { formatFc, isRate, shortRate } from '../fxForm';

/**
 * Currency adjustments (Spec 3 §11): at month end, foreign invoices and bills still open are
 * restated at the closing rate. The gain or loss is posted on that day and reversed on the
 * next, so the next payment settles at the document's own rate.
 */
export function RevaluationsPage(): JSX.Element {
  const { entity } = useEntity();
  const [asOf, setAsOf] = useState(lastMonthEnd(todayIso()));
  const [rates, setRates] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState<Revaluation | null>(null);
  const typed = Object.fromEntries(Object.entries(rates).filter(([, v]) => isRate(v)));
  const preview = useAsync(
    () => previewRevaluation(entity.id, asOf, typed),
    `${entity.id}|reval|${asOf}|${JSON.stringify(typed)}`,
  );
  const history = useAsync(() => listRevaluations(entity.id), `${entity.id}|revals`);
  useEffect(() => setRates({}), [asOf]);
  const p = preview.data;
  const currencies = p ? [...new Set([...Object.keys(p.rates), ...p.missingRates])] : [];

  async function run() {
    setBusy(true);
    setErrors([]);
    try {
      await runRevaluation(entity.id, asOf, typed);
      preview.reload();
      history.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Currency Adjustments"
        subtitle="At the month end, open foreign invoices and bills are restated at that day's rate. The difference is an unrealised gain or loss, reversed on the 1st; the real one is posted when they are paid."
        actions={
          p && !p.existing && p.lines.some((l) => l.gainPaise !== 0) && !p.missingRates.length ? (
            <button type="button" className="primary" disabled={busy} onClick={run}>
              Post the adjustment
            </button>
          ) : undefined
        }
      />
      <div className="filters">
        <label>
          Month end
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </label>
        {currencies.map((c) => (
          <label key={c}>
            ₹ per 1 {c}
            <input
              className="num"
              inputMode="decimal"
              value={rates[c] ?? (p?.rates[c] ? shortRate(p.rates[c]) : '')}
              placeholder="Rate"
              onChange={(e) => setRates({ ...rates, [c]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <ErrorList errors={[...preview.errors, ...history.errors, ...errors]} />
      {p?.missingRates.length ? (
        <p className="notice warning">
          No {p.missingRates.join(', ')} rate on {formatDate(asOf)}: type it above, or add it in{' '}
          <Link to="/accounting/fx/rates">Exchange Rates</Link>.
        </p>
      ) : null}
      {p?.existing && (
        <p className="notice">
          Already adjusted on {formatDate(asOf)} (
          <Link to={`/accounting/journals/${p.existing.journalId}`}>journal</Link>). Undo it below
          to post again.
        </p>
      )}
      {preview.loading && !p ? (
        <Loading />
      ) : !p?.lines.length ? (
        <EmptyState title={`No open foreign invoices or bills on ${formatDate(asOf)}`} />
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Party</th>
                  <th className="num">Open</th>
                  <th className="num">Its rate</th>
                  <th className="num">Carried</th>
                  <th className="num">At {formatDate(asOf)}</th>
                  <th className="num">Gain / loss</th>
                </tr>
              </thead>
              <tbody>
                {p.lines.map((l) => (
                  <tr key={l.docId}>
                    <td>
                      <Link
                        to={`/accounting/${l.docKind === 'invoice' ? 'invoices' : 'bills'}/${l.docId}`}
                      >
                        {l.docKind === 'invoice' ? 'Invoice' : 'Bill'} {l.docNo}
                      </Link>
                    </td>
                    <td>{l.partyName}</td>
                    <td className="num">{formatFc(l.currency, l.fcBalancePaise)}</td>
                    <td className="num">{shortRate(l.documentRate)}</td>
                    <td className="num">{formatInr(l.carriedPaise)}</td>
                    <td className="num">{formatInr(l.revaluedPaise)}</td>
                    <td className={`num ${l.gainPaise >= 0 ? 'gain' : 'loss'}`}>
                      {formatInr(l.gainPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6}>Net {p.gainPaise >= 0 ? 'gain' : 'loss'}</td>
                  <td className={`num ${p.gainPaise >= 0 ? 'gain' : 'loss'}`}>
                    {formatInr(p.gainPaise)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
      <section className="card flush">
        <h3 className="pad">Adjustments posted</h3>
        {!history.data?.length ? (
          <EmptyState title="None yet" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Month end</th>
                  <th>Rates</th>
                  <th className="num">Gain / loss</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.data.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{formatDate(r.asOf)}</td>
                    <td className="small">
                      {Object.entries(r.rates)
                        .map(([c, v]) => `${c} ${shortRate(v)}`)
                        .join(' · ')}
                    </td>
                    <td className={`num ${r.differencePaise >= 0 ? 'gain' : 'loss'}`}>
                      {formatInr(r.differencePaise)}
                    </td>
                    <td>
                      {r.status === 'posted' ? (
                        <Badge tone="success">Posted</Badge>
                      ) : (
                        <Badge>Undone</Badge>
                      )}
                      {r.undoneReason && <div className="small muted">{r.undoneReason}</div>}
                    </td>
                    <td className="row-actions stack">
                      {r.journalId && (
                        <Link to={`/accounting/journals/${r.journalId}`}>Journal</Link>
                      )}
                      {r.status === 'posted' && (
                        <button type="button" className="link danger" onClick={() => setUndoing(r)}>
                          Undo
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {undoing && (
        <ReasonModal
          title={`Undo the adjustment of ${formatDate(undoing.asOf)}`}
          label="Why undo it?"
          action={(reason) => undoRevaluation(undoing.id, reason)}
          onClose={() => setUndoing(null)}
          onDone={() => {
            setUndoing(null);
            preview.reload();
            history.reload();
          }}
        />
      )}
    </>
  );
}
