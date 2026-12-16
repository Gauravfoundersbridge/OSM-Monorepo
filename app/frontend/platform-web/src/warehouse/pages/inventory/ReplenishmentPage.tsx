import { useState } from 'react';
import {
  useGenerateReplenishmentMutation,
  useReplenishmentRulesQuery,
  useSaveReplenishmentRuleMutation,
} from '../../api/warehouseApi';
import type { GenerateResult, ReplenishmentRule } from '../../api/types';
import {
  Checkbox,
  Column,
  DataTable,
  ErrorState,
  Modal,
  NumberInput,
  PageHeader,
  StatusBadge,
  Tabs,
  usePermission,
} from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatQty, useListParams } from '../page-utils';
import { MoveTasksTable } from './MovesPage';
import { BinPicker, InventoryNav, SkuPicker } from './InventoryKit';
import { useResultToast } from './inventory-utils';

type Editing = ReplenishmentRule | 'new' | null;

function RuleDialog({
  locationId,
  editing,
  onClose,
}: {
  locationId: string;
  editing: Editing;
  onClose: () => void;
}): JSX.Element {
  const [save, { isLoading }] = useSaveReplenishmentRuleMutation();
  const report = useResultToast();
  const [binId, setBinId] = useState('');
  const [skuId, setSkuId] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [active, setActive] = useState(true);
  const [seen, setSeen] = useState<Editing>(null);
  if (editing !== seen) {
    setSeen(editing);
    const rule = editing && editing !== 'new' ? editing : null;
    setBinId(rule?.binId ?? '');
    setSkuId(rule?.skuId ?? '');
    setMin(rule ? String(rule.minQty) : '');
    setMax(rule ? String(rule.maxQty) : '');
    setActive(rule?.isActive ?? true);
  }
  const minN = Number(min);
  const maxN = Number(max);
  const rangeError = min && max && maxN <= minN ? 'Max must be above min' : undefined;
  const valid = binId && skuId && min !== '' && max !== '' && minN >= 0 && !rangeError;
  const submit = async (): Promise<void> => {
    if (!valid) return;
    const result =
      editing === 'new'
        ? await save({ data: { locationId, binId, skuId, minQty: minN, maxQty: maxN } })
        : await save({
            id: (editing as ReplenishmentRule).id,
            data: {
              minQty: minN,
              maxQty: maxN,
              isActive: active,
              version: (editing as ReplenishmentRule).version,
            },
          });
    if (report(result, 'Replenishment rule saved')) onClose();
  };
  return (
    <Modal
      open={editing !== null}
      title={editing === 'new' ? 'New replenishment rule' : 'Edit replenishment rule'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={!valid || isLoading}
            onClick={submit}
          >
            Save
          </button>
        </>
      }
    >
      {editing === 'new' ? (
        <>
          <BinPicker
            locationId={locationId}
            label="Pick-face bin"
            pickableOnly
            value={binId}
            onChange={setBinId}
          />
          <SkuPicker value={skuId} onChange={(id) => setSkuId(id)} />
        </>
      ) : (
        editing && (
          <p>
            <strong>{editing.skuCode}</strong> in <strong>{editing.binCode}</strong>
          </p>
        )
      )}
      <NumberInput
        label="Min (trigger at or below)"
        min={0}
        value={min}
        onChange={(e) => setMin(e.target.value)}
      />
      <NumberInput
        label="Max (fill up to)"
        min={1}
        value={max}
        error={rangeError}
        onChange={(e) => setMax(e.target.value)}
      />
      {editing !== 'new' && (
        <Checkbox label="Active" checked={active} onChange={(e) => setActive(e.target.checked)} />
      )}
    </Modal>
  );
}

function Rules({ locationId }: { locationId: string }): JSX.Element {
  const [belowOnly, setBelowOnly] = useState(false);
  const { data, isFetching, error, refetch } = useReplenishmentRulesQuery({
    location_id: locationId,
    below_min: belowOnly ? 'true' : undefined,
    page_size: 200,
  });
  const canManage = usePermission('wms.setup.manage');
  const [editing, setEditing] = useState<Editing>(null);

  const columns: Column<ReplenishmentRule>[] = [
    { key: 'bin', header: 'Pick face', render: (r) => r.binCode },
    {
      key: 'sku',
      header: 'SKU',
      render: (r) => (
        <>
          {r.skuCode} <span className="wms-muted">{r.skuName}</span>
        </>
      ),
    },
    { key: 'current', header: 'In bin', numeric: true, render: (r) => formatQty(r.currentQty) },
    { key: 'min', header: 'Min', numeric: true, render: (r) => formatQty(r.minQty) },
    { key: 'max', header: 'Max', numeric: true, render: (r) => formatQty(r.maxQty) },
    {
      key: 'open',
      header: 'On open tasks',
      numeric: true,
      render: (r) => formatQty(r.openTaskQty),
    },
    {
      key: 'state',
      header: 'State',
      render: (r) =>
        !r.isActive ? (
          <StatusBadge status="inactive" tone="grey" />
        ) : r.belowMin ? (
          <StatusBadge status="below_min" tone="red" label="Below min" />
        ) : (
          <StatusBadge status="ok" tone="green" label="OK" />
        ),
    },
    {
      key: 'actions',
      header: '',
      render: (r) =>
        canManage ? (
          <button type="button" className="wms-btn" onClick={() => setEditing(r)}>
            Edit
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <div className="wms-toolbar">
        <Checkbox
          label="Below min only"
          checked={belowOnly}
          onChange={(e) => setBelowOnly(e.target.checked)}
        />
        {canManage && (
          <button type="button" className="wms-btn" onClick={() => setEditing('new')}>
            New rule
          </button>
        )}
      </div>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isFetching && !data}
          emptyTitle="No replenishment rules"
          emptyHint="Set a min and max on a pick-face bin for a SKU; tasks are generated when it drops to min."
        />
      )}
      <RuleDialog locationId={locationId} editing={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function Replenishment({ locationId }: { locationId: string }): JSX.Element {
  const list = useListParams({ sort: 'created_at:desc' });
  const view = list.get('view') || 'tasks';
  const canGenerate = usePermission('wms.stock.move');
  const [generate, { isLoading }] = useGenerateReplenishmentMutation();
  const report = useResultToast();
  const [last, setLast] = useState<GenerateResult | null>(null);
  const run = async (): Promise<void> => {
    const result = await generate(locationId);
    if ('data' in result && result.data) {
      const r = result.data;
      report(
        result,
        `${r.tasksCreated} replenishment task(s) created from ${r.belowMin} rule(s) below min`,
      );
      setLast(r);
    } else report(result, '');
  };
  return (
    <>
      <div className="wms-toolbar">
        {canGenerate && (
          <button type="button" className="wms-btn primary" disabled={isLoading} onClick={run}>
            {isLoading ? 'Checking…' : 'Generate tasks now'}
          </button>
        )}
        {last && last.short.length > 0 && (
          <span role="status" className="wms-muted">
            Not enough bulk stock for:{' '}
            {last.short
              .map((s) => `${s.skuCode} → ${s.binCode} (short ${formatQty(s.shortQty)})`)
              .join(', ')}
          </span>
        )}
      </div>
      <Tabs
        label="Replenishment view"
        tabs={[
          { value: 'tasks', label: 'Tasks' },
          { value: 'rules', label: 'Min / max rules' },
        ]}
        value={view as 'tasks' | 'rules'}
        onChange={(v) => list.set({ view: v })}
      />
      {view === 'rules' ? (
        <Rules locationId={locationId} />
      ) : (
        <MoveTasksTable list={list} kind="replenishment" />
      )}
    </>
  );
}

/** Min / max replenishment (P4-FE-05, spec §7.6): rules, generated tasks and execution. */
export function ReplenishmentPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Replenishment"
        subtitle="Pick faces are topped up from bulk (FEFO for expiry-tracked SKUs) when they drop to their minimum."
        crumbs={[{ label: 'Inventory' }, { label: 'Replenishment' }]}
      />
      <InventoryNav />
      <RequireLocation>{(locationId) => <Replenishment locationId={locationId} />}</RequireLocation>
    </>
  );
}
