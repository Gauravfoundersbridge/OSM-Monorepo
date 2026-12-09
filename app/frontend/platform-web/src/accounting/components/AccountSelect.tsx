import { GROUP_LABELS } from '../accountTree';
import { Account, AccountGroup, AccountTypeOption } from '../types';

const ORDER: AccountGroup[] = ['asset', 'liability', 'equity', 'income', 'expense'];

/** Account picker grouped like Zoho (Assets, Liabilities, …), showing "code · name". */
export function AccountSelect({
  accounts,
  types,
  value,
  onChange,
  label = 'Account',
  allowEmpty = true,
  exclude,
}: {
  accounts: Account[];
  types: AccountTypeOption[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
  allowEmpty?: boolean;
  exclude?: string;
}): JSX.Element {
  const groupOf = new Map(types.map((t) => [t.value, t.group]));
  const usable = accounts
    .filter((a) => (a.isActive || a.id === value) && a.id !== exclude)
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">Select an account</option>}
      {ORDER.map((group) => {
        const options = usable.filter((a) => (groupOf.get(a.accountType) ?? 'asset') === group);
        if (!options.length) return null;
        return (
          <optgroup key={group} label={GROUP_LABELS[group]}>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
                {a.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}
