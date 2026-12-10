import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  useCreateWarehouseMutation,
  useUpdateWarehouseMutation,
  useWarehouseQuery,
} from '../../api/warehouseApi';
import type { WarehouseInput } from '../../api/types';
import {
  Checkbox,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  TextInput,
  useToast,
} from '../../components';
import { options } from '../page-utils';
import {
  EMPTY_WAREHOUSE,
  LOCATION_KINDS,
  SUB_KINDS,
  WarehouseForm,
  validateWarehouse,
} from './setup-utils';

/** Create or edit a location (task.md P2-FE-01: `/locations/new`, `/locations/:id/edit`). */
export function WarehouseFormPage(): JSX.Element {
  const { id } = useParams();
  const creating = !id;
  const navigate = useNavigate();
  const toast = useToast();
  const existing = useWarehouseQuery(id ?? '', { skip: creating });
  const [create, createState] = useCreateWarehouseMutation();
  const [update, updateState] = useUpdateWarehouseMutation();
  const [form, setForm] = useState<WarehouseForm>(EMPTY_WAREHOUSE);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const w = existing.data;
    if (!w) return;
    setForm({
      code: w.code,
      name: w.name,
      kind: w.kind,
      subKind: w.subKind ?? '',
      line1: w.address?.line1 ?? '',
      line2: w.address?.line2 ?? '',
      city: w.address?.city ?? '',
      state: w.address?.state ?? '',
      gstin: w.gstin ?? '',
      stateCode: w.stateCode ?? '',
      pincode: w.pincode ?? '',
      timezone: w.timezone,
      isSellable: w.isSellable,
    });
  }, [existing.data]);

  const field = (key: keyof WarehouseForm) => ({
    value: form[key] as string,
    error: errors[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const found = validateWarehouse(form, creating);
    setErrors(found);
    if (Object.keys(found).length) return;
    const address = Object.fromEntries(
      Object.entries({
        line1: form.line1,
        line2: form.line2,
        city: form.city,
        state: form.state,
      }).filter(([, v]) => v.trim()),
    );
    const body: WarehouseInput = {
      name: form.name.trim(),
      address,
      ...(form.gstin ? { gstin: form.gstin } : {}),
      ...(form.stateCode ? { stateCode: form.stateCode } : {}),
      ...(form.pincode ? { pincode: form.pincode } : {}),
      timezone: form.timezone,
    };
    const result = creating
      ? await create({
          ...body,
          code: form.code,
          kind: form.kind as WarehouseInput['kind'],
          ...(form.subKind ? { subKind: form.subKind } : {}),
          isSellable: form.isSellable,
        })
      : await update({ id: id!, data: { ...body, version: existing.data!.version } });
    if ('error' in result) {
      const message = (result.error as { message: string }).message;
      if (message.startsWith('DUPLICATE_CODE')) setErrors({ code: 'That code is already used.' });
      toast(message, 'error');
      return;
    }
    toast(creating ? `Location ${form.code} created` : 'Location saved', 'success');
    navigate(`/warehouse/setup/locations/${result.data.id}`);
  };

  if (!creating && existing.error)
    return (
      <ErrorState message={existing.error.message ?? 'Request failed'} onRetry={existing.refetch} />
    );
  if (!creating && !existing.data) return <Skeleton lines={6} />;
  const saving = createState.isLoading || updateState.isLoading;

  return (
    <>
      <PageHeader
        title={creating ? 'New location' : `Edit ${form.code}`}
        crumbs={[
          { label: 'Setup', to: '/warehouse/setup' },
          { label: 'Locations', to: '/warehouse/setup/locations' },
          { label: creating ? 'New' : form.code },
        ]}
      />
      <form className="wms-card" onSubmit={submit} noValidate>
        <div className="wms-form-grid">
          <TextInput
            label="Code"
            {...field('code')}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
            disabled={!creating}
            hint="Shown on labels and documents; cannot change later."
          />
          <TextInput label="Name" {...field('name')} />
          <Select
            label="Kind"
            {...field('kind')}
            disabled={!creating}
            options={options(LOCATION_KINDS)}
          />
          <Select
            label="Sub-kind"
            {...field('subKind')}
            disabled={!creating}
            placeholder="None"
            options={options(SUB_KINDS)}
          />
          <TextInput label="Address line 1" {...field('line1')} />
          <TextInput label="Address line 2" {...field('line2')} />
          <TextInput label="City" {...field('city')} />
          <TextInput label="State" {...field('state')} />
          <TextInput
            label="GSTIN"
            {...field('gstin')}
            onChange={(e) => setForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))}
          />
          <TextInput label="GST state code" {...field('stateCode')} />
          <TextInput label="Pincode" {...field('pincode')} />
          <TextInput label="Timezone" {...field('timezone')} />
        </div>
        {creating && (
          <Checkbox
            label="Stock here is sellable"
            checked={form.isSellable}
            onChange={(e) => setForm((f) => ({ ...f, isSellable: e.target.checked }))}
          />
        )}
        <div className="wms-form-actions">
          <Link
            className="wms-btn"
            to={creating ? '/warehouse/setup/locations' : `/warehouse/setup/locations/${id}`}
          >
            Cancel
          </Link>
          <button type="submit" className="wms-btn primary" disabled={saving}>
            {saving ? 'Saving…' : creating ? 'Create location' : 'Save changes'}
          </button>
        </div>
      </form>
    </>
  );
}
