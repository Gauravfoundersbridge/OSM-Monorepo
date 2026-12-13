import { useAsync } from '../../shared/useAsync';
import { accountTypes, listAccounts } from '../api';
import { listContacts } from '../contacts/contactsApi';
import { useEntity } from '../entityContext';
import { listTaxRates } from '../tax/taxApi';
import { listBankAccounts } from './bankingApi';

/** What the banking forms need: the chart, bank accounts, customers and vendors, GST rates. */
export function useBankingSetup() {
  const { entity } = useEntity();
  return useAsync(async () => {
    const [accounts, types, bankAccounts, contacts, rates] = await Promise.all([
      listAccounts(entity.id),
      accountTypes(),
      listBankAccounts(entity.id),
      listContacts(entity.id, { pageSize: 500 }),
      listTaxRates(entity.id),
    ]);
    return {
      accounts,
      types,
      bankAccounts,
      customers: contacts.items.filter((c) => c.isCustomer && c.isActive),
      vendors: contacts.items.filter((c) => c.isVendor && c.isActive),
      contacts: contacts.items.filter((c) => c.isActive),
      rates: rates.filter((r) => r.kind === 'gst'),
    };
  }, `${entity.id}|banking-setup`);
}

export type BankingSetup = NonNullable<ReturnType<typeof useBankingSetup>['data']>;
