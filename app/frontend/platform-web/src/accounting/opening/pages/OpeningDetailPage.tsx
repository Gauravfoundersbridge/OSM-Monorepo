import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, parseRupees } from '../../../shared/format';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listContacts } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { useChart } from '../../useChart';
import {
  deleteOpening,
  getOpening,
  OpeningView,
  postOpening,
  replaceOpeningLines,
} from '../openingApi';
import { blankOpeningRow, openingInput, OpeningRow, rowsFrom, SOURCE_LABELS } from '../openingForm';

const DOC_TYPES = ['accounts_receivable', 'accounts_payable'];

/** One opening-balance batch: a draft to check and post, or the posted record. */
export function OpeningDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getOpening(id), `opening|${id}`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return <Batch view={data.data} onChange={data.setData} />;
}

function Batch({
  view,
  onChange,
}: {
  view: OpeningView;
  onChange: (v: OpeningView) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const chart = useChart(entity.id);
  const contacts = useAsync(
    () => listContacts(entity.id, { pageSize: 500 }),
    `${entity.id}|contacts-all`,
  );
  const [rows, setRows] = useState<OpeningRow[]>(() => rowsFrom(view.lines));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const draft = view.status === 'draft';
  useEffect(() => setRows(rowsFrom(view.lines)), [view.lines]);
  const built = useMemo(() => openingInput(rows), [rows]);
  const accounts = (chart.data?.accounts ?? []).filter((a) => a.isActive);
  const typeOf = (id: string) => accounts.find((a) => a.id === id)?.accountType ?? '';
  const changed =
    JSON.stringify(built.lines) !== JSON.stringify(openingInput(rowsFrom(view.lines)).lines);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setErrors([]);
    try {
      await work();
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    act(async () => {
      if (built.problems.length) throw new Error(built.problems.join('\n'));
      onChange(await replaceOpeningLines(view.id, built.lines));
    });
  const post = () =>
    act(async () => {
      if (changed) onChange(await replaceOpeningLines(view.id, built.lines));
      onChange(await postOpening(view.id));
    });
  const set = (key: number, change: Partial<OpeningRow>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const difference = built.debitPaise - built.creditPaise;

  return (
    <>
      <PageHeader
        title={view.kind === 'opening' ? 'Opening balances' : 'Opening balance correction'}
        subtitle={`On ${formatDate(view.asOf)} · ${SOURCE_LABELS[view.source]}${view.fileName ? ` · ${view.fileName}` : ''}`}
        actions={
          <>
            <Link className="button" to="/accounting/opening-balances">
              All batches
            </Link>
            {draft && (
              <>
                <button
                  type="button"
                  className="link danger"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await deleteOpening(view.id);
                      navigate('/accounting/opening-balances');
                    })
                  }
                >
                  Delete draft
                </button>
                <button type="button" disabled={busy || !changed} onClick={save}>
                  Save draft
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={
                    busy || built.problems.length > 0 || difference !== 0 || !built.lines.length
                  }
                  onClick={post}
                >
                  Post
                </button>
              </>
            )}
            {view.journalId && (
              <Link className="button" to={`/accounting/journals/${view.journalId}`}>
                Journal
              </Link>
            )}
          </>
        }
      />
      <ErrorList errors={[...errors, ...chart.errors, ...contacts.errors]} />
      {draft && view.preview && !changed && view.preview.problems.length > 0 && (
        <div className="notice warning">
          <strong>Fix before posting:</strong>
          <ul>
            {view.preview.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {draft && view.preview && !changed && !view.preview.problems.length && (
        <p className="notice">
          Ready to post: {view.preview.plainLines} account balance
          {view.preview.plainLines === 1 ? '' : 's'}
          {view.preview.newDocuments
            ? ` and ${view.preview.newDocuments} open bills (they become invoices and bills)`
            : ''}
          .
          {view.kind === 'correction' &&
            ' Only the difference from what is already posted is posted.'}
        </p>
      )}
      {draft && changed && (
        <p className="notice">Unsaved changes: save the draft to check it again.</p>
      )}
      <div className="cards">
        <div className="card stat">
          <span className="muted">Debits</span>
          <strong>{formatInr(built.debitPaise)}</strong>
        </div>
        <div className="card stat">
          <span className="muted">Credits</span>
          <strong>{formatInr(built.creditPaise)}</strong>
        </div>
        <div className="card stat">
          <span className="muted">Difference</span>
          <strong className={difference ? 'loss' : undefined}>
            {formatInr(Math.abs(difference))}
          </strong>
        </div>
        <div className="card stat">
          <span className="muted">Status</span>
          <strong>
            {draft ? (
              <Badge tone="warning">Draft</Badge>
            ) : (
              <Badge tone="success">Posted {formatDate(view.postedAt)}</Badge>
            )}
          </strong>
        </div>
      </div>
      <div className="card flush">
        <div className="table-wrap">
          <table className="lines-editor">
            <thead>
              <tr>
                <th>Account</th>
                <th className="num">Debit ₹</th>
                <th className="num">Credit ₹</th>
                <th>Customer or vendor</th>
                <th>Bill no.</th>
                <th>Bill date</th>
                <th>Due</th>
                {draft && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) =>
                draft ? (
                  <tr key={r.key}>
                    <td>
                      <select
                        aria-label="Account"
                        value={r.accountId}
                        onChange={(e) => set(r.key, { accountId: e.target.value })}
                      >
                        <option value="">Choose…</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} {a.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label="Debit"
                        className="num"
                        inputMode="decimal"
                        value={r.debit}
                        onChange={(e) => set(r.key, { debit: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        aria-label="Credit"
                        className="num"
                        inputMode="decimal"
                        value={r.credit}
                        onChange={(e) => set(r.key, { credit: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        aria-label="Customer or vendor"
                        value={r.partyId}
                        onChange={(e) => set(r.key, { partyId: e.target.value })}
                      >
                        <option value="">—</option>
                        {(contacts.data?.items ?? []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.displayName}
                          </option>
                        ))}
                      </select>
                    </td>
                    {DOC_TYPES.includes(typeOf(r.accountId)) ? (
                      <>
                        <td>
                          <input
                            aria-label="Bill number"
                            value={r.docNo}
                            placeholder="Auto"
                            onChange={(e) => set(r.key, { docNo: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            aria-label="Bill date"
                            type="date"
                            value={r.docDate}
                            onChange={(e) => set(r.key, { docDate: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            aria-label="Due date"
                            type="date"
                            value={r.dueDate}
                            onChange={(e) => set(r.key, { dueDate: e.target.value })}
                          />
                        </td>
                      </>
                    ) : (
                      <td colSpan={3} className="small muted">
                        {r.accountId ? '' : ''}
                      </td>
                    )}
                    <td className="row-actions">
                      <button
                        type="button"
                        className="link"
                        onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ) : (
                  <tr key={r.key}>
                    <td>
                      {accounts.find((a) => a.id === r.accountId)?.name ??
                        view.lines.find((l) => l.accountId === r.accountId)?.accountName}
                    </td>
                    <td className="num">{r.debit ? formatInr(parseRupees(r.debit) ?? 0) : ''}</td>
                    <td className="num">{r.credit ? formatInr(parseRupees(r.credit) ?? 0) : ''}</td>
                    <td>
                      {(contacts.data?.items ?? []).find((c) => c.id === r.partyId)?.displayName ??
                        ''}
                    </td>
                    <td>{r.docNo}</td>
                    <td className="nowrap">{formatDate(r.docDate)}</td>
                    <td className="nowrap">{formatDate(r.dueDate)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
        {draft && (
          <div className="pad">
            <button type="button" onClick={() => setRows((rs) => [...rs, blankOpeningRow()])}>
              Add a line
            </button>
          </div>
        )}
      </div>
      <p className="small muted">
        Accounts receivable and payable need the customer or vendor, one line per open bill; a
        customer's advance goes on Customer advances, a vendor's on Vendor advances. A difference
        you mean to keep goes on Opening balance adjustments (3200).
      </p>
    </>
  );
}
