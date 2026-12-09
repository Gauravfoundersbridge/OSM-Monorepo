import { Account, AccountGroup, AccountTypeOption } from './types';

/**
 * Chart of accounts as Zoho shows it: grouped by Assets, Liabilities, Equity, Income,
 * Expense, with sub-accounts indented under their parent. Pure, so it is unit-tested.
 */
export interface TreeRow {
  account: Account;
  depth: number;
  hasChildren: boolean;
  /** Own balance plus every sub-account's (debit-positive). */
  rollupPaise: number;
}

export interface TreeGroup {
  group: AccountGroup;
  label: string;
  rows: TreeRow[];
  totalPaise: number;
}

export const GROUP_LABELS: Record<AccountGroup, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
};
const GROUP_ORDER: AccountGroup[] = ['asset', 'liability', 'equity', 'income', 'expense'];

export function buildAccountTree(
  accounts: Account[],
  types: AccountTypeOption[],
  filter: { search?: string; showInactive?: boolean } = {},
): TreeGroup[] {
  const groupOf = new Map(types.map((t) => [t.value, t.group]));
  const children = new Map<string | null, Account[]>();
  const ids = new Set(accounts.map((a) => a.id));
  for (const account of accounts) {
    const parent = account.parentId && ids.has(account.parentId) ? account.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(account);
    children.set(parent, list);
  }
  for (const list of children.values())
    list.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  const rollup = new Map<string, number>();
  const sum = (account: Account): number => {
    const cached = rollup.get(account.id);
    if (cached !== undefined) return cached;
    const total =
      (account.balancePaise ?? 0) +
      (children.get(account.id) ?? []).reduce((t, child) => t + sum(child), 0);
    rollup.set(account.id, total);
    return total;
  };

  const search = filter.search?.trim().toLowerCase() ?? '';
  const matches = (a: Account) =>
    (filter.showInactive || a.isActive) &&
    (!search || a.code.toLowerCase().includes(search) || a.name.toLowerCase().includes(search));
  // Keep a parent visible when one of its sub-accounts matches the search.
  const visible = (a: Account): boolean => matches(a) || (children.get(a.id) ?? []).some(visible);

  const groups = new Map<AccountGroup, TreeRow[]>();
  const walk = (account: Account, depth: number) => {
    if (!visible(account)) return;
    const group = groupOf.get(account.accountType) ?? 'asset';
    const rows = groups.get(group) ?? [];
    const kids = children.get(account.id) ?? [];
    rows.push({ account, depth, hasChildren: kids.length > 0, rollupPaise: sum(account) });
    groups.set(group, rows);
    for (const child of kids) walk(child, depth + 1);
  };
  for (const root of children.get(null) ?? []) walk(root, 0);

  return GROUP_ORDER.filter((g) => groups.has(g)).map((group) => {
    const rows = groups.get(group) ?? [];
    return {
      group,
      label: GROUP_LABELS[group],
      rows,
      totalPaise: rows.filter((r) => r.depth === 0).reduce((t, r) => t + r.rollupPaise, 0),
    };
  });
}

/** Shows a debit-positive balance the way the account normally reads: "1,000.00 Dr". */
export function sideOf(paise: number): 'Dr' | 'Cr' | '' {
  return paise > 0 ? 'Dr' : paise < 0 ? 'Cr' : '';
}
