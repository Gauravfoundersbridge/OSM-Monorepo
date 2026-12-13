import { useState } from 'react';
import {
  useCategoriesQuery,
  usePutawayRulesQuery,
  useSavePutawayRuleMutation,
  useZonesQuery,
} from '../../api/warehouseApi';
import type { PutawayRule, PutawayTarget } from '../../api/types';
import {
  Checkbox,
  Drawer,
  EmptyState,
  ErrorState,
  NumberInput,
  PageHeader,
  Select,
  Skeleton,
  StatusBadge,
  TextInput,
  usePermission,
} from '../../components';
import { BinPicker } from '../inventory/InventoryKit';
import { useResultToast } from '../inventory/inventory-utils';
import { ITEM_CLASSES, options } from '../page-utils';
import { RequireLocation } from '../RequireLocation';
import { describeConditions } from './setup-utils';

const TARGETS: { value: PutawayTarget; label: string }[] = [
  { value: 'zone', label: 'A zone (pick or bulk)' },
  { value: 'fixed_bin', label: 'One fixed bin' },
  { value: 'same_sku_bin', label: 'Bins already holding the SKU' },
  { value: 'nearest_empty', label: 'Nearest empty bin' },
  { value: 'bulk_or_pick', label: 'Pick face first, then bulk' },
];

/** Put-away rules per warehouse, tried in priority order (task.md §7.6, spec §6.4). */
export function PutawayRulesPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Put-away rules"
        subtitle="Where received stock should go. The first matching rule with room wins; with no match, stock goes to bins already holding the SKU, then the pick face, then bulk."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Put-away rules' }]}
      />
      <RequireLocation>
        {(locationId) => <Rules key={locationId} locationId={locationId} />}
      </RequireLocation>
    </>
  );
}

function Rules({ locationId }: { locationId: string }): JSX.Element {
  const canManage = usePermission('wms.setup.manage');
  const { data, error, refetch, isLoading } = usePutawayRulesQuery(locationId);
  const [editing, setEditing] = useState<PutawayRule | 'new' | null>(null);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !data) return <Skeleton lines={5} />;

  return (
    <div className="wms-card">
      {canManage && (
        <div className="wms-form-actions">
          <button type="button" className="wms-btn primary" onClick={() => setEditing('new')}>
            New rule
          </button>
        </div>
      )}
      {data.length === 0 ? (
        <EmptyState title="No put-away rules">
          Stock goes to bins already holding the SKU, then the pick face, then bulk.
        </EmptyState>
      ) : (
        <table className="wms-table">
          <thead>
            <tr>
              <th className="num">Priority</th>
              <th>Rule</th>
              <th>When</th>
              <th>Put it in</th>
              <th>Status</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.id}>
                <td className="num">{r.priority}</td>
                <td>{r.name}</td>
                <td>{describeConditions(r)}</td>
                <td>
                  {TARGETS.find((t) => t.value === r.targetKind)?.label}
                  {r.targetZoneCode && <div className="wms-muted">Zone {r.targetZoneCode}</div>}
                  {r.targetBinCode && <div className="wms-muted">Bin {r.targetBinCode}</div>}
                </td>
                <td>
                  <StatusBadge status={r.isActive ? 'active' : 'inactive'} />
                </td>
                {canManage && (
                  <td>
                    <button type="button" className="wms-btn small" onClick={() => setEditing(r)}>
                      Edit
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <RuleDrawer
          locationId={locationId}
          rule={editing === 'new' ? null : editing}
          nextPriority={(data.at(-1)?.priority ?? 0) + 10}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function RuleDrawer({
  locationId,
  rule,
  nextPriority,
  onClose,
}: {
  locationId: string;
  rule: PutawayRule | null;
  nextPriority: number;
  onClose: () => void;
}): JSX.Element {
  const report = useResultToast();
  const [save, { isLoading }] = useSavePutawayRuleMutation();
  const { data: zones } = useZonesQuery(locationId);
  const { data: categories } = useCategoriesQuery();
  const c = rule?.conditions ?? {};
  const [form, setForm] = useState({
    name: rule?.name ?? '',
    priority: String(rule?.priority ?? nextPriority),
    targetKind: (rule?.targetKind ?? 'zone') as PutawayTarget,
    targetZoneId: rule?.targetZoneId ?? '',
    targetBinId: rule?.targetBinId ?? '',
    itemClass: c.itemClass ?? '',
    category: c.category ?? '',
    batchTracked: c.batchTracked === undefined ? '' : String(c.batchTracked),
    expiryWithinDays: c.expiryWithinDays === undefined ? '' : String(c.expiryWithinDays),
    minQty: c.minQty === undefined ? '' : String(c.minQty),
    isActive: rule?.isActive ?? true,
  });
  const set = (patch: Partial<typeof form>): void => setForm({ ...form, ...patch });
  const storageZones = (zones ?? []).filter((z) => ['pick', 'bulk'].includes(z.kind));
  const problems = [
    !form.name.trim() && 'Name the rule.',
    !(Number.isInteger(Number(form.priority)) && Number(form.priority) >= 1) &&
      'Priority 1 or more.',
    form.targetKind === 'zone' && !form.targetZoneId && 'Choose the zone.',
    form.targetKind === 'fixed_bin' && !form.targetBinId && 'Choose the bin.',
    form.expiryWithinDays && !/^\d+$/.test(form.expiryWithinDays) && 'Expiry window in whole days.',
    form.minQty && !(Number(form.minQty) > 0) && 'Minimum units above 0.',
  ].filter(Boolean) as string[];

  const submit = async (): Promise<void> => {
    if (problems.length) return;
    const conditions = {
      ...(form.itemClass ? { itemClass: form.itemClass } : {}),
      ...(form.category ? { category: form.category } : {}),
      ...(form.batchTracked ? { batchTracked: form.batchTracked === 'true' } : {}),
      ...(form.expiryWithinDays ? { expiryWithinDays: Number(form.expiryWithinDays) } : {}),
      ...(form.minQty ? { minQty: Number(form.minQty) } : {}),
    };
    const data = {
      name: form.name.trim(),
      priority: Number(form.priority),
      conditions,
      targetKind: form.targetKind,
      targetZoneId: form.targetKind === 'zone' ? form.targetZoneId : rule ? null : undefined,
      targetBinId: form.targetKind === 'fixed_bin' ? form.targetBinId : rule ? null : undefined,
      isActive: form.isActive,
      ...(rule ? { version: rule.version } : { locationId }),
    };
    const result = await save({ id: rule?.id, data });
    if (report(result, rule ? 'Rule saved' : 'Rule created')) onClose();
  };

  return (
    <Drawer
      open
      title={rule ? `Edit ${rule.name}` : 'New put-away rule'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={isLoading || problems.length > 0}
            onClick={submit}
          >
            Save rule
          </button>
        </>
      }
    >
      <TextInput label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
      <NumberInput
        label="Priority"
        hint="Lower numbers are tried first."
        value={form.priority}
        onChange={(e) => set({ priority: e.target.value })}
      />
      <h3>When the receipt is…</h3>
      <Select
        label="Item class"
        value={form.itemClass}
        placeholder="Any"
        options={options(ITEM_CLASSES)}
        onChange={(e) => set({ itemClass: e.target.value })}
      />
      <Select
        label="Category"
        value={form.category}
        placeholder="Any"
        options={(categories ?? []).map((cat) => ({ value: cat.category, label: cat.category }))}
        onChange={(e) => set({ category: e.target.value })}
      />
      <Select
        label="Batch tracking"
        value={form.batchTracked}
        placeholder="Either"
        options={[
          { value: 'true', label: 'Batch-tracked SKUs' },
          { value: 'false', label: 'SKUs without batches' },
        ]}
        onChange={(e) => set({ batchTracked: e.target.value })}
      />
      <NumberInput
        label="Expiring within (days)"
        hint="Short-dated stock, e.g. to the pick face to sell first."
        value={form.expiryWithinDays}
        onChange={(e) => set({ expiryWithinDays: e.target.value })}
      />
      <NumberInput
        label="At least (units)"
        hint="Large receipts, e.g. straight to bulk."
        value={form.minQty}
        onChange={(e) => set({ minQty: e.target.value })}
      />
      <h3>Put it in</h3>
      <Select
        label="Target"
        value={form.targetKind}
        options={TARGETS}
        onChange={(e) => set({ targetKind: e.target.value as PutawayTarget })}
      />
      {form.targetKind === 'zone' && (
        <Select
          label="Zone"
          value={form.targetZoneId}
          placeholder="Choose a pick or bulk zone"
          options={storageZones.map((z) => ({ value: z.id, label: `${z.code} — ${z.name}` }))}
          onChange={(e) => set({ targetZoneId: e.target.value })}
        />
      )}
      {form.targetKind === 'fixed_bin' && (
        <BinPicker
          locationId={locationId}
          value={form.targetBinId}
          onChange={(targetBinId) => set({ targetBinId })}
        />
      )}
      <Checkbox
        label="Active"
        checked={form.isActive}
        onChange={(e) => set({ isActive: e.target.checked })}
      />
      {problems.length > 0 && (
        <ul className="wms-problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}
