import { FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  useCloneWarehouseMutation,
  useWarehouseActionMutation,
  useWarehouseQuery,
  useZonesQuery,
} from '../../api/warehouseApi';
import type { Zone } from '../../api/types';
import {
  CapacityBar,
  Column,
  ConfirmDialog,
  DataTable,
  ErrorState,
  KpiCard,
  Modal,
  PageHeader,
  PermissionGate,
  Skeleton,
  StatusBadge,
  TextInput,
  humanise,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatPaise, formatQty } from '../page-utils';

type Action = 'open' | 'close' | 'default-ship-from';

const ACTION_COPY: Record<Action, { title: string; message: string; label: string; done: string }> =
  {
    close: {
      title: 'Close this location?',
      message:
        'A closed location takes no new receipts, picks or transfers. Closing is refused while picked or packed stock is still here.',
      label: 'Close location',
      done: 'Location closed',
    },
    open: {
      title: 'Reopen this location?',
      message: 'The location becomes available for receiving, picking and transfers again.',
      label: 'Reopen',
      done: 'Location reopened',
    },
    'default-ship-from': {
      title: 'Make this the default ship-from?',
      message: 'New orders without a routed location will ship from here.',
      label: 'Set default',
      done: 'Default ship-from updated',
    },
  };

/** Location detail with actions (task.md P2-FE-01, spec §5.1). */
export function WarehouseDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { setLocationId } = useWmsLocation();
  const { data: w, error, refetch } = useWarehouseQuery(id);
  const zones = useZonesQuery(id);
  const [runAction, actionState] = useWarehouseActionMutation();
  const [clone, cloneState] = useCloneWarehouseMutation();
  const [pending, setPending] = useState<Action | null>(null);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneForm, setCloneForm] = useState({ code: '', name: '' });

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (!w) return <Skeleton lines={8} />;

  const confirm = async (): Promise<void> => {
    if (!pending) return;
    const result = await runAction({ id, action: pending });
    if ('error' in result) toast((result.error as { message: string }).message, 'error');
    else toast(ACTION_COPY[pending].done, 'success');
    setPending(null);
  };

  const submitClone = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await clone({ id, ...cloneForm });
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    toast(`Cloned to ${result.data.code}`, 'success');
    setCloneOpen(false);
    navigate(`/warehouse/setup/locations/${result.data.id}`);
  };

  const p = w.profile;
  const address = Object.values(w.address ?? {})
    .filter(Boolean)
    .join(', ');
  const zoneColumns: Column<Zone>[] = [
    { key: 'code', header: 'Code', render: (z) => z.code },
    { key: 'name', header: 'Name', render: (z) => z.name },
    { key: 'kind', header: 'Kind', render: (z) => humanise(z.kind) },
    { key: 'temp', header: 'Temperature', render: (z) => humanise(z.temperatureClass) },
    { key: 'bins', header: 'Bins', numeric: true, render: (z) => formatQty(z.binCount) },
    {
      key: 'util',
      header: 'Utilisation',
      render: (z) => <CapacityBar used={z.usedUnits} capacity={z.capacityUnits} />,
    },
    { key: 'status', header: 'Status', render: (z) => <StatusBadge status={z.status} /> },
  ];

  return (
    <>
      <PageHeader
        title={`${w.code} · ${w.name}`}
        subtitle={
          <>
            <StatusBadge status={w.status} /> {humanise(w.subKind ?? w.kind)}
            {w.isDefaultShipFrom && (
              <>
                {' '}
                <StatusBadge status="default" tone="blue" label="Default ship-from" />
              </>
            )}
          </>
        }
        crumbs={[
          { label: 'Setup', to: '/warehouse/setup' },
          { label: 'Locations', to: '/warehouse/setup/locations' },
          { label: w.code },
        ]}
        actions={
          <PermissionGate permission="wms.setup.manage">
            <Link className="wms-btn" to={`/warehouse/setup/locations/${id}/edit`}>
              Edit
            </Link>
            <button type="button" className="wms-btn" onClick={() => setCloneOpen(true)}>
              Clone
            </button>
            {w.status === 'active' && !w.isDefaultShipFrom && w.kind === 'warehouse' && (
              <button
                type="button"
                className="wms-btn"
                onClick={() => setPending('default-ship-from')}
              >
                Set default ship-from
              </button>
            )}
            {w.status === 'active' ? (
              <button type="button" className="wms-btn danger" onClick={() => setPending('close')}>
                Close
              </button>
            ) : (
              <button type="button" className="wms-btn primary" onClick={() => setPending('open')}>
                Reopen
              </button>
            )}
          </PermissionGate>
        }
      />
      <div className="wms-grid">
        <KpiCard label="Zones" value={formatQty(w.zoneCount)} />
        <KpiCard
          label="Bins"
          value={formatQty(w.binCount)}
          hint={`${formatQty(w.blockedBinCount)} blocked`}
        />
        <KpiCard label="SKUs stocked" value={formatQty(w.skuCount)} />
        <KpiCard label="Units on hand" value={formatQty(w.onHandQty)} />
      </div>
      <div className="wms-two-col">
        <section className="wms-card">
          <h2>Details</h2>
          <dl className="wms-dl">
            <dt>Address</dt>
            <dd>{address || '—'}</dd>
            <dt>Pincode</dt>
            <dd>{w.pincode ?? '—'}</dd>
            <dt>GSTIN</dt>
            <dd>{w.gstin ?? '—'}</dd>
            <dt>GST state code</dt>
            <dd>{w.stateCode ?? '—'}</dd>
            <dt>Timezone</dt>
            <dd>{w.timezone}</dd>
            <dt>Sellable</dt>
            <dd>{w.isSellable ? 'Yes' : 'No'}</dd>
          </dl>
        </section>
        <section className="wms-card">
          <h2>
            Thresholds{' '}
            <Link
              className="wms-muted"
              to="/warehouse/setup/thresholds"
              onClick={() => setLocationId(id)}
            >
              edit
            </Link>
          </h2>
          {p ? (
            <dl className="wms-dl">
              <dt>QC policy</dt>
              <dd>{humanise(p.qcPolicy)}</dd>
              <dt>Pack weight tolerance</dt>
              <dd>{p.weightTolerancePct}%</dd>
              <dt>Pack photo required</dt>
              <dd>{p.photoRequired ? 'Yes' : 'No'}</dd>
              <dt>Adjustment approval above</dt>
              <dd>{formatPaise(p.adjustmentApprovalPaise)}</dd>
              <dt>Owner approval above</dt>
              <dd>{formatPaise(p.adjustmentOwnerApprovalPaise)}</dd>
              <dt>Count variance tolerance</dt>
              <dd>{p.countVariancePct}%</dd>
              <dt>Reservation expiry</dt>
              <dd>{p.reservationExpiryHours} h</dd>
              <dt>Strict FEFO</dt>
              <dd>{p.strictFefo ? 'Yes' : 'No'}</dd>
            </dl>
          ) : (
            <p className="wms-muted">No operating profile (non-warehouse location).</p>
          )}
        </section>
      </div>
      <section className="wms-card">
        <h2>
          Zones{' '}
          <Link className="wms-muted" to="/warehouse/setup/zones" onClick={() => setLocationId(id)}>
            manage
          </Link>
        </h2>
        {zones.error ? (
          <ErrorState message={zones.error.message ?? 'Request failed'} onRetry={zones.refetch} />
        ) : (
          <DataTable
            columns={zoneColumns}
            rows={zones.data}
            rowKey={(z) => z.id}
            loading={zones.isLoading}
            emptyTitle="No zones yet"
          />
        )}
      </section>

      <ConfirmDialog
        open={pending !== null}
        title={pending ? ACTION_COPY[pending].title : ''}
        message={pending ? ACTION_COPY[pending].message : ''}
        confirmLabel={
          actionState.isLoading ? 'Working…' : pending ? ACTION_COPY[pending].label : ''
        }
        danger={pending === 'close'}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
      <Modal
        open={cloneOpen}
        title={`Clone ${w.code}`}
        onClose={() => setCloneOpen(false)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setCloneOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              form="clone-form"
              className="wms-btn primary"
              disabled={cloneState.isLoading || !cloneForm.code || !cloneForm.name}
            >
              Clone
            </button>
          </>
        }
      >
        <form id="clone-form" onSubmit={submitClone}>
          <p className="wms-muted">
            Copies the profile, thresholds and zones. Bins and stock are not copied.
          </p>
          <TextInput
            label="New code"
            value={cloneForm.code}
            onChange={(e) => setCloneForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
          />
          <TextInput
            label="New name"
            value={cloneForm.name}
            onChange={(e) => setCloneForm((f) => ({ ...f, name: e.target.value }))}
          />
        </form>
      </Modal>
    </>
  );
}
