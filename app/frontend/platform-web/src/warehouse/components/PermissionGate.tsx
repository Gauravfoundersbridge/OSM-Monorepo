import { ReactNode } from 'react';
import { usePermission } from './permissions';

export function PermissionGate({
  permission,
  children,
  fallback = null,
}: {
  permission: string;
  children: ReactNode;
  fallback?: ReactNode;
}): JSX.Element {
  return <>{usePermission(permission) ? children : fallback}</>;
}
