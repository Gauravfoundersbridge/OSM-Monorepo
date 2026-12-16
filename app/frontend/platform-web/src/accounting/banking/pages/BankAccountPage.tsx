import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, parseRupees, todayIso } from '../../../shared/format';
import {
  Badge,
  EmptyState,
  ErrorList,
  Loading,
  Modal,
  PageHeader,
  Pager,
  Tabs,
} from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import {
  addTransaction,
  bulkAction,
  getBankAccount,
  listTransactions,
  TransactionFilters,
} from '../bankingApi';
import {
  ACCOUNT_TYPE_LABELS,
  confidenceLabel,
  STATUS_TONES,
  TAB_LABELS,
  TABS,
} from '../bankingForm';
import { BankAccount, BankTransaction, BankTxnTab, BulkResult } from '../bankingTypes';
import { LinePanel } from '../components/LinePanel';
import { useBankingSetup } from '../useBankingSetup';

const PAGE_SIZE = 50;

/** One account (Zoho "account transactions"): its statement lines, to match or categorise. */
export function BankAccountPage(): JSX.Element {
  const { id = '' } = useParams();
  const account = useAsync(() => getBankAccount(id), `bank-account|${id}`);
  if (account.loading && !account.data) return <Loading />;
  if (!account.data) return <ErrorList errors={account.errors} />;
  return <AccountLines account={account.data} reloadAccount={account.reload} />;
}

function AccountLines({
  account,
  reloadAccount,
}: {
  account: BankAccount;
  reloadAccount: () => void;
}): JSX.Element {
  const setup = useBankingSetup();
  const [filters, setFilters] = useState<TransactionFilters>({
    status: account.uncategorisedCount ? 'uncategorised' : 'all',
    page: 1,
  });
  const query = { ...filters, pageSize: PAGE_SIZE };
  const lines = useAsync(
    () => listTransactions(account.id, query),
    `${account.id}|${JSON.stringify(query)}`,
  );
  const [open, setOpen] = useState<BankTransaction | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [excluding, setExcluding] = useState(false);
  const [adding, setAdding] = useState(false);
  const page = lines.data;
  const update = (change: Partial<TransactionFilters>) => {
    setSelected(new Set());
    setFilters((f) => ({ ...f, page: 1, ...change }));
  };
  const refresh = () => {
    lines.reload();
    reloadAccount();
    setup.reload();
  };
  const card = account.type === 'credit_card';
  const selectable = (page?.items ?? []).filter((t) => t.status === 'uncategorised');
  const allPicked = selectable.length > 0 && selectable.every((t) => selected.has(t.id));

  async function runBulk(action: 'apply_rule' | 'exclude', reason?: string) {
    setBulkErrors([]);
    setMessage('');
    try {
      const results: BulkResult[] = await bulkAction({ action, ids: [...selected], reason });
      const done = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok);
      setMessage(`${done} of ${results.length} line${results.length === 1 ? '' : 's'} done.`);
      const byId = new Map((page?.items ?? []).map((t) => [t.id, t]));
      setBulkErrors(
        failed.map(
          (f) =>
            `${formatDate(byId.get(f.id)?.txnDate)} ${byId.get(f.id)?.narration ?? ''}: ${(f.errors ?? []).join(' ')}`,
        ),
      );
      setSelected(new Set());
      refresh();
    } catch (error) {
      setBulkErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title={
          <>
            {account.name} {!account.isActive && <Badge>Inactive</Badge>}
          </>
        }
        subtitle={
          <>
            {ACCOUNT_TYPE_LABELS[account.type]}
            {account.bankName && ` · ${account.bankName}`}
            {account.accountNoLast4 && ` ••${account.accountNoLast4}`} · ledger {account.ledgerCode}{' '}
            {account.ledgerName}
          </>
        }
        actions={
          <>
            <Link className="button" to="/accounting/banking">
              Back
            </Link>
            <Link className="button" to={`/accounting/banking/${account.id}/edit`}>
              Edit
            </Link>
            <button type="button" onClick={() => setAdding(true)}>
              Add line
            </button>
            <Link className="button" to={`/accounting/banking/${account.id}/reconcile`}>
              Reconcile
            </Link>
            {account.type !== 'cash' && (
              <Link className="button primary" to={`/accounting/banking/${account.id}/import`}>
                Import statement
              </Link>
            )}
          </>
        }
      />
      <div className="cards">
        <div className="card stat">
          <span className="muted">{card ? 'Owed, in the books' : 'In the books'}</span>
          <strong>{formatInr(account.booksBalancePaise)}</strong>
        </div>
        <div className="card stat">
          <span className="muted">
            Bank says{account.bankBalanceDate && ` (${formatDate(account.bankBalanceDate)})`}
          </span>
          <strong>
            {account.bankBalancePaise === null ? '—' : formatInr(account.bankBalancePaise)}
          </strong>
        </div>
        <div className={`card stat${account.differencePaise ? ' attention' : ''}`}>
          <span className="muted">Difference</span>
          <strong className={account.differencePaise ? 'off' : ''}>
            {account.differencePaise === null ? '—' : formatInr(account.differencePaise)}
          </strong>
        </div>
        <div className="card stat">
          <span className="muted">Last reconciled</span>
          <strong>
            {account.lastReconciledOn ? formatDate(account.lastReconciledOn) : 'Never'}
          </strong>
        </div>
      </div>
      {account.differencePaise !== null && account.differencePaise !== 0 && (
        <p className="small muted">
          The difference closes as you deal with each uncategorised line: a line not yet in the
          books is in the bank&apos;s balance but not in yours.
        </p>
      )}

      <Tabs<BankTxnTab>
        items={TABS.map((t) => ({ value: t, label: TAB_LABELS[t], count: page?.counts[t] }))}
        value={filters.status ?? 'all'}
        onChange={(status) => update({ status })}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Narration or reference"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
        </label>
        <label>
          From
          <input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => update({ from: e.target.value || undefined })}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={filters.to ?? ''}
            onChange={(e) => update({ to: e.target.value || undefined })}
          />
        </label>
        {selected.size > 0 && (
          <div className="bulk">
            <span className="small">{selected.size} selected</span>
            <button type="button" onClick={() => runBulk('apply_rule')}>
              Apply rule suggestions
            </button>
            <button type="button" onClick={() => setExcluding(true)}>
              Exclude
            </button>
          </div>
        )}
      </div>
      {message && <p className="notice">{message}</p>}
      <ErrorList errors={[...lines.errors, ...bulkErrors, ...setup.errors]} />
      {lines.loading && !page && <Loading what="statement lines" />}
      {page && page.total === 0 && (
        <EmptyState
          title={
            filters.status === 'uncategorised' ? 'Nothing waiting here' : 'No statement lines here'
          }
        >
          {account.type !== 'cash' && !page.counts.all && (
            <Link className="button primary" to={`/accounting/banking/${account.id}/import`}>
              Import statement
            </Link>
          )}
        </EmptyState>
      )}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table className="bank-lines">
              <thead>
                <tr>
                  <th>
                    {selectable.length > 0 && (
                      <input
                        type="checkbox"
                        aria-label="Select all uncategorised lines"
                        checked={allPicked}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? new Set(selectable.map((t) => t.id)) : new Set(),
                          )
                        }
                      />
                    )}
                  </th>
                  <th>Date</th>
                  <th>Narration</th>
                  <th className="num">Money out</th>
                  <th className="num">Money in</th>
                  <th className="num">Balance</th>
                  <th>Status / suggestion</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((t) => (
                  <LineRow
                    key={t.id}
                    line={t}
                    selected={selected.has(t.id)}
                    onSelect={(on) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (on) n.add(t.id);
                        else n.delete(t.id);
                        return n;
                      })
                    }
                    onOpen={() => {
                      setMessage('');
                      setOpen(t);
                    }}
                  />
                ))}
              </tbody>
            </table>
          </section>
          <Pager
            page={page.page}
            pageSize={page.pageSize}
            total={page.total}
            onPage={(p) => setFilters((f) => ({ ...f, page: p }))}
          />
        </>
      )}
      {open && setup.data && (
        <LinePanel
          line={open}
          account={account}
          setup={setup.data}
          onClose={() => setOpen(null)}
          onChanged={(_updated, note) => {
            setOpen(null);
            setMessage(note ?? 'Done.');
            refresh();
          }}
        />
      )}
      {excluding && (
        <ExcludeMany
          count={selected.size}
          onClose={() => setExcluding(false)}
          onSubmit={async (reason) => {
            setExcluding(false);
            await runBulk('exclude', reason);
          }}
        />
      )}
      {adding && (
        <AddLine
          account={account}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setMessage('Line added.');
            refresh();
          }}
        />
      )}
    </>
  );
}

function LineRow({
  line: t,
  selected,
  onSelect,
  onOpen,
}: {
  line: BankTransaction;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onOpen: () => void;
}): JSX.Element {
  const best = t.suggestions[0];
  return (
    <tr className={t.status === 'excluded' ? 'inactive' : ''}>
      <td>
        {t.status === 'uncategorised' && (
          <input
            type="checkbox"
            aria-label={`Select ${t.narration}`}
            checked={selected}
            onChange={(e) => onSelect(e.target.checked)}
          />
        )}
      </td>
      <td>{formatDate(t.txnDate)}</td>
      <td>
        <button type="button" className="link line-link" onClick={onOpen}>
          {t.narration}
        </button>
        {t.reference && <div className="small muted">Ref {t.reference}</div>}
      </td>
      <td className="num">{t.debitPaise ? formatInr(t.debitPaise) : ''}</td>
      <td className="num">{t.creditPaise ? formatInr(t.creditPaise) : ''}</td>
      <td className="num muted">{t.balancePaise === null ? '' : formatInr(t.balancePaise)}</td>
      <td>
        {t.status === 'uncategorised' ? (
          best ? (
            <button type="button" className="link" onClick={onOpen}>
              <Badge tone={confidenceLabel(best.confidence).tone}>
                {confidenceLabel(best.confidence).text}
              </Badge>{' '}
              <span className="small">{best.label}</span>
            </button>
          ) : (
            <button type="button" className="link small" onClick={onOpen}>
              Categorise…
            </button>
          )
        ) : (
          <>
            <Badge tone={STATUS_TONES[t.status]}>{TAB_LABELS[t.status]}</Badge>{' '}
            {t.reconciliationId && <Badge tone="info">Reconciled</Badge>}{' '}
            <span className="small muted">
              {t.status === 'excluded'
                ? t.excludeReason
                : t.linked.map((l) => l.journalNo).join(', ')}
            </span>
          </>
        )}
      </td>
    </tr>
  );
}

function ExcludeMany({
  count,
  onClose,
  onSubmit,
}: {
  count: number;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  return (
    <Modal
      title={`Exclude ${count} line${count === 1 ? '' : 's'}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={!reason.trim()}
            onClick={() => onSubmit(reason.trim())}
          >
            Exclude
          </button>
        </>
      }
    >
      <p>Excluded lines post nothing and can be restored later.</p>
      <label>
        Reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
    </Modal>
  );
}

/** A line typed in: cash spends, or a line missing from a statement. */
function AddLine({
  account,
  onClose,
  onAdded,
}: {
  account: BankAccount;
  onClose: () => void;
  onAdded: () => void;
}): JSX.Element {
  const [date, setDate] = useState(todayIso());
  const [narration, setNarration] = useState('');
  const [reference, setReference] = useState('');
  const [direction, setDirection] = useState<'out' | 'in'>('out');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const paise = parseRupees(amount);
    const problems: string[] = [];
    if (!narration.trim()) problems.push('Describe the line');
    if (!paise) problems.push('Enter the amount');
    if (account.openingDate && date <= account.openingDate)
      problems.push(
        `The date must be after the opening balance date (${formatDate(account.openingDate)})`,
      );
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await addTransaction(account.id, {
        txnDate: date,
        narration: narration.trim(),
        reference: reference.trim() || undefined,
        debitPaise: direction === 'out' ? paise! : undefined,
        creditPaise: direction === 'in' ? paise! : undefined,
      });
      onAdded();
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal title={`Add a line to ${account.name}`} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="small muted">
          It then waits as uncategorised, like an imported line, to be matched or categorised.
        </p>
        <div className="choices">
          <label className="inline">
            <input
              type="radio"
              checked={direction === 'out'}
              onChange={() => setDirection('out')}
            />
            Money out
          </label>
          <label className="inline">
            <input type="radio" checked={direction === 'in'} onChange={() => setDirection('in')} />
            Money in
          </label>
        </div>
        <div className="grid">
          <label>
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Amount (₹)
            <input
              className="num"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
        </div>
        <label>
          Narration
          <input value={narration} onChange={(e) => setNarration(e.target.value)} />
        </label>
        <label>
          Reference (optional)
          <input value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
        <div>
          <button type="submit" className="primary" disabled={busy}>
            Add line
          </button>
        </div>
      </form>
    </Modal>
  );
}
