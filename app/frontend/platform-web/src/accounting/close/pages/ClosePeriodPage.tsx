import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import {
  Checklist,
  ChecklistItem,
  getChecklist,
  ItemStatus,
  lockPeriod,
  reopenPeriod,
  softClose,
  updateItem,
} from '../closeApi';
import { itemState, PERIOD_STATUS } from '../closeForm';

/**
 * One month's close checklist (Spec 3 §8.3). Books checks most items itself; the rest are
 * ticked with an owner and a note. Soft close when all are done, then lock; reopen with a reason.
 */
export function ClosePeriodPage(): JSX.Element {
  const { periodId = '' } = useParams();
  const data = useAsync(() => getChecklist(periodId), `close|${periodId}`);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [reopening, setReopening] = useState(false);
  const v = data.data;

  async function act(work: () => Promise<Checklist>) {
    setBusy(true);
    setErrors([]);
    try {
      data.setData(await work());
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }

  if (data.loading && !v) return <Loading />;
  if (!v) return <ErrorList errors={data.errors} />;
  const locked = v.period.status === 'locked';
  const pct = Math.round((v.doneCount / v.total) * 100);
  return (
    <>
      <PageHeader
        title={`Close ${v.period.name}`}
        subtitle={`${formatDate(v.period.periodStart)} to ${formatDate(v.period.periodEnd)}`}
        actions={
          <>
            <Link className="button" to="/accounting/close">
              All months
            </Link>
            {v.period.status === 'open' && (
              <button
                type="button"
                className="primary"
                disabled={busy || v.blockers.length > 0}
                title={v.blockers.length ? 'Finish the checklist first' : undefined}
                onClick={() => act(() => softClose(periodId))}
              >
                Soft close
              </button>
            )}
            {v.period.status === 'soft_closed' && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => act(() => lockPeriod(periodId))}
              >
                Lock the month
              </button>
            )}
            {v.period.status !== 'open' && (
              <button type="button" disabled={busy} onClick={() => setReopening(true)}>
                Reopen
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={[...data.errors, ...errors]} />
      <div className="cards">
        <div className="card stat">
          <span className="muted">Status</span>
          <strong>
            <Badge tone={PERIOD_STATUS[v.period.status].tone}>
              {PERIOD_STATUS[v.period.status].label}
            </Badge>
          </strong>
        </div>
        <div className="card stat">
          <span className="muted">Done</span>
          <strong>
            {v.doneCount} of {v.total}
          </strong>
          <div className="progress" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>
      {v.period.status === 'open' && v.blockers.length > 0 && (
        <div className="notice warning">
          <strong>Before the soft close:</strong>
          <ul>
            {v.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      {v.period.status === 'soft_closed' && (
        <p className="notice">
          Soft-closed: manual entries into {v.period.name} are refused; automatic postings still
          arrive, flagged late. Lock the month when the review is over.
        </p>
      )}
      {locked && (
        <p className="notice">
          Locked: nothing posts into {v.period.name}. Reopen with a reason to change it.
        </p>
      )}
      <div className="card flush">
        <div className="table-wrap">
          <table className="checklist">
            <thead>
              <tr>
                <th>Item</th>
                <th>What Books found</th>
                <th>State</th>
                <th>Owner</th>
                <th>Note</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {v.items.map((item) => (
                <ItemRow
                  key={item.key}
                  item={item}
                  locked={locked}
                  busy={busy}
                  onChange={(change) => act(() => updateItem(periodId, item.key, change))}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {reopening && (
        <ReopenModal
          name={v.period.name}
          onClose={() => setReopening(false)}
          onReopen={(reason) => {
            setReopening(false);
            void act(() => reopenPeriod(periodId, reason));
          }}
        />
      )}
    </>
  );
}

function ItemRow({
  item,
  locked,
  busy,
  onChange,
}: {
  item: ChecklistItem;
  locked: boolean;
  busy: boolean;
  onChange: (change: { status?: ItemStatus; owner?: string | null; note?: string | null }) => void;
}): JSX.Element {
  const state = itemState(item);
  const [owner, setOwner] = useState(item.owner ?? '');
  const [note, setNote] = useState(item.note ?? '');
  const autoClean = item.kind === 'auto' && item.evaluation.state === 'ok';
  const canTick = !locked && !item.blocking && !autoClean;
  return (
    <tr>
      <td>
        <div className="item-title">{item.title}</div>
        <div className="small muted">{item.help}</div>
      </td>
      <td className="small">
        {item.evaluation.state === 'manual' ? (
          <span className="muted">Checked by a person</span>
        ) : (
          <>
            {item.evaluation.detail}
            {item.evaluation.amountPaise
              ? ` · ${formatInr(Math.abs(item.evaluation.amountPaise))}`
              : ''}
          </>
        )}
        {item.link && item.evaluation.state === 'attention' && (
          <div>
            <Link to={item.link}>Open</Link>
          </div>
        )}
      </td>
      <td className="nowrap">
        <Badge tone={state.tone}>{state.label}</Badge>
        {item.doneBy && item.status !== 'open' && (
          <div className="small muted">by {item.doneBy}</div>
        )}
      </td>
      <td>
        <input
          aria-label={`Owner of ${item.title}`}
          value={owner}
          disabled={locked}
          placeholder="Who"
          onChange={(e) => setOwner(e.target.value)}
          onBlur={() => owner !== (item.owner ?? '') && onChange({ owner })}
        />
      </td>
      <td>
        <input
          aria-label={`Note on ${item.title}`}
          value={note}
          disabled={locked}
          placeholder={item.key === 'pnl_reviewed' ? 'What you checked (needed)' : 'Note'}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== (item.note ?? '') && onChange({ note })}
        />
      </td>
      <td className="row-actions stack">
        {canTick && item.status === 'open' && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => onChange({ status: 'done', note })}
            >
              {item.kind === 'auto' ? 'Mark reviewed' : 'Mark done'}
            </button>
            {item.kind === 'manual' && (
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() => onChange({ status: 'not_applicable' })}
              >
                Not applicable
              </button>
            )}
          </>
        )}
        {!locked && item.status !== 'open' && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => onChange({ status: 'open' })}
          >
            Undo
          </button>
        )}
      </td>
    </tr>
  );
}

function ReopenModal({
  name,
  onClose,
  onReopen,
}: {
  name: string;
  onClose: () => void;
  onReopen: (reason: string) => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  return (
    <Modal
      title={`Reopen ${name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Keep it closed
          </button>
          <button
            type="button"
            className="primary"
            disabled={!reason.trim()}
            onClick={() => onReopen(reason.trim())}
          >
            Reopen
          </button>
        </>
      }
    >
      <label>
        Why reopen it?
        <input
          value={reason}
          autoFocus
          onChange={(e) => setReason(e.target.value)}
          placeholder="Late vendor bill"
        />
      </label>
      <p className="small muted">The reason is kept in the period's history.</p>
    </Modal>
  );
}
