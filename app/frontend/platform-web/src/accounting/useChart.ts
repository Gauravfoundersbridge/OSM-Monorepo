import { useAsync } from '../shared/useAsync';
import { accountTypes, listAccounts } from './api';
import { Account, AccountTypeOption } from './types';

export interface Chart {
  accounts: Account[];
  types: AccountTypeOption[];
}

/** Accounts of the current company plus the account types, for pickers and the tree. */
export function useChart(entityId: string, withBalances = false) {
  return useAsync<Chart>(async () => {
    const [accounts, types] = await Promise.all([
      listAccounts(entityId, withBalances),
      accountTypes(),
    ]);
    return { accounts, types };
  }, `${entityId}:${withBalances}`);
}
