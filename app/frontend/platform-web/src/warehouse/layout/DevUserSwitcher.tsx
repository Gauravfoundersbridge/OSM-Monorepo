import { useDevUsersQuery } from '../api/warehouseApi';
import { humanise } from '../components';

/** Dev-only "act as" switcher while AUTH_DISABLED=true (task.md D-05). */
export function DevUserSwitcher({
  value,
  onChange,
}: {
  value: string;
  onChange: (code: string) => void;
}): JSX.Element {
  const { data } = useDevUsersQuery();
  return (
    <label className="wms-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      Acting as
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Acting as user">
        {(
          data ?? [{ employeeCode: value, displayName: value, roleCode: 'admin', locationId: null }]
        ).map((user) => (
          <option key={user.employeeCode} value={user.employeeCode}>
            {user.displayName} — {humanise(user.roleCode)}
          </option>
        ))}
      </select>
    </label>
  );
}
