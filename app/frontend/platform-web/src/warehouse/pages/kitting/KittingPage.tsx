import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { KittingKind, KittingOrder } from '../../api/types';
import {
  useCreateKittingOrderMutation,
  useKittingBundlesQuery,
  useKittingOrdersQuery,
} from '../../api/warehouseApi';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  Modal,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  Tabs,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { BinPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatPaise, formatQty, useListParams } from '../page-utils';
import { ActionError, P9Status } from '../P9Kit';
import { rupeesToPaise } from '../p9-utils';
import { RequireLocation } from '../RequireLocation';

type View = 'all' | KittingKind;
const VIEWS: { value: View; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'build', label: 'Build' },
  { value: 'break', label: 'Break' },
];

/**
 * Kitting orders (spec §7.9): build combo packs from components (FEFO, new batch with the
 * earliest component expiry) or break them back into components.
 */
export function KittingPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'created_at:desc' });
  const canExecute = usePermission('wms.kitting.execute');
  const view = (list.get('view') || 'all') as View;
  const [creating, setCreating] = useState(false);
  const { data, isFetching, error, refetch } = useKittingOrdersQuery({
    ...list.query(['q', 'status']),
    location_id: locationId || undefined,
    kind: view === 'all' ? undefined : view,
  });
  const showCost = (data?.data ?? []).some((o) => o.totalCostPaise !== undefined);

  const columns: Column<KittingOrder>[] = [
    {
      key: 'order_no',
      header: 'Order',
      render: (o) => <Link to={`/warehouse/kitting/${o.id}`}>{o.orderNo}</Link>,
    },
    {
      key: 'kind',
      header: 'Kind',
      render: (o) => (
        <StatusBadge
          status={o.kind}
          tone={o.kind === 'build' ? 'blue' : 'purple'}
          label={o.kind === 'build' ? 'Build' : 'Break'}
        />
      ),
    },
    {
      key: 'bundle',
      header: 'Bundle',
      render: (o) => (
        <>
          {o.bundleSkuCode} <span className="wms-muted">{o.bundleSkuName}</span>
        </>
      ),
    },
    { key: 'qty', header: 'Qty', numeric: true, render: (o) => formatQty(o.qty) },
    {
      key: 'bins',
      header: 'Bins',
      render: (o) => (
        <>
          {o.kind === 'break' && o.sourceBinCode ? `${o.sourceBinCode} → ` : ''}
          {o.outputBinCode ?? '—'}
        </>
      ),
    },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Total cost',
            numeric: true,
            render: (o: KittingOrder) => formatPaise(o.totalCostPaise),
          },
        ]
      : []),
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      render: (o) => (
        <>
          {formatDateTime(o.createdAt)}
          {o.executedAt && (
            <div className="wms-muted">
              Done {formatDateTime(o.executedAt)}
              {o.executedByName ? ` by ${o.executedByName}` : ''}
            </div>
          )}
        </>
      ),
    },
    { key: 'status', header: 'Status', render: (o) => <P9Status status={o.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Kitting"
        subtitle="Build combo packs from components, or break them back into components."
        crumbs={[{ label: 'Kitting' }, { label: 'Kitting orders' }]}
        actions={
          canExecute && (
            <button type="button" className="wms-btn primary" onClick={() => setCreating(true)}>
              New kitting order
            </button>
          )
        }
      />
      <Tabs label="Kind" tabs={VIEWS} value={view} onChange={(v) => list.set({ view: v })} />
      <FilterBar
        activeCount={(list.get('q') ? 1 : 0) + (list.get('status') ? 1 : 0)}
        onClear={() => list.set({ q: '', status: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Order or bundle"
        />
        <select
          aria-label="Status"
          value={list.get('status')}
          onChange={(e) => list.set({ status: e.target.value })}
        >
          <option value="">Any status</option>
          <option value="draft">Draft</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(o) => o.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No kitting orders"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {creating && (
        <Modal open title="New kitting order" onClose={() => setCreating(false)}>
          <RequireLocation>
            {(loc) => <NewOrderForm locationId={loc} onClose={() => setCreating(false)} />}
          </RequireLocation>
        </Modal>
      )}
    </>
  );
}

function NewOrderForm({
  locationId,
  onClose,
}: {
  locationId: string;
  onClose: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const bundles = useKittingBundlesQuery(locationId);
  const [create, { isLoading }] = useCreateKittingOrderMutation();
  const [kind, setKind] = useState<KittingKind>('build');
  const [bundleSkuId, setBundle] = useState('');
  const [qty, setQty] = useState('');
  const [outputBinId, setOutput] = useState('');
  const [sourceBinId, setSource] = useState('');
  const [labour, setLabour] = useState('');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const bundle = bundles.data?.find((b) => b.bundleSkuId === bundleSkuId);
  const units = Number(qty);
  const qtyOk = Number.isInteger(units) && units > 0;
  const limit = bundle ? (kind === 'build' ? bundle.buildable : bundle.onHand) : 0;
  const labourOk = !labour.trim() || rupeesToPaise(labour) !== undefined;
  const ready =
    bundleSkuId && qtyOk && outputBinId && (kind === 'build' || sourceBinId) && labourOk;

  const submit = async (): Promise<void> => {
    const labourCostPaise = kind === 'build' ? rupeesToPaise(labour) : undefined;
    const result = await create({
      locationId,
      kind,
      bundleSkuId,
      qty: units,
      outputBinId,
      ...(kind === 'break' ? { sourceBinId } : {}),
      ...(labourCostPaise ? { labourCostPaise } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      toast(`${result.data.orderNo} created as a draft`, 'success');
      onClose();
      navigate(`/warehouse/kitting/${result.data.id}`);
    }
  };

  return (
    <form
      aria-label="Kitting order"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {failure && <ActionError message={failure} />}
      <Select
        label="Kind"
        value={kind}
        options={[
          { value: 'build', label: 'Build bundles from components' },
          { value: 'break', label: 'Break bundles into components' },
        ]}
        onChange={(e) => setKind(e.target.value as KittingKind)}
      />
      <Select
        label="Bundle"
        value={bundleSkuId}
        placeholder={bundles.isLoading ? 'Loading…' : 'Choose a bundle'}
        options={(bundles.data ?? []).map((b) => ({
          value: b.bundleSkuId,
          label: `${b.code} — ${b.name} (can build ${b.buildable}, ${b.onHand} on hand)`,
        }))}
        onChange={(e) => setBundle(e.target.value)}
      />
      {bundle && (
        <table className="wms-table" aria-label="Components">
          <thead>
            <tr>
              <th>Component</th>
              <th className="num">Per kit</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {bundle.components.map((c) => (
              <tr key={c.skuId}>
                <td>
                  {c.code} <span className="wms-muted">{c.name}</span>
                </td>
                <td className="num">{formatQty(c.qty)}</td>
                <td className="num">{qtyOk ? formatQty(c.qty * units) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <NumberInput
        label="Quantity (kits)"
        min={1}
        step={1}
        value={qty}
        hint={bundle ? `${kind === 'build' ? 'Buildable' : 'On hand'}: ${limit}` : undefined}
        error={bundle && qtyOk && units > limit ? `Only ${limit} possible right now` : undefined}
        onChange={(e) => setQty(e.target.value)}
      />
      {kind === 'break' && (
        <BinPicker
          locationId={locationId}
          label="Source bin (holding the bundles)"
          value={sourceBinId}
          onChange={(id) => setSource(id)}
        />
      )}
      <BinPicker
        locationId={locationId}
        label={
          kind === 'build' ? 'Output bin (for the bundles)' : 'Output bin (for the components)'
        }
        value={outputBinId}
        onChange={(id) => setOutput(id)}
      />
      {kind === 'build' && (
        <TextInput
          label="Labour cost per kit, ₹ (optional)"
          inputMode="decimal"
          value={labour}
          error={labourOk ? undefined : 'Enter an amount in rupees'}
          onChange={(e) => setLabour(e.target.value)}
        />
      )}
      <TextInput
        label="Note (optional)"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="wms-form-actions">
        <button type="button" className="wms-btn" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="wms-btn primary" disabled={!ready || isLoading}>
          Create order
        </button>
      </div>
    </form>
  );
}
