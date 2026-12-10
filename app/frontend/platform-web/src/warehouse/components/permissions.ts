import { createContext, useContext } from 'react';

/** Permissions of the acting user, from `/wms/me`. Cosmetic only: the server enforces. */
export const PermissionContext = createContext<string[]>([]);

export function usePermission(permission: string): boolean {
  return useContext(PermissionContext).includes(permission);
}
