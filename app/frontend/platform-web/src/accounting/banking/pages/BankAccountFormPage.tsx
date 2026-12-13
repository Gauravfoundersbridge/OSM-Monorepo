import { FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { AccountSelect } from '../../components/AccountSelect';
import { useEntity } from '../../entityContext';
import { useChart } from '../../useChart';
import { createBankAccount, getBankAccount, updateBankAccount } from '../bankingApi';
import {
  ACCOUNT_TYPE_LABELS,
  AccountFormState,
  accountToForm,
  blankAccountForm,
  buildAccount,
  parserForBank,
  PARSER_LABELS,
} from '../bankingForm';
import { BankAccount, BankAccountInput, BankAccountType, BankAccountUpdate } from '../bankingTypes';
import { MappingFields } from '../components/MappingFields';

const TYPES = Object.keys(ACCOUNT_TYPE_LABELS) as BankAccountType[];

/** Add or edit a bank, card, cash or wallet account (Zoho "Add Bank or Credit Card"). */
export function BankAccountFormPage(): JSX.Element {
  const { id } = useParams();
  const existing = useAsync(
    () => (id ? getBankAccount(id) : Promise.resolve(null)),
    `bank-account|${id ?? 'new'}`,
  );
  if (id && existing.loading && !existing.data) return <Loading />;
  if (id && !existing.data) return <ErrorList errors={existing.errors} />;
  return <AccountForm key={id ?? 'new'} existing={existing.data ?? undefined} />;
}

function AccountForm({ existing }: { existing?: BankAccount }): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const chart = useChart(entity.id);
  const [form, setForm] = useState<AccountFormState>(() =>
    existing
      ? accountToForm(existing, entity.booksBeginDate)
      : blankAccountForm(entity.booksBeginDate),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof AccountFormState>(key: K, value: AccountFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const card = form.type === 'credit_card';
  const cash = form.type === 'cash';
  const openingLocked = !!existing?.openingDate;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = buildAccount(form, existing);
    if (!built.input) return setErrors(built.problems);
    setBusy(true);
    try {
      const saved = existing
        ? await updateBankAccount(existing.id, built.input as BankAccountUpdate)
        : await createBankAccount(entity.id, built.input as BankAccountInput);
      navigate(`/accounting/banking/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  const ledgerChoices =
    chart.data?.accounts.filter((a) =>
      form.type === 'gateway_nodal'
        ? a.accountType === 'other_current_asset' || a.accountType === 'payment_clearing'
        : ['bank', 'cash', 'credit_card'].includes(a.accountType),
    ) ?? [];

  return (
    <form onSubmit={submit}>
      <PageHeader
        title={existing ? `Edit ${existing.name}` : 'Add bank or card account'}
        subtitle={
          existing
            ? `Ledger account ${existing.ledgerCode} · ${existing.ledgerName}`
            : 'Books makes a ledger account for it under Bank accounts, Petty cash or Credit cards.'
        }
        actions={
          <>
            <Link
              className="button"
              to={existing ? `/accounting/banking/${existing.id}` : '/accounting/banking'}
            >
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <section className="card">
        <div className="grid">
          <label>
            Account type
            <select
              value={form.type}
              disabled={!!existing}
              onChange={(e) => set('type', e.target.value as BankAccountType)}
            >
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {ACCOUNT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Account name
            <input
              value={form.name}
              placeholder={cash ? 'Petty cash – office' : 'HDFC Current'}
              onChange={(e) => set('name', e.target.value)}
            />
          </label>
          {!cash && (
            <label>
              Bank name
              <input
                value={form.bankName}
                placeholder="HDFC Bank"
                onChange={(e) => {
                  const bankName = e.target.value;
                  const parser = parserForBank(bankName);
                  setForm((f) => ({
                    ...f,
                    bankName,
                    statementParser: parser ?? f.statementParser,
                  }));
                }}
              />
            </label>
          )}
          {!cash && (
            <label>
              {card ? 'Card number (last 4 digits)' : 'Account number (last 4 digits)'}
              <input
                value={form.accountNoLast4}
                inputMode="numeric"
                maxLength={4}
                placeholder="1234"
                onChange={(e) => set('accountNoLast4', e.target.value.replace(/\D/g, ''))}
              />
              <span className="small muted">
                Only the last 4 digits are kept, never the full number.
              </span>
            </label>
          )}
          {!cash && !card && (
            <label>
              IFSC
              <input
                value={form.ifsc}
                placeholder="HDFC0001234"
                onChange={(e) => set('ifsc', e.target.value.toUpperCase())}
              />
            </label>
          )}
        </div>
        {!existing && (
          <>
            {form.type !== 'gateway_nodal' && (
              <label className="inline">
                <input
                  type="checkbox"
                  checked={form.linkExisting}
                  onChange={(e) => set('linkExisting', e.target.checked)}
                />
                Use an account already in the chart of accounts (instead of a new one)
              </label>
            )}
            {(form.linkExisting || form.type === 'gateway_nodal') && chart.data && (
              <label>
                {form.type === 'gateway_nodal' ? 'Gateway account in the chart' : 'Chart account'}
                <AccountSelect
                  accounts={ledgerChoices}
                  types={chart.data.types}
                  value={form.accountId}
                  onChange={(v) => set('accountId', v)}
                />
              </label>
            )}
          </>
        )}
        {existing && (
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set('isActive', e.target.checked)}
            />
            Active (inactive accounts keep their history but take no new statements)
          </label>
        )}
      </section>

      <section className="card">
        <h3>Opening balance</h3>
        {openingLocked ? (
          <p>
            {formatInr(existing!.openingBalancePaise)} on {formatDate(existing!.openingDate)} —
            already recorded. To change it, reverse its journal and enter it again.
          </p>
        ) : (
          <>
            <p className="small muted">
              {card
                ? 'What you owed on the card at the end of this day, as the card statement shows it.'
                : 'What the bank statement showed at the end of this day (minus for an overdrawn account). Statement lines on or before this day are already in it.'}
            </p>
            <div className="grid">
              <label>
                {card ? 'Amount owed (₹)' : 'Balance (₹)'}
                <input
                  className="num"
                  inputMode="decimal"
                  value={form.openingBalance}
                  placeholder="5,00,000"
                  onChange={(e) => set('openingBalance', e.target.value)}
                />
              </label>
              <label>
                As on
                <input
                  type="date"
                  value={form.openingDate}
                  onChange={(e) => set('openingDate', e.target.value)}
                />
              </label>
            </div>
            <p className="small muted">
              Posted against <em>Opening balance adjustments</em>. It can be entered once.
            </p>
          </>
        )}
      </section>

      {!cash && (
        <section className="card">
          <h3>Statement format</h3>
          <label>
            How to read this bank&apos;s CSV statement
            <select
              value={form.statementParser}
              onChange={(e) =>
                set('statementParser', e.target.value as AccountFormState['statementParser'])
              }
            >
              {(['hdfc', 'icici', 'generic'] as const).map((p) => (
                <option key={p} value={p}>
                  {PARSER_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          {form.statementParser === 'generic' && (
            <>
              <p className="small muted">
                Type the column headings exactly as they are in the bank&apos;s file. You can also
                do this the first time you import.
              </p>
              <MappingFields
                mapping={form.mapping}
                onChange={(mapping) => set('mapping', mapping)}
              />
            </>
          )}
        </section>
      )}
    </form>
  );
}
