import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { AccountSelect } from '../../components/AccountSelect';
import { useEntity } from '../../entityContext';
import { createRule, deleteRule, listRules, updateRule } from '../bankingApi';
import {
  blankRule,
  buildRule,
  describeConditions,
  RuleFormState,
  ruleToForm,
} from '../bankingForm';
import { BankRule } from '../bankingTypes';
import { BankingSetup, useBankingSetup } from '../useBankingSetup';

/**
 * Bank rules (Zoho "Banking rules"): when a line's narration says this, suggest that. A rule
 * never posts by itself: it shows as the top suggestion, confirmed one line or many at once.
 */
export function BankRulesPage(): JSX.Element {
  const { entity } = useEntity();
  const rules = useAsync(() => listRules(entity.id), `${entity.id}|bank-rules`);
  const setup = useBankingSetup();
  const [editing, setEditing] = useState<BankRule | 'new' | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const names = new Map<string, string>([
    ...(setup.data?.accounts.map((a) => [a.id, `${a.code} · ${a.name}`] as [string, string]) ?? []),
    ...(setup.data?.bankAccounts.map((b) => [b.id, b.name] as [string, string]) ?? []),
    ...(setup.data?.contacts.map((c) => [c.id, c.displayName] as [string, string]) ?? []),
  ]);

  async function remove(rule: BankRule) {
    setErrors([]);
    try {
      await deleteRule(rule.id);
      rules.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Bank Rules"
        subtitle="Teach Books what recurring lines are (rent, bank charges, a gateway payout). Rules suggest; you confirm."
        actions={
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            + New rule
          </button>
        }
      />
      <ErrorList errors={[...rules.errors, ...errors]} />
      {rules.loading && !rules.data && <Loading />}
      {rules.data && !rules.data.length && (
        <EmptyState title="No rules yet">
          <p>Example: narration contains RENT, money out → Rent.</p>
        </EmptyState>
      )}
      {!!rules.data?.length && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th className="num">Order</th>
                <th>Rule</th>
                <th>When</th>
                <th>Then</th>
                <th>Account</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rules.data.map((r) => (
                <tr key={r.id} className={r.isActive ? '' : 'inactive'}>
                  <td className="num">{r.priority}</td>
                  <td>
                    {r.name} {!r.isActive && <Badge>Off</Badge>}
                  </td>
                  <td className="small">{describeConditions(r)}</td>
                  <td className="small">
                    {r.action.kind === 'categorise' && (
                      <>
                        Categorise to {names.get(r.action.accountId) ?? 'an account'}
                        {r.action.contactId && ` · ${names.get(r.action.contactId) ?? ''}`}
                        {r.action.taxCode && ` · ${r.action.taxCode}`}
                      </>
                    )}
                    {r.action.kind === 'transfer' &&
                      `Transfer with ${names.get(r.action.toBankAccountId) ?? 'another account'}`}
                    {r.action.kind === 'match' && `Match a ${r.action.documentType}`}
                  </td>
                  <td className="small">
                    {r.bankAccountId ? names.get(r.bankAccountId) : 'Every account'}
                  </td>
                  <td className="row-actions">
                    <button type="button" className="link" onClick={() => setEditing(r)}>
                      Edit
                    </button>
                    <button type="button" className="link" onClick={() => remove(r)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="pad small muted">
            Lower numbers are tried first; the first rule that fits a line is its suggestion. A rule
            that already suggested lines is switched off instead of deleted, to keep the history.
          </p>
        </section>
      )}
      {editing && setup.data && (
        <RuleForm
          rule={editing === 'new' ? undefined : editing}
          setup={setup.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            rules.reload();
          }}
        />
      )}
    </>
  );
}

function RuleForm({
  rule,
  setup,
  onClose,
  onSaved,
}: {
  rule?: BankRule;
  setup: BankingSetup;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [form, setForm] = useState<RuleFormState>(() => (rule ? ruleToForm(rule) : blankRule()));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof RuleFormState>(key: K, value: RuleFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = buildRule(form);
    if (!built.input) return setErrors(built.problems);
    setBusy(true);
    try {
      if (rule) await updateRule(rule.id, rule.version, built.input);
      else await createRule(entity.id, built.input);
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal title={rule ? `Edit rule ${rule.name}` : 'New bank rule'} onClose={onClose} wide>
      <form className="stack" onSubmit={submit}>
        <ErrorList errors={errors} />
        <div className="grid">
          <label>
            Rule name
            <input
              value={form.name}
              placeholder="Monthly rent"
              onChange={(e) => set('name', e.target.value)}
            />
          </label>
          <label>
            For lines of
            <select
              value={form.bankAccountId}
              onChange={(e) => set('bankAccountId', e.target.value)}
            >
              <option value="">Every account</option>
              {setup.bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Money
            <select
              value={form.direction}
              onChange={(e) => set('direction', e.target.value as RuleFormState['direction'])}
            >
              <option value="debit">Out (withdrawals)</option>
              <option value="credit">In (deposits)</option>
              <option value="any">In or out</option>
            </select>
          </label>
          <label>
            Order
            <input
              className="num"
              value={form.priority}
              onChange={(e) => set('priority', e.target.value)}
            />
          </label>
        </div>
        <fieldset>
          <legend>When the line…</legend>
          <div className="grid">
            <label>
              Narration contains any of
              <input
                value={form.words}
                placeholder="RENT, SHARMA PROPERTIES"
                onChange={(e) => set('words', e.target.value)}
              />
              <span className="small muted">Separate with commas; capitals do not matter.</span>
            </label>
            <label>
              Or matches the pattern (advanced)
              <input
                value={form.pattern}
                placeholder="^CHRG"
                onChange={(e) => set('pattern', e.target.value)}
              />
            </label>
            <label>
              Amount from (₹)
              <input
                className="num"
                value={form.min}
                onChange={(e) => set('min', e.target.value)}
              />
            </label>
            <label>
              Amount up to (₹)
              <input
                className="num"
                value={form.max}
                onChange={(e) => set('max', e.target.value)}
              />
            </label>
          </div>
        </fieldset>
        <fieldset>
          <legend>Then suggest</legend>
          <div className="choices">
            <label className="inline">
              <input
                type="radio"
                checked={form.kind === 'categorise'}
                onChange={() => set('kind', 'categorise')}
              />
              Categorise to an account
            </label>
            <label className="inline">
              <input
                type="radio"
                checked={form.kind === 'transfer'}
                onChange={() => set('kind', 'transfer')}
              />
              Transfer with another own account
            </label>
          </div>
          {form.kind === 'categorise' ? (
            <div className="grid">
              <label>
                Account
                <AccountSelect
                  accounts={setup.accounts}
                  types={setup.types}
                  value={form.accountId}
                  onChange={(v) => set('accountId', v)}
                />
              </label>
              <label>
                Contact (optional)
                <select value={form.contactId} onChange={(e) => set('contactId', e.target.value)}>
                  <option value="">None</option>
                  {setup.contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName}
                    </option>
                  ))}
                </select>
              </label>
              {form.direction !== 'credit' && (
                <label>
                  GST included (money out)
                  <select value={form.taxCode} onChange={(e) => set('taxCode', e.target.value)}>
                    <option value="">No GST</option>
                    {setup.rates.map((t) => (
                      <option key={t.id} value={t.code}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ) : (
            <label>
              Other account
              <select
                value={form.toBankAccountId}
                onChange={(e) => set('toBankAccountId', e.target.value)}
              >
                <option value="">Choose…</option>
                {setup.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </fieldset>
        {rule && (
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set('isActive', e.target.checked)}
            />
            Rule is on
          </label>
        )}
        <div>
          <button type="submit" className="primary" disabled={busy}>
            Save rule
          </button>
        </div>
      </form>
    </Modal>
  );
}
