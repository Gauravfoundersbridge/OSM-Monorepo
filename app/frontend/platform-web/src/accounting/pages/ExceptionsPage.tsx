import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatDate } from '../../shared/format';
import {
  Badge,
  EmptyState,
  ErrorList,
  Loading,
  Modal,
  PageHeader,
  Pager,
  Tabs,
} from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { ignoreException, listExceptions, listRules, replayException } from '../api';
import { useEntity } from '../entityContext';
import { EXCEPTION_REASONS } from '../labels';
import { PostingException } from '../types';

type Tab = 'open' | 'resolved' | 'ignored' | 'rules';

/**
 * Events from Orders, Warehouse and Reconciliation that could not be posted. Nothing is
 * pushed into a suspense account: fix the cause (account, rule, period) and replay.
 */
export function ExceptionsPage(): JSX.Element {
  const { entity } = useEntity();
  const [tab, setTab] = useState<Tab>('open');
  const [page, setPage] = useState(1);
  const list = useAsync(
    () =>
      tab === 'rules'
        ? Promise.resolve(null)
        : listExceptions({ status: tab, entityId: entity.id, page }),
    `${entity.id}:${tab}:${page}`,
  );
  const rules = useAsync(
    () => (tab === 'rules' ? listRules(entity.id) : Promise.resolve(null)),
    `${entity.id}:${tab}`,
  );
  const [acting, setActing] = useState<{
    item: PostingException;
    action: 'replay' | 'ignore';
  } | null>(null);
  const [value, setValue] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState('');

  async function confirm() {
    if (!acting) return;
    setErrors([]);
    try {
      if (acting.action === 'replay') {
        const result = await replayException(acting.item.id, value || undefined);
        setMessage(
          result.outcome === 'posted'
            ? 'Posted.'
            : `Still not posted: ${EXCEPTION_REASONS[result.reason ?? ''] ?? result.reason}. See the detail.`,
        );
      } else {
        await ignoreException(acting.item.id, value.trim());
        setMessage('Ignored.');
      }
      setActing(null);
      setValue('');
      list.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Posting Exceptions"
        subtitle="Business events the books could not post automatically. Fix the cause, then replay."
      />
      <ErrorList errors={[...list.errors, ...rules.errors]} />
      {message && (
        <div className="notice">
          {message}{' '}
          <button type="button" className="link" onClick={() => setMessage('')}>
            Dismiss
          </button>
        </div>
      )}
      <Tabs<Tab>
        value={tab}
        onChange={(t) => {
          setTab(t);
          setPage(1);
        }}
        items={[
          { value: 'open', label: 'Open', count: tab === 'open' ? list.data?.total : undefined },
          { value: 'resolved', label: 'Resolved' },
          { value: 'ignored', label: 'Ignored' },
          { value: 'rules', label: 'Posting rules' },
        ]}
      />
      {tab !== 'rules' && (
        <section className="card flush">
          {list.loading && !list.data && <Loading />}
          {list.data?.items.length === 0 && (
            <EmptyState title={tab === 'open' ? 'Nothing waiting. All events posted.' : 'None'} />
          )}
          {(list.data?.items.length ?? 0) > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Event</th>
                  <th>Reason</th>
                  <th>Detail</th>
                  <th className="num">Attempts</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {list.data?.items.map((item) => (
                  <tr key={item.id}>
                    <td>{formatDate(item.createdAt)}</td>
                    <td>
                      <code>{item.eventType}</code>
                    </td>
                    <td>
                      <Badge tone={item.status === 'open' ? 'danger' : 'neutral'}>
                        {EXCEPTION_REASONS[item.reason] ?? item.reason}
                      </Badge>
                    </td>
                    <td className="small">
                      {item.detail}
                      {item.resolution && <div className="muted">{item.resolution}</div>}
                    </td>
                    <td className="num">{item.attempts}</td>
                    <td className="row-actions">
                      {item.status === 'open' && (
                        <>
                          <button
                            type="button"
                            className="primary"
                            onClick={() => setActing({ item, action: 'replay' })}
                          >
                            Replay
                          </button>
                          <button
                            type="button"
                            onClick={() => setActing({ item, action: 'ignore' })}
                          >
                            Ignore
                          </button>
                        </>
                      )}
                      {item.journalId && (
                        <Link to={`/accounting/journals/${item.journalId}`}>Journal</Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {list.data && (
            <Pager
              page={page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              onPage={setPage}
            />
          )}
        </section>
      )}
      {tab === 'rules' && (
        <section className="card flush">
          <p className="muted pad">
            Read-only for now. Rules turn events into journals; the default rules arrive with module
            interlinking.
          </p>
          {rules.loading && !rules.data && <Loading />}
          {rules.data?.length === 0 && <EmptyState title="No posting rules yet" />}
          {(rules.data?.length ?? 0) > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Rule</th>
                  <th>Version</th>
                  <th>Effective</th>
                  <th>Lines</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rules.data?.map((rule) => (
                  <tr key={rule.id}>
                    <td>
                      <code>{rule.eventType}</code>
                    </td>
                    <td>{rule.name}</td>
                    <td>v{rule.version}</td>
                    <td>
                      {formatDate(rule.effectiveFrom)}
                      {rule.effectiveTo ? ` – ${formatDate(rule.effectiveTo)}` : ' onwards'}
                    </td>
                    <td className="small">
                      {rule.template.lines.map((l, i) => (
                        <div key={i}>
                          {l.side === 'debit' ? 'Dr' : 'Cr'} {l.account}
                        </div>
                      ))}
                    </td>
                    <td>
                      <Badge tone={rule.isActive ? 'success' : 'neutral'}>
                        {rule.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {acting && (
        <Modal
          title={acting.action === 'replay' ? 'Replay event' : 'Ignore event'}
          onClose={() => setActing(null)}
          footer={
            <>
              <button type="button" onClick={() => setActing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={acting.action === 'ignore' && !value.trim()}
                onClick={() => void confirm()}
              >
                {acting.action === 'replay' ? 'Replay' : 'Ignore'}
              </button>
            </>
          }
        >
          <ErrorList errors={errors} />
          <p className="small">{acting.item.detail}</p>
          {acting.action === 'replay' ? (
            <label>
              Post on another date (optional, e.g. the first open period)
              <input type="date" value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
          ) : (
            <label>
              Reason*
              <input value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
          )}
        </Modal>
      )}
    </>
  );
}
