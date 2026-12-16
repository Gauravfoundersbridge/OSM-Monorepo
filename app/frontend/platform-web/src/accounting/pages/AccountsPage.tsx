import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatAmount } from '../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../shared/ui';
import { buildAccountTree, sideOf } from '../accountTree';
import { createAccount, deleteAccount, updateAccount } from '../api';
import { AccountSelect } from '../components/AccountSelect';
import { useEntity } from '../entityContext';
import { Account, AccountTypeOption } from '../types';
import { useChart } from '../useChart';

/** Zoho "Chart of Accounts": grouped tree with balances, search, add, edit, deactivate. */
export function AccountsPage(): JSX.Element {
  const { entity } = useEntity();
  const chart = useChart(entity.id, true);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const groups = useMemo(
    () =>
      chart.data
        ? buildAccountTree(chart.data.accounts, chart.data.types, { search, showInactive })
        : [],
    [chart.data, search, showInactive],
  );
  const typeLabel = useMemo(
    () => new Map((chart.data?.types ?? []).map((t) => [t.value, t.label])),
    [chart.data?.types],
  );

  async function remove(account: Account) {
    if (!window.confirm(`Delete account ${account.code} · ${account.name}?`)) return;
    setErrors([]);
    try {
      await deleteAccount(account.id);
      chart.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Chart of Accounts"
        subtitle="Balances as of today. Income and expense accounts show the current financial year."
        actions={
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            + New account
          </button>
        }
      />
      <ErrorList errors={[...chart.errors, ...errors]} />
      <div className="filters">
        <input
          type="search"
          placeholder="Search code or name"
          aria-label="Search accounts"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="inline">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
          />
          Show inactive
        </label>
      </div>
      {chart.loading && !chart.data && <Loading what="accounts" />}
      {groups.map((group) => (
        <section className="card flush" key={group.group}>
          <div className="group-head">
            <h2>{group.label}</h2>
            <span className="num">
              {formatAmount(Math.abs(group.totalPaise))} {sideOf(group.totalPaise)}
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Code</th>
                  <th>Type</th>
                  <th className="num">Balance</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {group.rows.map(({ account, depth, hasChildren, rollupPaise }) => (
                  <tr key={account.id} className={account.isActive ? '' : 'inactive'}>
                    <td style={{ paddingLeft: 8 + depth * 20 }}>
                      <Link to={`/accounting/reports/general-ledger?accountId=${account.id}`}>
                        {account.name}
                      </Link>{' '}
                      {account.isControl && <Badge tone="info">Control</Badge>}{' '}
                      {account.isSystem && <Badge>System</Badge>}{' '}
                      {!account.isActive && <Badge tone="warning">Inactive</Badge>}
                    </td>
                    <td>{account.code}</td>
                    <td className="muted">
                      {typeLabel.get(account.accountType) ?? account.accountType}
                    </td>
                    <td className="num" title={hasChildren ? 'Including sub-accounts' : undefined}>
                      {rollupPaise === 0
                        ? ''
                        : `${formatAmount(Math.abs(rollupPaise))} ${sideOf(rollupPaise)}`}
                    </td>
                    <td className="row-actions">
                      <button type="button" onClick={() => setEditing(account)}>
                        Edit
                      </button>
                      {!account.isSystem && (
                        <button type="button" className="danger" onClick={() => remove(account)}>
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {editing && chart.data && (
        <AccountForm
          entityId={entity.id}
          account={editing === 'new' ? null : editing}
          accounts={chart.data.accounts}
          types={chart.data.types}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            chart.reload();
          }}
        />
      )}
    </>
  );
}

function AccountForm({
  entityId,
  account,
  accounts,
  types,
  onClose,
  onSaved,
}: {
  entityId: string;
  account: Account | null;
  accounts: Account[];
  types: AccountTypeOption[];
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const [form, setForm] = useState({
    code: account?.code ?? '',
    name: account?.name ?? '',
    accountType: account?.accountType ?? 'expense',
    parentId: account?.parentId ?? '',
    description: account?.description ?? '',
    isActive: account?.isActive ?? true,
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const group = types.find((t) => t.value === form.accountType)?.group;
  const sameGroup = accounts.filter(
    (a) => types.find((t) => t.value === a.accountType)?.group === group,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    setSaving(true);
    try {
      if (account) {
        await updateAccount(account.id, account.version, {
          code: form.code,
          name: form.name,
          ...(account.isSystem ? {} : { accountType: form.accountType }),
          parentId: form.parentId || null,
          description: form.description,
          isActive: form.isActive,
        });
      } else {
        await createAccount(entityId, {
          code: form.code,
          name: form.name,
          accountType: form.accountType,
          parentId: form.parentId || null,
          description: form.description || undefined,
        });
      }
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={account ? `Edit ${account.code} · ${account.name}` : 'New account'}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="account-form" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <form id="account-form" className="stack" onSubmit={submit}>
        <label>
          Account type*
          <select
            value={form.accountType}
            disabled={account?.isSystem}
            onChange={(e) => setForm((f) => ({ ...f, accountType: e.target.value, parentId: '' }))}
          >
            {types.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Account name*
          <input
            required
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
        </label>
        <label>
          Account code*
          <input
            required
            value={form.code}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
          />
        </label>
        <label>
          Make this a sub-account of
          <AccountSelect
            label="Parent account"
            accounts={sameGroup}
            types={types}
            value={form.parentId}
            exclude={account?.id}
            onChange={(parentId) => setForm((f) => ({ ...f, parentId }))}
          />
        </label>
        <label>
          Description
          <textarea
            rows={2}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
        </label>
        {account && !account.isSystem && (
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
            />
            Active
          </label>
        )}
        {account?.isSystem && (
          <p className="muted">
            System account ({account.systemKey}): used by automatic postings, so it can be renamed
            or moved but not deleted, deactivated or retyped.
          </p>
        )}
      </form>
    </Modal>
  );
}
