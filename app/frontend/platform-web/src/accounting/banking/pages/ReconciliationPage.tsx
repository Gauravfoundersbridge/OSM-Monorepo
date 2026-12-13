import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { ReasonModal } from '../../receivables/components/ReceivableParts';
import {
  completeReconciliation,
  deleteReconciliation,
  getReconciliation,
  undoReconciliation,
  updateReconciliation,
} from '../bankingApi';
import { liveSummary, parseSignedRupees, signedToInput } from '../bankingForm';
import { ReconciliationView } from '../bankingTypes';

/**
 * One reconciliation (Zoho "Reconcile account"): tick the book entries the statement shows
 * until the difference is zero, then complete. A completed one is the reconciliation report.
 */
export function ReconciliationPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getReconciliation(id), `recon|${id}`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return (
    <Recon key={`${data.data.id}|${data.data.status}`} recon={data.data} onChange={data.setData} />
  );
}

function Recon({
  recon,
  onChange,
}: {
  recon: ReconciliationView;
  onChange: (r: ReconciliationView) => void;
}): JSX.Element {
  const navigate = useNavigate();
  const draft = recon.status === 'draft';
  const sign = recon.isCard ? -1 : 1;
  const [ticked, setTicked] = useState<Set<string>>(
    () => new Set(recon.entries.filter((e) => e.ticked).map((e) => e.journalLineId)),
  );
  const [closing, setClosing] = useState(signedToInput(recon.statementClosingAsShownPaise));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(true);
  const [undoing, setUndoing] = useState(false);

  const closingShown = parseSignedRupees(closing);
  const statementBank = closingShown === null ? recon.statementClosingPaise : sign * closingShown;
  const summary = useMemo(
    () =>
      draft
        ? liveSummary(recon.summary.openingPaise, recon.entries, ticked, statementBank)
        : recon.summary,
    [draft, recon, ticked, statementBank],
  );
  const zero = summary.differencePaise === 0;

  const toggle = (id: string, on: boolean) => {
    setSaved(false);
    setTicked((t) => {
      const n = new Set(t);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  };

  async function act(work: () => Promise<ReconciliationView | void>, after?: () => void) {
    setBusy(true);
    setErrors([]);
    try {
      const result = await work();
      if (result) onChange(result);
      setSaved(true);
      after?.();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    updateReconciliation(recon.id, {
      ticked: [...ticked],
      statementClosingPaise: closingShown ?? undefined,
    });

  const money = (paise: number) => formatInr(sign * paise);
  return (
    <>
      <PageHeader
        title={
          <>
            Reconcile {recon.bankAccountName}{' '}
            {draft ? (
              <Badge tone="warning">In progress</Badge>
            ) : recon.status === 'completed' ? (
              <Badge tone="success">Completed</Badge>
            ) : (
              <Badge>Undone</Badge>
            )}
          </>
        }
        subtitle={`${formatDate(recon.periodStart)} – ${formatDate(recon.periodEnd)}`}
        actions={
          <>
            <Link className="button" to={`/accounting/banking/${recon.bankAccountId}/reconcile`}>
              Back
            </Link>
            {draft && (
              <>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() =>
                    act(
                      () => deleteReconciliation(recon.id),
                      () => navigate(`/accounting/banking/${recon.bankAccountId}/reconcile`),
                    )
                  }
                >
                  Delete
                </button>
                <button type="button" disabled={busy || saved} onClick={() => act(save)}>
                  Save for later
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !zero}
                  title={zero ? '' : 'The difference must be zero'}
                  onClick={() =>
                    act(async () => {
                      if (!saved) await save();
                      return completeReconciliation(recon.id);
                    })
                  }
                >
                  Complete reconciliation
                </button>
              </>
            )}
            {recon.status === 'completed' && (
              <>
                <button type="button" onClick={() => window.print()}>
                  Print report
                </button>
                <button type="button" className="danger" onClick={() => setUndoing(true)}>
                  Undo
                </button>
              </>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {recon.status === 'undone' && (
        <p className="notice warning">
          Undone on {formatDate(recon.undoneAt)} by {recon.undoneBy}: {recon.undoReason}
        </p>
      )}
      {draft && recon.uncategorisedLines > 0 && (
        <p className="notice warning">
          {recon.uncategorisedLines} statement line(s) in this period are still uncategorised. Their
          money is in the bank&apos;s balance but not in the books yet —{' '}
          <Link to={`/accounting/banking/${recon.bankAccountId}`}>deal with them first</Link>.
        </p>
      )}
      <div className="cards">
        <div className="card stat">
          <span className="muted">Statement closing balance{recon.isCard ? ' (owed)' : ''}</span>
          {draft ? (
            <input
              className="num"
              aria-label="Statement closing balance"
              value={closing}
              onChange={(e) => {
                setSaved(false);
                setClosing(e.target.value);
              }}
            />
          ) : (
            <strong>{money(recon.statementClosingPaise)}</strong>
          )}
        </div>
        <div className="card stat">
          <span className="muted">Cleared balance</span>
          <strong>{money(summary.clearedPaise)}</strong>
          <span className="small muted">
            Last reconciled {money(summary.openingPaise)} + ticked entries
          </span>
        </div>
        <div className={`card stat${zero ? '' : ' attention'}`}>
          <span className="muted">Difference</span>
          <strong className={zero ? 'ok' : 'off'}>{money(summary.differencePaise)}</strong>
          <span className="small muted">
            {zero ? 'Ready to complete' : 'Must be zero to complete'}
          </span>
        </div>
        <div className="card stat">
          <span className="muted">Balance in the books on {formatDate(recon.periodEnd)}</span>
          <strong>{money(summary.booksClosingPaise)}</strong>
          <span className="small muted">
            Not yet in the bank: in {formatInr(summary.unclearedInPaise)}, out{' '}
            {formatInr(summary.unclearedOutPaise)}
          </span>
        </div>
      </div>

      <section className="card flush">
        <div className="section-head pad">
          <h3>{draft ? 'Tick what the statement shows' : 'Entries reconciled'}</h3>
          {draft && (
            <span>
              <button
                type="button"
                className="link"
                onClick={() => {
                  setSaved(false);
                  setTicked(new Set(recon.entries.map((e) => e.journalLineId)));
                }}
              >
                Tick all
              </button>{' '}
              ·{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setSaved(false);
                  setTicked(new Set());
                }}
              >
                Untick all
              </button>
            </span>
          )}
        </div>
        {!recon.entries.length ? (
          <p className="pad muted">No book entries on this account in the period.</p>
        ) : (
          <table>
            <thead>
              <tr>
                {draft && <th>In statement</th>}
                <th>Date</th>
                <th>Entry</th>
                <th>Statement line</th>
                <th className="num">Money in</th>
                <th className="num">Money out</th>
              </tr>
            </thead>
            <tbody>
              {recon.entries.map((e) => (
                <tr key={e.journalLineId}>
                  {draft && (
                    <td className="center">
                      <input
                        type="checkbox"
                        aria-label={`In statement: ${e.label}`}
                        checked={ticked.has(e.journalLineId)}
                        onChange={(ev) => toggle(e.journalLineId, ev.target.checked)}
                      />
                    </td>
                  )}
                  <td>{formatDate(e.date)}</td>
                  <td>
                    <Link to={`/accounting/journals/${e.journalId}`}>
                      {e.journalNo ?? 'Journal'}
                    </Link>{' '}
                    <span className="small muted">
                      {e.label.replace(e.journalNo ?? '', '').replace(/^ — /, '')}
                    </span>
                  </td>
                  <td className="small">
                    {e.bankLine ? (
                      `${formatDate(e.bankLine.txnDate)} · ${e.bankLine.narration}`
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="num">{e.amountPaise > 0 ? formatInr(e.amountPaise) : ''}</td>
                  <td className="num">{e.amountPaise < 0 ? formatInr(-e.amountPaise) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {undoing && (
        <ReasonModal
          title="Undo this reconciliation"
          action="Undo reconciliation"
          onClose={() => setUndoing(false)}
          onSubmit={(reason) =>
            undoReconciliation(recon.id, reason).then((r) => {
              setUndoing(false);
              onChange(r);
            })
          }
        >
          <p>
            Its entries and statement lines are unlocked again. Only the latest completed
            reconciliation of an account can be undone.
          </p>
        </ReasonModal>
      )}
    </>
  );
}
