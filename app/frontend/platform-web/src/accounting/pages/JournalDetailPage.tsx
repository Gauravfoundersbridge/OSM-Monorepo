import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatAmount, formatAmountOrBlank, formatDate } from '../../shared/format';
import { ErrorList, Loading, Modal, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { cloneJournal, deleteJournal, getJournal, postJournal, reverseJournal } from '../api';
import { JournalStatusBadge } from '../components/badges';
import { SOURCE_LABELS } from '../labels';

/** One journal: header, lines with accounts, where it came from, and its actions. */
export function JournalDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const {
    data: journal,
    errors: loadErrors,
    loading,
    setData,
  } = useAsync(() => getJournal(id), id);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [reverseDate, setReverseDate] = useState('');

  async function act<T>(work: () => Promise<T>, after: (value: T) => void) {
    setErrors([]);
    setBusy(true);
    try {
      after(await work());
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !journal) return <Loading what="journal" />;
  if (!journal) return <ErrorList errors={loadErrors} />;

  const sourceLink = journal.reversalOfId ? (
    <Link to={`/accounting/journals/${journal.reversalOfId}`}>reverses an earlier journal</Link>
  ) : journal.sourceKind === 'recurring' && journal.sourceId ? (
    <Link to={`/accounting/recurring/${journal.sourceId}`}>recurring journal</Link>
  ) : journal.eventType ? (
    <span>
      event <code>{journal.eventType}</code>
      {journal.ruleVersion ? ` · rule v${journal.ruleVersion}` : ''}
    </span>
  ) : null;

  return (
    <>
      <PageHeader
        title={
          <>
            {journal.journalNo ?? 'Draft journal'} <JournalStatusBadge journal={journal} />
          </>
        }
        subtitle={`${formatDate(journal.journalDate)} · ${SOURCE_LABELS[journal.sourceKind] ?? journal.sourceKind}${
          journal.referenceNo ? ` · Ref ${journal.referenceNo}` : ''
        }`}
        actions={
          <>
            <Link to="/accounting/journals">All journals</Link>
            {journal.status === 'draft' && (
              <>
                <Link className="button" to={`/accounting/journals/${journal.id}/edit`}>
                  Edit
                </Link>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => act(() => postJournal(journal.id), setData)}
                >
                  Post
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() =>
                    window.confirm('Delete this draft?') &&
                    act(
                      () => deleteJournal(journal.id),
                      () => navigate('/accounting/journals'),
                    )
                  }
                >
                  Delete
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                act(
                  () => cloneJournal(journal.id),
                  (copy) => navigate(`/accounting/journals/${copy.id}/edit`),
                )
              }
            >
              Clone
            </button>
            {journal.status === 'posted' && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setReversing(true)}
              >
                Reverse
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {journal.status === 'reversed' && journal.reversedById && (
        <div className="notice warning">
          This journal was reversed.{' '}
          <Link to={`/accounting/journals/${journal.reversedById}`}>
            Open the reversing journal
          </Link>
        </div>
      )}
      <section className="card">
        {journal.narration && <p className="narration">{journal.narration}</p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Description</th>
                <th className="num">Debits</th>
                <th className="num">Credits</th>
              </tr>
            </thead>
            <tbody>
              {journal.lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    <Link to={`/accounting/reports/general-ledger?accountId=${line.accountId}`}>
                      {line.accountCode} · {line.accountName}
                    </Link>
                    {line.subLedgerId && (
                      <div className="muted small">
                        {line.subLedgerKind}: {line.subLedgerId}
                      </div>
                    )}
                  </td>
                  <td>{line.description}</td>
                  <td className="num">{formatAmountOrBlank(line.debitPaise)}</td>
                  <td className="num">{formatAmountOrBlank(line.creditPaise)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} className="num">
                  Total
                </td>
                <td className="num total">{formatAmount(journal.totalDebitPaise)}</td>
                <td className="num total">{formatAmount(journal.totalCreditPaise)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
      <section className="card details">
        <dl>
          {sourceLink && (
            <>
              <dt>Source</dt>
              <dd>{sourceLink}</dd>
            </>
          )}
          {journal.reversalReason && (
            <>
              <dt>Reversal reason</dt>
              <dd>{journal.reversalReason}</dd>
            </>
          )}
          {journal.notes && (
            <>
              <dt>Internal notes</dt>
              <dd>{journal.notes}</dd>
            </>
          )}
          <dt>Created by</dt>
          <dd>{journal.createdBy}</dd>
          {journal.postedAt && (
            <>
              <dt>Posted</dt>
              <dd>
                {formatDate(journal.postedAt)} by {journal.postedBy}
              </dd>
            </>
          )}
        </dl>
      </section>
      {reversing && (
        <Modal
          title={`Reverse ${journal.journalNo}`}
          onClose={() => setReversing(false)}
          footer={
            <>
              <button type="button" onClick={() => setReversing(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !reason.trim()}
                onClick={() =>
                  act(
                    () => reverseJournal(journal.id, reason.trim(), reverseDate || undefined),
                    (reversal) => {
                      setReversing(false);
                      navigate(`/accounting/journals/${reversal.id}`);
                    },
                  )
                }
              >
                Reverse journal
              </button>
            </>
          }
        >
          <p className="muted">
            Posted journals are never edited. Reversing posts an opposite entry and marks this one
            as reversed; clone it afterwards if you need a corrected entry.
          </p>
          <ErrorList errors={errors} />
          <div className="stack">
            <label>
              Reason*
              <input value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <label>
              Reversal date (default {formatDate(journal.journalDate)})
              <input
                type="date"
                value={reverseDate}
                onChange={(e) => setReverseDate(e.target.value)}
              />
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}
