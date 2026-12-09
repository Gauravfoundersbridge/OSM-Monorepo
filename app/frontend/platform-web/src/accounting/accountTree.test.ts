import { describe, expect, it } from 'vitest';
import { buildAccountTree, sideOf } from './accountTree';
import { Account, AccountTypeOption } from './types';

const types: AccountTypeOption[] = [
  { value: 'bank', label: 'Bank', group: 'asset' },
  { value: 'other_current_asset', label: 'Other Current Asset', group: 'asset' },
  { value: 'income', label: 'Income', group: 'income' },
];
let n = 0;
const acct = (
  code: string,
  accountType: string,
  parentId: string | null = null,
  balancePaise = 0,
  isActive = true,
): Account => ({
  id: code,
  entityId: 'e',
  code,
  name: `Account ${code}`,
  accountType,
  parentId,
  schedule3Line: null,
  isControl: false,
  controlKind: null,
  currency: null,
  isBank: false,
  isActive,
  isSystem: false,
  systemKey: null,
  description: null,
  version: ++n,
  balancePaise,
});

const accounts = [
  acct('4000', 'income', null, -100000),
  acct('1210', 'other_current_asset', null, 500),
  acct('1212', 'other_current_asset', '1210', 2000),
  acct('1211', 'other_current_asset', '1210', 1000),
  acct('1100', 'bank', null, 7000),
  acct('1999', 'bank', null, 0, false),
];

describe('chart of accounts tree', () => {
  it('groups, orders by code, indents sub-accounts and rolls balances up', () => {
    const [assets, income] = buildAccountTree(accounts, types);
    expect(assets.label).toBe('Assets');
    expect(assets.rows.map((r) => [r.account.code, r.depth, r.rollupPaise])).toEqual([
      ['1100', 0, 7000],
      ['1210', 0, 3500],
      ['1211', 1, 1000],
      ['1212', 1, 2000],
    ]);
    expect(assets.totalPaise).toBe(10500);
    expect(income.totalPaise).toBe(-100000);
  });

  it('keeps parents of matching sub-accounts and can show inactive accounts', () => {
    const [assets] = buildAccountTree(accounts, types, { search: '1212' });
    expect(assets.rows.map((r) => r.account.code)).toEqual(['1210', '1212']);
    const all = buildAccountTree(accounts, types, { showInactive: true });
    expect(all[0].rows.map((r) => r.account.code)).toContain('1999');
  });

  it('labels the side of a balance', () => {
    expect([sideOf(5), sideOf(-5), sideOf(0)]).toEqual(['Dr', 'Cr', '']);
  });
});
