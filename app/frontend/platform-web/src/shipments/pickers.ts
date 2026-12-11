import { useEffect, useState } from 'react';
import { listCourierAccounts } from '../couriers/api';
import { CourierAccount } from '../couriers/types';
import { listLocations } from '../orders/api';
import { Location } from '../orders/types';

/** Hook: courier accounts and locations for pickers. */
export function usePickers() {
  const [accounts, setAccounts] = useState<CourierAccount[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  useEffect(() => {
    listCourierAccounts({ status: 'active' })
      .then(setAccounts)
      .catch(() => undefined);
    listLocations()
      .then(setLocations)
      .catch(() => undefined);
  }, []);
  return { accounts, locations };
}
