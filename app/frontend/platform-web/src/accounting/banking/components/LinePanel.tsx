import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, ErrorList, Modal, Tabs } from '../../../shared/ui';
import {
  excludeLine,
  makePayment,
  matchEntries,
  receivePayment,
  restoreLine,
  transferLine,
  unmatchLine,
  loanEmi,
  categorise,
  bulkAction,
  getTransaction,
} from '../bankingApi';
import {
  confidenceLabel,
  DOCUMENT_LINKS,
  lineAmount,
  moneyIn,
  STATUS_TONES,
  SUGGESTION_LABELS,
  TAB_LABELS,
} from '../bankingForm';
import { BankAccount, BankTransaction, Suggestion } from '../bankingTypes';
import { BankingSetup } from '../useBankingSetup';
import {
  CategoriseForm,
  LoanEmiForm,
  MatchEntriesForm,
  PartyPaymentForm,
  TransferForm,
} from './LineActions';

type ActionTab =
  'suggestions' | 'payment' | 'categorise' | 'transfer' | 'emi' | 'match' | 'exclude';

/**
 * One statement line (Zoho "Categorize manually" / "Match transactions"): what it is, the
 * suggestions, and every way to deal with it. Handled lines show what they became and Unmatch.
 */
export function LinePanel({
  line,
  account,
  setup,
  onChanged,
  onClose,
}: {
  line: BankTransaction;
  account: BankAccount;
  setup: BankingSetup;
  onChanged: (line: BankTransaction, message?: string) => void;
  onClose: () => void;
}): JSX.Element {
  const isIn = moneyIn(line);
  const amount = lineAmount(line);
  const open = line.status === 'uncategorised';
  const [tab, setTab] = useState<ActionTab>(line.suggestions.length ? 'suggestions' : 'categorise');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  /** Runs an action; the panel shows refusals (422 reasons) and stays open. */
  const run = async (work: () => Promise<BankTransaction>) => {
    setBusy(true);
    setErrors([]);
    try {
      const updated = await work();
      onChanged(updated);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ value: ActionTab; label: string; count?: number }> = [
    { value: 'suggestions', label: 'Suggestions', count: line.suggestions.length },
    { value: 'payment', label: isIn ? 'Customer payment' : 'Vendor payment' },
    { value: 'categorise', label: 'Categorise' },
    { value: 'transfer', label: 'Transfer' },
    ...(isIn ? [] : [{ value: 'emi' as const, label: 'Loan EMI' }]),
    { value: 'match', label: 'Match entries' },
    { value: 'exclude', label: 'Exclude' },
  ];

  return (
    <Modal title={isIn ? 'Money in' : 'Money out'} onClose={onClose} wide>
      <div className="line-head">
        <div>
          <strong>{formatDate(line.txnDate)}</strong> · {line.narration}
          {line.reference && <div className="small muted">Ref: {line.reference}</div>}
        </div>
        <div className={`line-amount ${isIn ? 'in' : 'out'}`}>
          {isIn ? '+' : '−'} {formatInr(amount)}
        </div>
      </div>
      <ErrorList errors={errors} />
      {open ? (
        <>
          <Tabs
            items={tabs}
            value={tab}
            onChange={(t) => {
              setErrors([]);
              setTab(t);
            }}
          />
          <div className="line-action">
            {tab === 'suggestions' && (
              <Suggestions
                line={line}
                busy={busy}
                onUse={(s) => run(() => confirmSuggestion(line, s))}
              />
            )}
            {tab === 'payment' && (
              <PartyPaymentForm
                key="payment"
                line={line}
                setup={setup}
                busy={busy}
                onSubmit={(input) =>
                  run(() =>
                    isIn
                      ? receivePayment(line.id, {
                          customerId: input.contactId,
                          allocations: input.allocations,
                          bankChargesPaise: input.bankChargesPaise || undefined,
                          tdsPaise: input.tdsPaise || undefined,
                        })
                      : makePayment(line.id, {
                          vendorId: input.contactId,
                          allocations: input.allocations,
                          bankChargesPaise: input.bankChargesPaise || undefined,
                        }),
                  )
                }
              />
            )}
            {tab === 'categorise' && (
              <CategoriseForm
                line={line}
                setup={setup}
                busy={busy}
                onSubmit={(input) => run(() => categorise(line.id, input))}
              />
            )}
            {tab === 'transfer' && (
              <TransferForm
                line={line}
                account={account}
                setup={setup}
                busy={busy}
                onSubmit={(input) => run(() => transferLine(line.id, input))}
              />
            )}
            {tab === 'emi' && (
              <LoanEmiForm
                line={line}
                busy={busy}
                onSubmit={(input) => run(() => loanEmi(line.id, input))}
              />
            )}
            {tab === 'match' && (
              <MatchEntriesForm
                line={line}
                account={account}
                busy={busy}
                onSubmit={(ids) => run(() => matchEntries(line.id, ids))}
              />
            )}
            {tab === 'exclude' && (
              <ExcludeForm
                busy={busy}
                onSubmit={(reason) => run(() => excludeLine(line.id, reason))}
              />
            )}
          </div>
        </>
      ) : (
        <Handled
          line={line}
          busy={busy}
          onRestore={() => run(() => restoreLine(line.id))}
          onUnmatch={async () => {
            setBusy(true);
            setErrors([]);
            try {
              const result = await unmatchLine(line.id);
              onChanged(
                result,
                result.kept.join(' ') || 'Unmatched: the line is uncategorised again.',
              );
            } catch (error) {
              setErrors(errorMessages(error));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </Modal>
  );
}

/** What confirming a suggestion does: the same action as the tab it belongs to. */
async function confirmSuggestion(line: BankTransaction, s: Suggestion): Promise<BankTransaction> {
  const allocations = s.targets.map((t) => ({ documentId: t.id, amountPaise: t.amountPaise }));
  switch (s.kind) {
    case 'entry':
      return matchEntries(
        line.id,
        s.targets.map((t) => t.id),
      );
    case 'invoice':
      return receivePayment(line.id, { customerId: s.contactId!, allocations });
    case 'bill':
      return makePayment(line.id, { vendorId: s.contactId!, allocations });
    case 'transfer':
      return transferLine(line.id, {
        toBankAccountId: s.bankAccountId!,
        counterpartTransactionId: s.targets[0]?.id,
      });
    case 'loan_emi':
      return loanEmi(line.id, { loanId: s.loanId!, installmentNo: Number(s.targets[0]?.id) });
    case 'rule': {
      // The rule's own action (account, contact, GST, or transfer), exactly as bulk would do it.
      const [result] = await bulkAction({ action: 'apply_rule', ids: [line.id] });
      if (!result?.ok)
        throw new Error((result?.errors ?? ['The rule could not be applied']).join(' '));
      return getTransaction(line.id);
    }
  }
}

function Suggestions({
  line,
  busy,
  onUse,
}: {
  line: BankTransaction;
  busy: boolean;
  onUse: (s: Suggestion) => void;
}): JSX.Element {
  if (!line.suggestions.length)
    return (
      <p className="muted">
        Nothing in the books looks like this line. Use one of the other tabs: a customer or vendor
        payment, Categorise (rent, charges, interest…), a transfer, or Exclude.
      </p>
    );
  return (
    <>
      <p className="small muted">
        Best first. Confirming records exactly what the label says; nothing happens until you click.
      </p>
      <ul className="plain suggestions">
        {line.suggestions.map((s, i) => {
          const c = confidenceLabel(s.confidence);
          return (
            <li key={`${s.kind}-${i}`}>
              <div>
                <Badge tone={c.tone}>{c.text}</Badge>{' '}
                <span className="small muted">{SUGGESTION_LABELS[s.kind]}</span>
                <div>{s.label}</div>
                {s.targets.length > 1 && (
                  <div className="small muted">
                    {s.targets
                      .map((t) => `${t.label} ${formatInr(Math.abs(t.amountPaise))}`)
                      .join(' + ')}
                  </div>
                )}
              </div>
              <button type="button" className="primary" disabled={busy} onClick={() => onUse(s)}>
                {s.kind === 'invoice'
                  ? 'Record payment'
                  : s.kind === 'bill'
                    ? 'Record payment'
                    : s.kind === 'rule'
                      ? 'Apply rule'
                      : 'Match'}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function ExcludeForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (reason: string) => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  return (
    <div className="stack">
      <p className="small muted">
        For a line that is not a real transaction, e.g. a duplicate the bank reversed. Nothing is
        posted; the line can be restored later.
      </p>
      <label>
        Reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div>
        <button
          type="button"
          disabled={busy || !reason.trim()}
          onClick={() => onSubmit(reason.trim())}
        >
          Exclude line
        </button>
      </div>
    </div>
  );
}

/** A line already dealt with: what it became, and how to undo it. */
function Handled({
  line,
  busy,
  onUnmatch,
  onRestore,
}: {
  line: BankTransaction;
  busy: boolean;
  onUnmatch: () => void;
  onRestore: () => void;
}): JSX.Element {
  const doc = line.documentKind ? DOCUMENT_LINKS[line.documentKind] : null;
  return (
    <div className="stack">
      <p>
        <Badge tone={STATUS_TONES[line.status]}>{TAB_LABELS[line.status]}</Badge>{' '}
        {line.reconciliationId && <Badge tone="info">Reconciled</Badge>}
      </p>
      {line.status === 'excluded' && <p>Excluded: {line.excludeReason}</p>}
      {doc && line.documentId && (
        <p>
          Recorded as a <Link to={`${doc.path}${line.documentId}`}>{doc.label.toLowerCase()}</Link>.
        </p>
      )}
      {line.linked.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Book entry</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {line.linked.map((e) => (
              <tr key={e.journalLineId}>
                <td>
                  <Link to={`/accounting/journals/${e.journalId}`}>{e.journalNo ?? 'Journal'}</Link>{' '}
                  <span className="small muted">{e.label}</span>
                </td>
                <td className="num">{formatInr(e.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {line.status === 'excluded' ? (
        <div>
          <button type="button" disabled={busy} onClick={onRestore}>
            Restore to uncategorised
          </button>
        </div>
      ) : line.reconciliationId ? (
        <p className="small muted">
          This line is in a completed reconciliation, so it is locked. Undo that reconciliation
          first to change it.
        </p>
      ) : (
        <div>
          <button type="button" className="danger" disabled={busy} onClick={onUnmatch}>
            Unmatch
          </button>
          <p className="small muted">
            Reverses only the journal this line created. A payment or expense it recorded stays
            (void it on its own page if it was wrong).
          </p>
        </div>
      )}
    </div>
  );
}
