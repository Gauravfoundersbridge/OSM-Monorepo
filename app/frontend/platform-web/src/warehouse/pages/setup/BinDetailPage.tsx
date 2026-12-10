import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  fetchBinLabels,
  useBinQuery,
  useBinTypesQuery,
  useBlockBinMutation,
  useReasonCodesQuery,
  useUpdateBinMutation,
} from '../../api/warehouseApi';
import type { BinContent, BinDetail } from '../../api/types';
import {
  CapacityBar,
  Checkbox,
  Column,
  ConfirmDialog,
  DataTable,
  Drawer,
  ErrorState,
  ExpiryBadge,
  NumberInput,
  PageHeader,
  PermissionGate,
  Select,
  Skeleton,
  StatusBadge,
  humanise,
  useToast,
} from '../../components';
import { deliverLabels, formatDateTime, formatQty, options } from '../page-utils';
import { TEMPERATURE_CLASSES } from './setup-utils';

interface BinForm {
  binTypeId: string;
  pickSequence: string;
  capacityUnits: string;
  temperatureClass: string;
  isPickable: boolean;
  isReceivable: boolean;
  mixedSkuAllowed: boolean;
  mixedBatchAllowed: boolean;
}

function toForm(b: BinDetail): BinForm {
  return {
    binTypeId: b.binTypeId,
    pickSequence: String(b.pickSequence),
    capacityUnits: b.capacityUnits ? String(b.capacityUnits) : '',
    temperatureClass: b.temperatureClass,
    isPickable: b.isPickable,
    isReceivable: b.isReceivable,
    mixedSkuAllowed: b.mixedSkuAllowed,
    mixedBatchAllowed: b.mixedBatchAllowed,
  };
}

/** Bin detail: contents, history, edit, block/unblock and label (task.md P2-FE-03). */
export function BinDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const toast = useToast();
  const { data: bin, error, refetch } = useBinQuery(id);
  const binTypes = useBinTypesQuery();
  const reasons = useReasonCodesQuery('block');
  const [block, blockState] = useBlockBinMutation();
  const [update, updateState] = useUpdateBinMutation();
  const [confirming, setConfirming] = useState(false);
  const [form, setForm] = useState<BinForm | null>(null);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (!bin) return <Skeleton lines={8} />;
  const blocked = bin.status === 'blocked';

  const toggleBlock = async (reasonCode?: string): Promise<void> => {
    const result = await block({ id, blocked: !blocked, reasonCode: reasonCode ?? '' });
    if ('error' in result) toast((result.error as { message: string }).message, 'error');
    else toast(blocked ? `${bin.code} unblocked` : `${bin.code} blocked`, 'success');
    setConfirming(false);
  };

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!form) return;
    const result = await update({
      id,
      data: {
        version: bin.version,
        binTypeId: form.binTypeId,
        pickSequence: Number(form.pickSequence || 0),
        ...(form.capacityUnits ? { capacityUnits: Number(form.capacityUnits) } : {}),
        temperatureClass: form.temperatureClass,
        isPickable: form.isPickable,
        isReceivable: form.isReceivable,
        mixedSkuAllowed: form.mixedSkuAllowed,
        mixedBatchAllowed: form.mixedBatchAllowed,
      },
    });
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    toast('Bin saved', 'success');
    setForm(null);
  };

  const label = async (format: 'html' | 'zpl'): Promise<void> => {
    try {
      await deliverLabels(fetchBinLabels, [id], format);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not generate label', 'error');
    }
  };

  const contentColumns: Column<BinContent>[] = [
    {
      key: 'sku',
      header: 'SKU',
      render: (c) => <Link to={`/warehouse/catalogue/skus/${c.skuId}`}>{c.skuCode}</Link>,
    },
    { key: 'name', header: 'Name', render: (c) => c.skuName },
    { key: 'batch', header: 'Batch', render: (c) => c.batchNo ?? '—' },
    {
      key: 'expiry',
      header: 'Expiry',
      render: (c) => (c.expiresOn ? <ExpiryBadge expiresOn={c.expiresOn} /> : '—'),
    },
    { key: 'state', header: 'State', render: (c) => <StatusBadge status={c.state} /> },
    { key: 'qty', header: 'Qty', numeric: true, render: (c) => formatQty(c.qty) },
    { key: 'moved', header: 'Last movement', render: (c) => formatDateTime(c.lastMovementAt) },
  ];
  const location = [
    bin.aisle && `Aisle ${bin.aisle}`,
    bin.rack && `Rack ${bin.rack}`,
    bin.shelf && `Shelf ${bin.shelf}`,
    bin.position && `Position ${bin.position}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <PageHeader
        title={`Bin ${bin.code}`}
        subtitle={
          <>
            <StatusBadge status={bin.status} />{' '}
            {bin.blockReason && (
              <span className="wms-muted">Reason: {humanise(bin.blockReason)}</span>
            )}
          </>
        }
        crumbs={[
          { label: 'Setup', to: '/warehouse/setup' },
          { label: 'Bins', to: '/warehouse/setup/bins' },
          { label: bin.code },
        ]}
        actions={
          <>
            <button type="button" className="wms-btn" onClick={() => label('html')}>
              Print label
            </button>
            <PermissionGate permission="wms.setup.manage">
              <button type="button" className="wms-btn" onClick={() => setForm(toForm(bin))}>
                Edit
              </button>
              <button
                type="button"
                className={`wms-btn ${blocked ? 'primary' : 'danger'}`}
                onClick={() => setConfirming(true)}
              >
                {blocked ? 'Unblock' : 'Block'}
              </button>
            </PermissionGate>
          </>
        }
      />
      <div className="wms-two-col">
        <section className="wms-card">
          <h2>Bin</h2>
          <dl className="wms-dl">
            <dt>Zone</dt>
            <dd>
              {bin.zoneCode} ({humanise(bin.zoneKind)})
            </dd>
            <dt>Position</dt>
            <dd>{location || '—'}</dd>
            <dt>Barcode</dt>
            <dd>{bin.barcode}</dd>
            <dt>Type</dt>
            <dd>{bin.binTypeCode}</dd>
            <dt>Pick sequence</dt>
            <dd>{formatQty(bin.pickSequence)}</dd>
            <dt>Temperature</dt>
            <dd>{humanise(bin.temperatureClass)}</dd>
            <dt>Rules</dt>
            <dd>
              {[
                bin.isPickable ? 'Pickable' : 'Not pickable',
                bin.isReceivable ? 'receivable' : 'not receivable',
                bin.mixedSkuAllowed ? 'mixed SKUs' : 'single SKU',
                bin.mixedBatchAllowed ? 'mixed batches' : 'single batch',
              ].join(', ')}
            </dd>
            <dt>Last counted</dt>
            <dd>{formatDateTime(bin.lastCountedAt)}</dd>
          </dl>
        </section>
        <section className="wms-card">
          <h2>Capacity</h2>
          {bin.capacityMeasure === 'units' && bin.capacityUnits ? (
            <CapacityBar used={bin.usedUnits} capacity={bin.capacityUnits} />
          ) : (
            <p>
              {Math.round(bin.utilisationPct)}% used by {bin.capacityMeasure}
            </p>
          )}
          <dl className="wms-dl">
            <dt>Units</dt>
            <dd>
              {formatQty(bin.usedUnits)} / {formatQty(bin.capacityUnits)}
            </dd>
            <dt>Volume (cm³)</dt>
            <dd>
              {formatQty(bin.usedVolumeCm3)} / {formatQty(bin.capacityVolumeCm3)}
            </dd>
            <dt>Weight (g)</dt>
            <dd>
              {formatQty(bin.usedWeightG)} / {formatQty(bin.capacityWeightG)}
            </dd>
          </dl>
          {bin.overCapacity && (
            <StatusBadge status="over" tone="red" label="Over capacity (allowed with override)" />
          )}
        </section>
      </div>
      <section className="wms-card">
        <h2>Contents</h2>
        <DataTable
          columns={contentColumns}
          rows={bin.contents}
          rowKey={(c) => `${c.skuId}:${c.batchId ?? ''}:${c.state}`}
          emptyTitle="Bin is empty"
        />
      </section>
      <section className="wms-card">
        <h2>History</h2>
        {bin.history.length ? (
          <ul className="wms-history">
            {bin.history.map((h, i) => (
              <li key={i}>
                <strong>{humanise(h.action.replace(/^bin\./, ''))}</strong>
                {h.reason && <> · {humanise(h.reason)}</>}{' '}
                <span className="wms-muted">{formatDateTime(h.occurredAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wms-muted">No changes recorded.</p>
        )}
      </section>

      <ConfirmDialog
        open={confirming}
        title={blocked ? `Unblock ${bin.code}?` : `Block ${bin.code}?`}
        message={
          blocked
            ? 'The bin becomes available for put-away and picking again.'
            : 'A blocked bin takes no put-away and is skipped by picking. Stock already in it stays.'
        }
        confirmLabel={blockState.isLoading ? 'Working…' : blocked ? 'Unblock' : 'Block bin'}
        danger={!blocked}
        reasons={(reasons.data ?? [])
          .filter((r) => r.isActive)
          .map((r) => ({ code: r.code, label: r.label }))}
        onConfirm={toggleBlock}
        onCancel={() => setConfirming(false)}
      />
      <Drawer
        open={form !== null}
        title={`Edit ${bin.code}`}
        onClose={() => setForm(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setForm(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="bin-form"
              className="wms-btn primary"
              disabled={updateState.isLoading}
            >
              Save
            </button>
          </>
        }
      >
        {form && (
          <form id="bin-form" onSubmit={save} noValidate>
            <Select
              label="Bin type"
              value={form.binTypeId}
              options={(binTypes.data ?? [])
                .filter((t) => t.isActive || t.id === form.binTypeId)
                .map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` }))}
              onChange={(e) => setForm({ ...form, binTypeId: e.target.value })}
            />
            <NumberInput
              label="Pick sequence"
              min={0}
              value={form.pickSequence}
              onChange={(e) => setForm({ ...form, pickSequence: e.target.value })}
            />
            <NumberInput
              label="Capacity override (units)"
              hint="Blank keeps the current setting."
              min={1}
              value={form.capacityUnits}
              onChange={(e) => setForm({ ...form, capacityUnits: e.target.value })}
            />
            <Select
              label="Temperature class"
              value={form.temperatureClass}
              options={options(TEMPERATURE_CLASSES)}
              onChange={(e) => setForm({ ...form, temperatureClass: e.target.value })}
            />
            <Checkbox
              label="Pickable"
              checked={form.isPickable}
              onChange={(e) => setForm({ ...form, isPickable: e.target.checked })}
            />
            <Checkbox
              label="Receivable (put-away target)"
              checked={form.isReceivable}
              onChange={(e) => setForm({ ...form, isReceivable: e.target.checked })}
            />
            <Checkbox
              label="Mixed SKUs allowed"
              checked={form.mixedSkuAllowed}
              onChange={(e) => setForm({ ...form, mixedSkuAllowed: e.target.checked })}
            />
            <Checkbox
              label="Mixed batches allowed"
              checked={form.mixedBatchAllowed}
              onChange={(e) => setForm({ ...form, mixedBatchAllowed: e.target.checked })}
            />
          </form>
        )}
      </Drawer>
    </>
  );
}
