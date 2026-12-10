import { FormEvent, useState } from 'react';
import { useSaveZoneMutation, useZonesQuery } from '../../api/warehouseApi';
import type { Zone } from '../../api/types';
import {
  CapacityBar,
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
import { RequireLocation } from '../RequireLocation';
import { formatQty, options } from '../page-utils';
import { TEMPERATURE_CLASSES, ZONE_KINDS } from './setup-utils';

interface ZoneForm {
  code: string;
  name: string;
  kind: string;
  temperatureClass: string;
  pickSequenceStart: string;
  isSellableZone: boolean;
}

const NEW_ZONE: ZoneForm = {
  code: '',
  name: '',
  kind: 'pick',
  temperatureClass: 'ambient',
  pickSequenceStart: '',
  isSellableZone: true,
};

/** Zones of the selected warehouse (task.md P2-FE-02, spec §5.2). */
export function ZonesPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Zones"
        subtitle="Areas of the selected warehouse. Stock in non-sellable zones never counts as available."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Zones' }]}
      />
      <RequireLocation>{(locationId) => <ZonesTable locationId={locationId} />}</RequireLocation>
    </>
  );
}

function ZonesTable({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const canManage = usePermission('wms.setup.manage');
  const { data, isLoading, error, refetch } = useZonesQuery(locationId);
  const [save, saveState] = useSaveZoneMutation();
  const [editing, setEditing] = useState<Zone | 'new' | null>(null);
  const [form, setForm] = useState<ZoneForm>(NEW_ZONE);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const openForm = (zone: Zone | 'new'): void => {
    setErrors({});
    setEditing(zone);
    setForm(
      zone === 'new'
        ? NEW_ZONE
        : {
            code: zone.code,
            name: zone.name,
            kind: zone.kind,
            temperatureClass: zone.temperatureClass,
            pickSequenceStart: String(zone.pickSequenceStart ?? ''),
            isSellableZone: zone.isSellableZone,
          },
    );
  };

  const run = async (
    zone: Zone | 'new',
    data: Record<string, unknown>,
    done: string,
  ): Promise<boolean> => {
    const result = await save(
      zone === 'new'
        ? { data: { ...data, locationId } }
        : { id: zone.id, data: { ...data, version: zone.version } },
    );
    if ('error' in result) {
      const message = (result.error as { message: string }).message;
      if (message.startsWith('DUPLICATE_CODE'))
        setErrors({ code: 'That code is already used here.' });
      toast(message, 'error');
      return false;
    }
    toast(done, 'success');
    return true;
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!editing) return;
    const found: Record<string, string> = {};
    if (editing === 'new' && !/^[A-Z0-9-]{1,16}$/.test(form.code))
      found.code = 'Use 1–16 capital letters, digits or dashes.';
    if (!form.name.trim()) found.name = 'Name is required.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const common = {
      name: form.name.trim(),
      temperatureClass: form.temperatureClass,
      isSellableZone: form.isSellableZone,
      ...(form.pickSequenceStart ? { pickSequenceStart: Number(form.pickSequenceStart) } : {}),
    };
    const body = editing === 'new' ? { ...common, code: form.code, kind: form.kind } : common;
    if (await run(editing, body, editing === 'new' ? `Zone ${form.code} created` : 'Zone saved'))
      setEditing(null);
  };

  const columns: Column<Zone>[] = [
    { key: 'code', header: 'Code', render: (z) => z.code },
    { key: 'name', header: 'Name', render: (z) => z.name },
    { key: 'kind', header: 'Kind', render: (z) => humanise(z.kind) },
    { key: 'temperature', header: 'Temperature', render: (z) => humanise(z.temperatureClass) },
    { key: 'sellable', header: 'Sellable', render: (z) => (z.isSellableZone ? 'Yes' : 'No') },
    {
      key: 'pickSeq',
      header: 'Pick seq. from',
      numeric: true,
      render: (z) => formatQty(z.pickSequenceStart),
    },
    {
      key: 'bins',
      header: 'Bins (blocked)',
      numeric: true,
      render: (z) => `${formatQty(z.binCount)} (${formatQty(z.blockedBinCount)})`,
    },
    {
      key: 'util',
      header: 'Utilisation',
      render: (z) => <CapacityBar used={z.usedUnits} capacity={z.capacityUnits} />,
    },
    {
      key: 'status',
      header: 'Status',
      render: (z) => (
        <StatusBadge status={z.status} tone={z.status === 'inactive' ? 'grey' : undefined} />
      ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '',
            render: (z: Zone) => (
              <span className="wms-row-actions">
                <button type="button" className="wms-btn" onClick={() => openForm(z)}>
                  Edit
                </button>
                <button
                  type="button"
                  className="wms-btn"
                  onClick={() =>
                    run(
                      z,
                      { status: z.status === 'active' ? 'inactive' : 'active' },
                      z.status === 'active' ? `${z.code} deactivated` : `${z.code} activated`,
                    )
                  }
                >
                  {z.status === 'active' ? 'Deactivate' : 'Activate'}
                </button>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="wms-toolbar">
        <span className="wms-muted">{data ? `${data.length} zone(s)` : ''}</span>
        <PermissionGate permission="wms.setup.manage">
          <button type="button" className="wms-btn primary" onClick={() => openForm('new')}>
            New zone
          </button>
        </PermissionGate>
      </div>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(z) => z.id}
          loading={isLoading}
          emptyTitle="No zones yet"
          emptyHint="Start with receiving, pick and packing zones."
        />
      )}
      <Drawer
        open={editing !== null}
        title={editing === 'new' ? 'New zone' : `Edit zone ${form.code}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="zone-form"
              className="wms-btn primary"
              disabled={saveState.isLoading}
            >
              Save
            </button>
          </>
        }
      >
        <form id="zone-form" onSubmit={submit} noValidate>
          <TextInput
            label="Code"
            value={form.code}
            error={errors.code}
            disabled={editing !== 'new'}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
          />
          <TextInput
            label="Name"
            value={form.name}
            error={errors.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <Select
            label="Kind"
            value={form.kind}
            disabled={editing !== 'new'}
            options={options(ZONE_KINDS)}
            onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}
          />
          <Select
            label="Temperature class"
            value={form.temperatureClass}
            options={options(TEMPERATURE_CLASSES)}
            onChange={(e) => setForm((f) => ({ ...f, temperatureClass: e.target.value }))}
          />
          <NumberInput
            label="Pick sequence starts at"
            value={form.pickSequenceStart}
            min={0}
            onChange={(e) => setForm((f) => ({ ...f, pickSequenceStart: e.target.value }))}
          />
          <Checkbox
            label="Stock in this zone is sellable"
            checked={form.isSellableZone}
            onChange={(e) => setForm((f) => ({ ...f, isSellableZone: e.target.checked }))}
          />
        </form>
      </Drawer>
    </>
  );
}
