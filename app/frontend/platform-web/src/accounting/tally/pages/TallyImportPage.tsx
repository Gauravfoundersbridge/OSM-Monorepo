import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { useChart } from '../../useChart';
import {
  commitTally,
  getTallyImport,
  ImportedLedger,
  LedgerAction,
  MappingInput,
  saveTallyMapping,
  TallyImport,
} from '../tallyApi';

const ACTION_LABELS: Record<LedgerAction, string> = {
  customer: 'Customer',
  vendor: 'Vendor',
  map: 'Use an existing account',
  create: 'Create a new account',
  skip: 'Leave out',
};

const mappingOf = (l: ImportedLedger): MappingInput => ({
  name: l.name,
  action: l.action,
  accountId: l.accountId,
  contactId: l.contactId,
  accountType: l.accountType,
});

/** One uploaded Tally file: check what each ledger becomes, then commit. */
export function TallyImportPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getTallyImport(id), `tally|${id}`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return <Mapping view={data.data} onChange={data.setData} />;
}

function Mapping({
  view,
  onChange,
}: {
  view: TallyImport;
  onChange: (v: TallyImport) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const chart = useChart(entity.id);
  const [rows, setRows] = useState<MappingInput[]>(() => view.ledgers.map(mappingOf));
  const [show, setShow] = useState<'all' | LedgerAction>('all');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(view.ledgers.map(mappingOf)), [view.ledgers]);
  const open = view.status === 'parsed';
  const changed = useMemo(
    () => JSON.stringify(rows) !== JSON.stringify(view.ledgers.map(mappingOf)),
    [rows, view.ledgers],
  );
  const accounts = (chart.data?.accounts ?? []).filter((a) => a.isActive);
  const types = chart.data?.types ?? [];
  const s = view.summary;

  async function act(work: () => Promise<TallyImport>) {
    setBusy(true);
    setErrors([]);
    try {
      onChange(await work());
    } catch (error) {
      setErrors(errorMessages(error));
      window.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }
  const set = (i: number, change: Partial<MappingInput>) =>
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...change } : r)));

  return (
    <>
      <PageHeader
        title={view.companyName ?? 'Tally import'}
        subtitle={`${view.fileName ?? 'Tally file'} · uploaded ${formatDate(view.createdAt)}`}
        actions={
          <>
            <Link className="button" to="/accounting/tally">
              All imports
            </Link>
            {open && (
              <>
                <button
                  type="button"
                  disabled={busy || !changed}
                  onClick={() => act(() => saveTallyMapping(view.id, rows))}
                >
                  Save choices
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => act(() => commitTally(view.id, rows))}
                >
                  Commit
                </button>
              </>
            )}
            {view.openingId && (
              <Link
                className="button primary"
                to={`/accounting/opening-balances/${view.openingId}`}
              >
                Opening balances draft
              </Link>
            )}
          </>
        }
      />
      <ErrorList errors={[...errors, ...chart.errors]} />
      {open ? (
        <p className="notice">
          Commit creates the customers, vendors and new accounts below and fills an{' '}
          <strong>opening balances draft</strong> with the Tally closing balances. Nothing is posted
          until you check that draft and press Post there.
        </p>
      ) : (
        <p className="notice">
          Committed {formatDate(view.committedAt)}. Open the opening balances draft to check and
          post the balances.
        </p>
      )}
      {s.problems.length > 0 && (
        <div className="notice warning">
          <ul>
            {s.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="cards">
        <div className="card stat">
          <span className="muted">Ledgers</span>
          <strong>{s.ledgers}</strong>
        </div>
        <div className="card stat">
          <span className="muted">Customers / vendors</span>
          <strong>
            {s.customers} / {s.vendors}
          </strong>
        </div>
        <div className="card stat">
          <span className="muted">Open bills</span>
          <strong>{s.bills}</strong>
        </div>
        <div className="card stat">
          <span className="muted">Debits − credits</span>
          <strong className={s.differencePaise ? 'loss' : undefined}>
            {formatInr(s.differencePaise)}
          </strong>
        </div>
      </div>
      {changed && <p className="notice">Unsaved changes: the totals above update when you save.</p>}
      <div className="filters">
        <label>
          Show
          <select value={show} onChange={(e) => setShow(e.target.value as 'all' | LedgerAction)}>
            <option value="all">All ledgers</option>
            {(Object.keys(ACTION_LABELS) as LedgerAction[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="card flush">
        <div className="table-wrap">
          <table className="mapping">
            <thead>
              <tr>
                <th>Tally ledger</th>
                <th>Tally group</th>
                <th className="num">Closing balance</th>
                <th>Becomes</th>
                <th>Account</th>
              </tr>
            </thead>
            <tbody>
              {view.ledgers.map((l, i) => {
                const r = rows[i];
                if (!r || (show !== 'all' && r.action !== show)) return null;
                return (
                  <tr key={l.name}>
                    <td>
                      {l.name}
                      {l.gstin && <div className="small muted">{l.gstin}</div>}
                      {l.bills.length > 0 && (
                        <div className="small muted">{l.bills.length} open bills</div>
                      )}
                      {l.result && <div className="small">{l.result}</div>}
                    </td>
                    <td className="small">{l.parent}</td>
                    <td className="num nowrap">
                      {l.openingPaise === 0
                        ? '—'
                        : `${formatInr(Math.abs(l.openingPaise))} ${l.openingPaise > 0 ? 'Dr' : 'Cr'}`}
                    </td>
                    <td>
                      {open ? (
                        <select
                          aria-label={`What ${l.name} becomes`}
                          value={r.action}
                          onChange={(e) => set(i, { action: e.target.value as LedgerAction })}
                        >
                          {(Object.keys(ACTION_LABELS) as LedgerAction[]).map((a) => (
                            <option key={a} value={a}>
                              {ACTION_LABELS[a]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        ACTION_LABELS[r.action]
                      )}
                    </td>
                    <td>
                      {r.action === 'map' &&
                        (open ? (
                          <select
                            aria-label={`Account for ${l.name}`}
                            value={r.accountId ?? ''}
                            onChange={(e) => set(i, { accountId: e.target.value || null })}
                          >
                            <option value="">Choose…</option>
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.code} {a.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          accounts.find((a) => a.id === r.accountId)?.name
                        ))}
                      {r.action === 'create' &&
                        (open ? (
                          <select
                            aria-label={`Account type for ${l.name}`}
                            value={r.accountType ?? ''}
                            onChange={(e) => set(i, { accountType: e.target.value || null })}
                          >
                            <option value="">Choose the type…</option>
                            {types.map((t) => (
                              <option key={t.value} value={t.value}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          types.find((t) => t.value === r.accountType)?.label
                        ))}
                      {(r.action === 'customer' || r.action === 'vendor') && (
                        <span className="small muted">
                          {r.action === 'customer' ? 'Accounts receivable' : 'Accounts payable'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
