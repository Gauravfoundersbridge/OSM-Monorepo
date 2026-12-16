import { useAsync } from '../../shared/useAsync';
import { listAccounts } from '../api';
import { listContacts, listItems } from '../contacts/contactsApi';
import { useEntity } from '../entityContext';
import { listGstRegistrations, listTaxRates } from '../tax/taxApi';

/** What every purchase form needs: vendors, purchase items, our GSTINs, tax rates, accounts. */
export function usePurchaseSetup() {
  const { entity } = useEntity();
  return useAsync(async () => {
    const [vendors, items, registrations, rates, accounts] = await Promise.all([
      listContacts(entity.id, { kind: 'vendor', pageSize: 500 }),
      listItems(entity.id, { use: 'purchases', isActive: true, pageSize: 500 }),
      listGstRegistrations(entity.id),
      listTaxRates(entity.id),
      listAccounts(entity.id),
    ]);
    return { vendors: vendors.items, items: items.items, registrations, rates, accounts };
  }, `${entity.id}|purchase-setup`);
}

export type PurchaseSetup = NonNullable<ReturnType<typeof usePurchaseSetup>['data']>;
