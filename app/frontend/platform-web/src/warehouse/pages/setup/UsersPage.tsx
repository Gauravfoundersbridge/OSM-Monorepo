import { FormEvent, useState } from 'react';
import {
  useAddAssignmentMutation,
  useCreateUserMutation,
  useSetAssignmentActiveMutation,
  useUsersQuery,
  useWarehousesQuery,
} from '../../api/warehouseApi';
import type { Warehouse, WmsUser } from '../../api/types';
import {
  EmptyState,
  ErrorState,
  PageHeader,
  PermissionGate,
  SearchInput,
  Select,
  Skeleton,
  StatusBadge,
  TextInput,
  useToast,
} from '../../components';
import { ALL_LOCATIONS, ROLE_HINTS, ROLE_LABELS } from './setup-utils';

const ROLE_OPTIONS = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));

function warehouseOptions(warehouses: Warehouse[], role: string) {
  return [
    ...(role === 'floor' ? [] : [{ value: ALL_LOCATIONS, label: 'All warehouses' }]),
    ...warehouses.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` })),
  ];
}

const errorText = (result: { error?: unknown }): string =>
  (result.error as { message?: string }).message ?? 'Something went wrong';

/**
 * Users & roles (Unicommerce "Users"): who can sign in, with which role, at which warehouse.
 * Addition beyond Spec 2 (users belong to Spec 0), pending founder sign-off. A person can hold
 * several roles; each role is granted at one warehouse or at all of them.
 */
export function UsersPage(): JSX.Element {
  const users = useUsersQuery();
  const warehouses = useWarehousesQuery({ page_size: 100, kind: 'warehouse', sort: 'code:asc' });
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const sites = warehouses.data?.data ?? [];

  const shown = (users.data ?? []).filter((u) =>
    `${u.employeeCode} ${u.displayName}`.toLowerCase().includes(q.trim().toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="Users & roles"
        subtitle="Who can use the warehouse system, in which role and at which warehouse."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Users & roles' }]}
        actions={
          !adding && (
            <button type="button" className="wms-btn primary" onClick={() => setAdding(true)}>
              + Add user
            </button>
          )
        }
      />
      <PermissionGate
        permission="wms.setup.manage"
        fallback={<p className="wms-muted">Your role cannot manage users.</p>}
      >
        {adding && <AddUserForm warehouses={sites} onClose={() => setAdding(false)} />}
        <section className="wms-card">
          <div className="wms-toolbar">
            <SearchInput
              value={q}
              onSearch={setQ}
              delayMs={0}
              placeholder="Search name or employee code"
            />
          </div>
          {users.error ? (
            <ErrorState
              message={(users.error as { message?: string }).message ?? 'Could not load users'}
              onRetry={users.refetch}
            />
          ) : users.isLoading ? (
            <Skeleton lines={6} />
          ) : shown.length === 0 ? (
            <EmptyState title="No users found">Add the first user with “+ Add user”.</EmptyState>
          ) : (
            <table className="wms-table" aria-label="Users">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Employee code</th>
                  <th>Roles and warehouses</th>
                  <th>Floor PIN</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <UserRow key={u.userId} user={u} warehouses={sites} />
                ))}
              </tbody>
            </table>
          )}
        </section>
      </PermissionGate>
    </>
  );
}

function AddUserForm({
  warehouses,
  onClose,
}: {
  warehouses: Warehouse[];
  onClose: () => void;
}): JSX.Element {
  const toast = useToast();
  const [create, state] = useCreateUserMutation();
  const [form, setForm] = useState({
    employeeCode: '',
    displayName: '',
    roleCode: 'floor',
    site: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<typeof form>): void => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!/^[a-z0-9._-]{2,40}$/.test(form.employeeCode))
      next.employeeCode = '2-40 of a-z, 0-9, dot, dash or underscore (e.g. ravi.k)';
    if (!form.displayName.trim()) next.displayName = 'Enter the person’s name.';
    if (!form.site) next.site = 'Choose where this role applies.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const result = await create({
      employeeCode: form.employeeCode,
      displayName: form.displayName.trim(),
      assignments: [
        { roleCode: form.roleCode, locationId: form.site === ALL_LOCATIONS ? null : form.site },
      ],
    });
    if ('error' in result) {
      const message = errorText(result);
      if (/already used/.test(message)) setErrors({ employeeCode: 'This employee code is taken.' });
      toast(message, 'error');
      return;
    }
    toast(`${result.data.displayName} added`, 'success');
    onClose();
  };

  return (
    <form className="wms-card" onSubmit={(e) => void submit(e)} noValidate>
      <h2>Add user</h2>
      <div className="wms-form-grid">
        <TextInput
          label="Employee code *"
          value={form.employeeCode}
          error={errors.employeeCode}
          hint="Used to sign in; cannot be changed later"
          onChange={(e) => set({ employeeCode: e.target.value.toLowerCase() })}
        />
        <TextInput
          label="Full name *"
          value={form.displayName}
          error={errors.displayName}
          onChange={(e) => set({ displayName: e.target.value })}
        />
        <Select
          label="Role *"
          value={form.roleCode}
          options={ROLE_OPTIONS}
          onChange={(e) =>
            set({
              roleCode: e.target.value,
              site: e.target.value === 'floor' && form.site === ALL_LOCATIONS ? '' : form.site,
            })
          }
        />
        <Select
          label="Warehouse *"
          value={form.site}
          error={errors.site}
          placeholder="Choose…"
          options={warehouseOptions(warehouses, form.roleCode)}
          onChange={(e) => set({ site: e.target.value })}
        />
      </div>
      <p className="wms-muted">
        {ROLE_HINTS[form.roleCode]}. More roles can be added after saving.
      </p>
      <div className="wms-form-actions">
        <button type="button" className="wms-btn" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="wms-btn primary" disabled={state.isLoading}>
          {state.isLoading ? 'Saving…' : 'Add user'}
        </button>
      </div>
    </form>
  );
}

function UserRow({ user, warehouses }: { user: WmsUser; warehouses: Warehouse[] }): JSX.Element {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [grant, grantState] = useAddAssignmentMutation();
  const [toggle, toggleState] = useSetAssignmentActiveMutation();
  const [role, setRole] = useState('floor');
  const [site, setSite] = useState('');
  const active = user.assignments.filter((a) => a.isActive);
  const where = (code: string | null): string => code ?? 'All warehouses';

  const addRole = async (): Promise<void> => {
    if (!site) {
      toast('Choose a warehouse for the new role', 'error');
      return;
    }
    const result = await grant({
      userId: user.userId,
      roleCode: role,
      locationId: site === ALL_LOCATIONS ? null : site,
    });
    if ('error' in result) return void toast(errorText(result), 'error');
    toast(`${ROLE_LABELS[role]} added for ${user.displayName}`, 'success');
    setSite('');
  };

  const setActive = async (assignmentId: string, isActive: boolean): Promise<void> => {
    const result = await toggle({ userId: user.userId, assignmentId, isActive });
    if ('error' in result) return void toast(errorText(result), 'error');
    toast(isActive ? 'Role restored' : 'Role removed', 'success');
  };

  return (
    <>
      <tr>
        <td>{user.displayName}</td>
        <td>
          <code>{user.employeeCode}</code>
        </td>
        <td>
          {active.length
            ? active
                .map((a) => `${ROLE_LABELS[a.roleCode] ?? a.roleCode} · ${where(a.locationCode)}`)
                .join(', ')
            : '—'}
        </td>
        <td>{user.pinSet ? 'Set' : '—'}</td>
        <td>
          <StatusBadge status={user.isActive ? 'active' : 'inactive'} />
        </td>
        <td>
          <button
            type="button"
            className="wms-btn"
            aria-expanded={open}
            aria-label={`Manage ${user.displayName}`}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Close' : 'Manage'}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6}>
            <table className="wms-table" aria-label={`Roles of ${user.displayName}`}>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Warehouse</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {user.assignments.map((a) => (
                  <tr key={a.id}>
                    <td>{ROLE_LABELS[a.roleCode] ?? a.roleCode}</td>
                    <td>{where(a.locationCode)}</td>
                    <td>
                      <StatusBadge status={a.isActive ? 'active' : 'inactive'} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="wms-btn"
                        disabled={toggleState.isLoading}
                        onClick={() => void setActive(a.id, !a.isActive)}
                      >
                        {a.isActive ? 'Remove role' : 'Restore role'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="wms-form-grid">
              <Select
                label="Add role"
                value={role}
                options={ROLE_OPTIONS}
                onChange={(e) => {
                  setRole(e.target.value);
                  if (e.target.value === 'floor' && site === ALL_LOCATIONS) setSite('');
                }}
              />
              <Select
                label="At warehouse"
                value={site}
                placeholder="Choose…"
                options={warehouseOptions(warehouses, role)}
                onChange={(e) => setSite(e.target.value)}
              />
            </div>
            <div className="wms-form-actions">
              <button
                type="button"
                className="wms-btn primary"
                disabled={grantState.isLoading}
                onClick={() => void addRole()}
              >
                Add role
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
