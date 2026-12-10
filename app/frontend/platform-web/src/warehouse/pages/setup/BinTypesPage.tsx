import { FormEvent, useState } from 'react';
import { useBinTypesQuery, useSaveBinTypeMutation } from '../../api/warehouseApi';
import type { BinType } from '../../api/types';
import {
  Checkbox,
  Column,
  DataTable,
  Drawer,
  ErrorState,
  NumberInput,
  PageHeader,
  PermissionGate,
  Select,
  StatusBadge,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { formatQty, options } from '../page-utils';
import { BIN_TYPE_KINDS, CAPACITY_MEASURES } from './setup-utils';

type BinTypeForm = Record<
  | 'code'
  | 'name'
  | 'kind'
  | 'lengthMm'
  | 'widthMm'
  | 'heightMm'
  | 'defaultCapacityUnits'
  | 'defaultCapacityVolumeCm3'
  | 'defaultCapacityWeightG'
  | 'capacityMeasure',
  string
> & { isActive: boolean };

const NEW_TYPE: BinTypeForm = {
  code: '',
  name: '',
  kind: 'shelf',
  lengthMm: '',
  widthMm: '',
  heightMm: '',
  defaultCapacityUnits: '',
  defaultCapacityVolumeCm3: '',
  defaultCapacityWeightG: '',
  capacityMeasure: 'units',
  isActive: true,
};

const str = (v: number | string | null): string => (v === null || v === undefined ? '' : String(v));

function dimensions(t: BinType): string {
  if (!t.lengthMm || !t.widthMm || !t.heightMm) return '—';
  return `${t.lengthMm} × ${t.widthMm} × ${t.heightMm} mm`;
}

function capacity(t: BinType): string {
  if (t.capacityMeasure === 'volume')
    return t.defaultCapacityVolumeCm3 ? `${formatQty(t.defaultCapacityVolumeCm3)} cm³` : '—';
  if (t.capacityMeasure === 'weight')
    return t.defaultCapacityWeightG
      ? `${formatQty(Number(t.defaultCapacityWeightG) / 1000)} kg`
      : '—';
  return t.defaultCapacityUnits ? `${formatQty(t.defaultCapacityUnits)} units` : '—';
}

/** Bin types with dimensions and default capacity (task.md P2-FE-02, spec §5.2). */
export function BinTypesPage(): JSX.Element {
  const toast = useToast();
  const canManage = usePermission('wms.setup.manage');
  const { data, isLoading, error, refetch } = useBinTypesQuery();
  const [save, saveState] = useSaveBinTypeMutation();
  const [editing, setEditing] = useState<BinType | 'new' | null>(null);
  const [form, setForm] = useState<BinTypeForm>(NEW_TYPE);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const openForm = (t: BinType | 'new'): void => {
    setErrors({});
    setEditing(t);
    setForm(
      t === 'new'
        ? NEW_TYPE
        : {
            code: t.code,
            name: t.name,
            kind: t.kind,
            lengthMm: str(t.lengthMm),
            widthMm: str(t.widthMm),
            heightMm: str(t.heightMm),
            defaultCapacityUnits: str(t.defaultCapacityUnits),
            defaultCapacityVolumeCm3: str(t.defaultCapacityVolumeCm3),
            defaultCapacityWeightG: str(t.defaultCapacityWeightG),
            capacityMeasure: t.capacityMeasure,
            isActive: t.isActive,
          },
    );
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!editing) return;
    const found: Record<string, string> = {};
    if (editing === 'new' && !/^[A-Z0-9-]{1,32}$/.test(form.code))
      found.code = 'Use capital letters, digits or dashes.';
    if (!form.name.trim()) found.name = 'Name is required.';
    const capacityKey = {
      units: 'defaultCapacityUnits',
      volume: 'defaultCapacityVolumeCm3',
      weight: 'defaultCapacityWeightG',
    }[form.capacityMeasure] as keyof BinTypeForm;
    if (!form[capacityKey])
      found[capacityKey] = `Capacity by ${form.capacityMeasure} needs a value.`;
    setErrors(found);
    if (Object.keys(found).length) return;
    const num = (v: string): number | undefined => (v ? Number(v) : undefined);
    const body: Record<string, unknown> = {
      name: form.name.trim(),
      lengthMm: num(form.lengthMm),
      widthMm: num(form.widthMm),
      heightMm: num(form.heightMm),
      defaultCapacityUnits: num(form.defaultCapacityUnits),
      defaultCapacityVolumeCm3: form.defaultCapacityVolumeCm3 || undefined,
      defaultCapacityWeightG: form.defaultCapacityWeightG || undefined,
      capacityMeasure: form.capacityMeasure,
      isActive: form.isActive,
    };
    const result = await save(
      editing === 'new'
        ? { data: { ...body, code: form.code, kind: form.kind } }
        : { id: editing.id, data: { ...body, version: editing.version } },
    );
    if ('error' in result) {
      const message = (result.error as { message: string }).message;
      if (message.startsWith('DUPLICATE_CODE')) setErrors({ code: 'That code is already used.' });
      toast(message, 'error');
      return;
    }
    toast(editing === 'new' ? `Bin type ${form.code} created` : 'Bin type saved', 'success');
    setEditing(null);
  };

  const columns: Column<BinType>[] = [
    { key: 'code', header: 'Code', render: (t) => t.code },
    { key: 'name', header: 'Name', render: (t) => t.name },
    { key: 'kind', header: 'Kind', render: (t) => humanise(t.kind) },
    { key: 'dims', header: 'Dimensions', render: dimensions },
    { key: 'measure', header: 'Capacity by', render: (t) => humanise(t.capacityMeasure) },
    { key: 'capacity', header: 'Default capacity', numeric: true, render: capacity },
    { key: 'bins', header: 'Bins', numeric: true, render: (t) => formatQty(t.binCount) },
    {
      key: 'status',
      header: 'Status',
      render: (t) => (
        <StatusBadge
          status={t.isActive ? 'active' : 'inactive'}
          tone={t.isActive ? 'green' : 'grey'}
        />
      ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '',
            render: (t: BinType) => (
              <button type="button" className="wms-btn" onClick={() => openForm(t)}>
                Edit
              </button>
            ),
          },
        ]
      : []),
  ];

  const set = (key: keyof BinTypeForm) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <>
      <PageHeader
        title="Bin types"
        subtitle="Shared by every warehouse. A bin takes its type's capacity unless it overrides it."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Bin types' }]}
        actions={
          <PermissionGate permission="wms.setup.manage">
            <button type="button" className="wms-btn primary" onClick={() => openForm('new')}>
              New bin type
            </button>
          </PermissionGate>
        }
      />
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(t) => t.id}
          loading={isLoading}
          emptyTitle="No bin types yet"
        />
      )}
      <Drawer
        open={editing !== null}
        title={editing === 'new' ? 'New bin type' : `Edit ${form.code}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="bin-type-form"
              className="wms-btn primary"
              disabled={saveState.isLoading}
            >
              Save
            </button>
          </>
        }
      >
        <form id="bin-type-form" onSubmit={submit} noValidate>
          <TextInput
            label="Code"
            value={form.code}
            error={errors.code}
            disabled={editing !== 'new'}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
          />
          <TextInput label="Name" value={form.name} error={errors.name} onChange={set('name')} />
          <Select
            label="Kind"
            value={form.kind}
            disabled={editing !== 'new'}
            options={options(BIN_TYPE_KINDS)}
            onChange={set('kind')}
          />
          <div className="wms-form-grid three">
            <NumberInput
              label="Length (mm)"
              value={form.lengthMm}
              min={0}
              onChange={set('lengthMm')}
            />
            <NumberInput
              label="Width (mm)"
              value={form.widthMm}
              min={0}
              onChange={set('widthMm')}
            />
            <NumberInput
              label="Height (mm)"
              value={form.heightMm}
              min={0}
              onChange={set('heightMm')}
            />
          </div>
          <Select
            label="Capacity measured by"
            value={form.capacityMeasure}
            options={options(CAPACITY_MEASURES)}
            onChange={set('capacityMeasure')}
          />
          <NumberInput
            label="Default capacity (units)"
            value={form.defaultCapacityUnits}
            error={errors.defaultCapacityUnits}
            min={0}
            onChange={set('defaultCapacityUnits')}
          />
          <NumberInput
            label="Default capacity (cm³)"
            value={form.defaultCapacityVolumeCm3}
            error={errors.defaultCapacityVolumeCm3}
            min={0}
            onChange={set('defaultCapacityVolumeCm3')}
          />
          <NumberInput
            label="Default capacity (grams)"
            value={form.defaultCapacityWeightG}
            error={errors.defaultCapacityWeightG}
            min={0}
            onChange={set('defaultCapacityWeightG')}
          />
          <Checkbox
            label="Active"
            checked={form.isActive}
            onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
          />
        </form>
      </Drawer>
    </>
  );
}
