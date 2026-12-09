import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatAmount, formatDate } from '../../shared/format';
import { EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { bulkDeleteJournals, bulkPostJournals, listJournals } from '../api';
import { JournalStatusBadge } from '../components/badges';
import { SOURCE_LABELS } from '../labels';
import { useEntity } from '../entityContext';
import { BulkResult, JournalStatus } from '../types';

type Tab = 'all' | JournalStatus;
const PAGE_SIZE = 50;

/** Zoho "Manual Journals" list: status tabs, search, dates, bulk post and delete. */
export function JournalsPage(): JSX.Element {
  const { entity } = useEntity();
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [results, setResults] = useState<BulkResult[] | null>(null);

  const filters = { search, from, to, sourceKind: source };
  const list = useAsync(
    () =>
      listJournals(entity.id, {
        ...filters,
        status: tab === 'all' ? undefined : tab,
        page,
        pageSize: PAGE_SIZE,
      }),
    JSON.stringify([entity.id, tab, filters, page]),
  );
  const counts = useAsync(
    async () => {
      const [all, draft, posted, reversed] = await Promise.all(
        (['all', 'draft', 'posted', 'reversed'] as Tab[]).map((s) =>
          listJournals(entity.id, { ...filters, status: s === 'all' ? undefined : s, pageSize: 1 }),
        ),
      );
      return { all: all.total, draft: draft.total, posted: posted.total, reversed: reversed.total };
    },
    JSON.stringify([entity.id, filters, list.data?.total]),
  );

  const items = list.data?.items ?? [];
  const drafts = items.filter((j) => j.status === 'draft');
  const chosen = [...selected].filter((id) => drafts.some((d) => d.id === id));

  const changeFilter = (apply: () => void) => {
    apply();
    setPage(1);
    setSelected(new Set());
  };

  async function bulk(action: 'post' | 'delete') {
    if (action === 'delete' && !window.confirm(`Delete ${chosen.length} draft journal(s)?`)) return;
    setErrors([]);
    try {
      const outcome =
        action === 'post' ? await bulkPostJournals(chosen) : await bulkDeleteJournals(chosen);
      setResults(outcome);
      setSelected(new Set());
      list.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <PageHeader
        title="Manual Journals"
        actions={
          <Link className="button primary" to="/accounting/journals/new">
            + New journal
          </Link>
        }
      />
      <ErrorList errors={[...list.errors, ...errors]} />
      {results && <BulkSummary results={results} onClose={() => setResults(null)} />}
      <Tabs<Tab>
        value={tab}
        onChange={(value) => changeFilter(() => setTab(value))}
        items={[
          { value: 'all', label: 'All', count: counts.data?.all },
          { value: 'draft', label: 'Draft', count: counts.data?.draft },
          { value: 'posted', label: 'Posted', count: counts.data?.posted },
          { value: 'reversed', label: 'Reversed', count: counts.data?.reversed },
        ]}
      />
      <div className="filters">
        <input
          type="search"
          aria-label="Search journals"
          placeholder="Journal#, reference# or notes"
          value={search}
          onChange={(e) => changeFilter(() => setSearch(e.target.value))}
        />
        <label className="inline">
          From{' '}
          <input
            type="date"
            value={from}
            onChange={(e) => changeFilter(() => setFrom(e.target.value))}
          />
        </label>
        <label className="inline">
          To{' '}
          <input
            type="date"
            value={to}
            onChange={(e) => changeFilter(() => setTo(e.target.value))}
          />
        </label>
        <select
          aria-label="Source"
          value={source}
          onChange={(e) => changeFilter(() => setSource(e.target.value))}
        >
          <option value="">All sources</option>
          {Object.entries(SOURCE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {chosen.length > 0 && (
          <span className="bulk">
            {chosen.length} selected
            <button type="button" className="primary" onClick={() => bulk('post')}>
              Post
            </button>
            <button type="button" className="danger" onClick={() => bulk('delete')}>
              Delete
            </button>
          </span>
        )}
      </div>
      <section className="card flush">
        {list.loading && !list.data && <Loading what="journals" />}
        {list.data && items.length === 0 && (
          <EmptyState title="No journals here yet">
            <Link to="/accounting/journals/new">Record your first manual journal</Link>
          </EmptyState>
        )}
        {items.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 28 }}>
                    <input
                      type="checkbox"
                      aria-label="Select all drafts"
                      checked={drafts.length > 0 && chosen.length === drafts.length}
                      disabled={drafts.length === 0}
                      onChange={(e) =>
                        setSelected(new Set(e.target.checked ? drafts.map((d) => d.id) : []))
                      }
                    />
                  </th>
                  <th>Date</th>
                  <th>Journal#</th>
                  <th>Reference#</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th>Source</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {items.map((journal) => (
                  <tr key={journal.id}>
                    <td>
                      {journal.status === 'draft' && (
                        <input
                          type="checkbox"
                          aria-label={`Select draft of ${formatDate(journal.journalDate)}`}
                          checked={selected.has(journal.id)}
                          onChange={() => toggle(journal.id)}
                        />
                      )}
                    </td>
                    <td>{formatDate(journal.journalDate)}</td>
                    <td>
                      <Link to={`/accounting/journals/${journal.id}`}>
                        {journal.journalNo ?? 'Draft'}
                      </Link>
                    </td>
                    <td>{journal.referenceNo}</td>
                    <td>
                      <JournalStatusBadge journal={journal} />
                    </td>
                    <td className="clip">{journal.narration}</td>
                    <td className="muted">
                      {SOURCE_LABELS[journal.sourceKind] ?? journal.sourceKind}
                    </td>
                    <td className="num">{formatAmount(journal.totalDebitPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && (
          <Pager page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} />
        )}
      </section>
    </>
  );
}

function BulkSummary({
  results,
  onClose,
}: {
  results: BulkResult[];
  onClose: () => void;
}): JSX.Element {
  const failed = results.filter((r) => !r.ok);
  return (
    <div className={failed.length ? 'notice warning' : 'notice'}>
      <strong>
        {results.length - failed.length} done{failed.length ? `, ${failed.length} failed` : ''}.
      </strong>
      {failed.length > 0 && (
        <ul>
          {failed.map((r) => (
            <li key={r.id}>{r.error}</li>
          ))}
        </ul>
      )}
      <button type="button" className="link" onClick={onClose}>
        Dismiss
      </button>
    </div>
  );
}
