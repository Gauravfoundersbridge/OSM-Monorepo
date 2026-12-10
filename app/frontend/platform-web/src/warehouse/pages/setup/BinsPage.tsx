import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  fetchBinLabels,
  useBinTreeQuery,
  useBinTypesQuery,
  useBinsQuery,
  useZonesQuery,
} from '../../api/warehouseApi';
import type { BinRow, BinTreeNode } from '../../api/types';
import {
  CapacityBar,
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  Pagination,
  PermissionGate,
  SearchInput,
  Select,
  Skeleton,
  StatusBadge,
  Tree,
  TreeNode,
  humanise,
  useToast,
} from '../../components';
import { RequireLocation } from '../RequireLocation';
import { deliverLabels, formatQty, useListParams } from '../page-utils';

const FILTERS = [
  'zone_id',
  'aisle',
  'rack',
  'shelf',
  'bin_type_id',
  'status',
  'pickable',
  'util',
  'has_stock',
  'q',
];

const UTIL_OPTIONS = [
  { value: 'empty', label: 'Empty' },
  { value: 'lt80', label: 'Under 80%' },
  { value: '80to99', label: '80–99%' },
  { value: 'full', label: 'Full (≥100%)' },
  { value: 'over', label: 'Over capacity' },
];

/** Converts the API tree into kit Tree nodes with roll-up hints. */
function toTreeNodes(nodes: BinTreeNode[]): TreeNode[] {
  return nodes.map((n) => ({
    id: n.key,
    label:
      n.level === 'bin' ? (
        <span>
          {n.label} {n.status && n.status !== 'active' && <StatusBadge status={n.status} />}{' '}
          <span className="wms-muted">{Math.round(n.utilisationPct)}%</span>
        </span>
      ) : (
        <span>
          {n.label}{' '}
          <span className="wms-muted">
            {n.binCount} bins · {Math.round(n.utilisationPct)}%
            {n.blockedCount ? ` · ${n.blockedCount} blocked` : ''}
          </span>
        </span>
      ),
    children: n.children ? toTreeNodes(n.children) : undefined,
  }));
}

function indexTree(
  nodes: BinTreeNode[],
  into = new Map<string, BinTreeNode>(),
): Map<string, BinTreeNode> {
  for (const n of nodes) {
    into.set(n.key, n);
    if (n.children) indexTree(n.children, into);
  }
  return into;
}

/** Bins: tree + list with filters, capacity bars and label printing (task.md P2-FE-03, §5.2). */
export function BinsPage(): JSX.Element {
  return (
    <RequireLocation>{(locationId) => <BinsWorkspace locationId={locationId} />}</RequireLocation>
  );
}

function BinsWorkspace({ locationId }: { locationId: string }): JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const list = useListParams({ sort: 'pick_sequence:asc' });
  const query = { ...list.query(FILTERS), location_id: locationId };
  const bins = useBinsQuery(query);
  const tree = useBinTreeQuery(locationId);
  const zones = useZonesQuery(locationId);
  const binTypes = useBinTypesQuery();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [printing, setPrinting] = useState(false);
  const treeIndex = useMemo(() => indexTree(tree.data ?? []), [tree.data]);
  const active = FILTERS.filter((k) => list.get(k)).length;

  const toggle = (id: string): void =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pageIds = bins.data?.data.map((b) => b.id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  const print = async (format: 'html' | 'zpl'): Promise<void> => {
    setPrinting(true);
    try {
      await deliverLabels(fetchBinLabels, [...selected], format);
      toast(`${selected.size} label(s) ready`, 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not generate labels', 'error');
    } finally {
      setPrinting(false);
    }
  };

  const onTreeSelect = (node: TreeNode): void => {
    const source = treeIndex.get(node.id);
    if (!source) return;
    if (source.level === 'bin' && source.id) navigate(`/warehouse/setup/bins/${source.id}`);
    if (source.level === 'zone' && source.id)
      list.set({ zone_id: source.id, aisle: '', rack: '', shelf: '' });
    if (source.level === 'aisle' || source.level === 'rack' || source.level === 'shelf') {
      // Tree keys are "<zoneId>/<aisle>/<rack>/<shelf>" (see BinsService.tree).
      const [zoneId, aisle = '', rack = '', shelf = ''] = source.key.split('/');
      list.set({ zone_id: zoneId, aisle, rack, shelf });
    }
  };

  const columns: Column<BinRow>[] = [
    {
      key: 'select',
      header: '',
      render: (b) => (
        <input
          type="checkbox"
          aria-label={`Select ${b.code}`}
          checked={selected.has(b.id)}
          onChange={() => toggle(b.id)}
        />
      ),
    },
    {
      key: 'code',
      header: 'Bin',
      sortable: true,
      render: (b) => <Link to={`/warehouse/setup/bins/${b.id}`}>{b.code}</Link>,
    },
    { key: 'zone', header: 'Zone', sortable: true, render: (b) => b.zoneCode },
    { key: 'type', header: 'Type', render: (b) => b.binTypeCode },
    {
      key: 'pick_sequence',
      header: 'Pick seq.',
      sortable: true,
      numeric: true,
      render: (b) => formatQty(b.pickSequence),
    },
    {
      key: 'utilisation',
      header: 'Utilisation',
      sortable: true,
      render: (b) =>
        b.capacityMeasure === 'units' && b.capacityUnits ? (
          <CapacityBar used={b.usedUnits} capacity={b.capacityUnits} />
        ) : (
          `${Math.round(b.utilisationPct)}% of ${b.capacityMeasure}`
        ),
    },
    { key: 'skus', header: 'SKUs', numeric: true, render: (b) => formatQty(b.skuCount ?? 0) },
    {
      key: 'flags',
      header: 'Flags',
      render: (b) =>
        [
          b.isPickable ? 'pick' : null,
          b.isReceivable ? 'receive' : null,
          b.mixedSkuAllowed ? 'mixed SKU' : null,
        ]
          .filter(Boolean)
          .join(' · ') || '—',
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (b) => (
        <>
          <StatusBadge status={b.status} />
          {b.overCapacity && (
            <>
              {' '}
              <StatusBadge status="over" tone="red" label="Over capacity" />
            </>
          )}
        </>
      ),
    },
  ];

  const sortForTable = list.sort;

  return (
    <>
      <PageHeader
        title="Bins"
        subtitle="Zone → aisle → rack → shelf → bin. Capacity bars turn amber at 80% and red when full."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Bins' }]}
        actions={
          <>
            <button
              type="button"
              className="wms-btn"
              disabled={!selected.size || printing}
              onClick={() => print('html')}
            >
              Print labels ({selected.size})
            </button>
            <button
              type="button"
              className="wms-btn"
              disabled={!selected.size || printing}
              onClick={() => print('zpl')}
            >
              Download ZPL
            </button>
            <PermissionGate permission="wms.setup.manage">
              <Link className="wms-btn" to="/warehouse/setup/bins/import">
                Import CSV
              </Link>
              <Link className="wms-btn primary" to="/warehouse/setup/bins/bulk-create">
                Bulk create
              </Link>
            </PermissionGate>
          </>
        }
      />
      <div className="wms-split">
        <aside className="wms-card wms-tree-pane" aria-label="Bin tree">
          <h2>Layout</h2>
          {tree.error ? (
            <ErrorState message={tree.error.message ?? 'Request failed'} onRetry={tree.refetch} />
          ) : tree.isLoading ? (
            <Skeleton lines={6} />
          ) : tree.data?.length ? (
            <Tree nodes={toTreeNodes(tree.data)} onSelect={onTreeSelect} />
          ) : (
            <p className="wms-muted">No zones yet.</p>
          )}
        </aside>
        <section>
          <FilterBar
            activeCount={active}
            onClear={() => list.set(Object.fromEntries(FILTERS.map((k) => [k, ''])))}
          >
            <SearchInput
              value={list.get('q')}
              onSearch={(q) => list.set({ q })}
              placeholder="Bin code"
            />
            <Select
              label="Zone"
              value={list.get('zone_id')}
              placeholder="All zones"
              options={(zones.data ?? []).map((z) => ({
                value: z.id,
                label: `${z.code} · ${z.name}`,
              }))}
              onChange={(e) => list.set({ zone_id: e.target.value })}
            />
            <Select
              label="Bin type"
              value={list.get('bin_type_id')}
              placeholder="All types"
              options={(binTypes.data ?? []).map((t) => ({ value: t.id, label: t.code }))}
              onChange={(e) => list.set({ bin_type_id: e.target.value })}
            />
            <Select
              label="Status"
              value={list.get('status')}
              placeholder="Any status"
              options={['active', 'blocked', 'full'].map((v) => ({ value: v, label: humanise(v) }))}
              onChange={(e) => list.set({ status: e.target.value })}
            />
            <Select
              label="Utilisation"
              value={list.get('util')}
              placeholder="Any"
              options={UTIL_OPTIONS}
              onChange={(e) => list.set({ util: e.target.value })}
            />
            <Select
              label="Pickable"
              value={list.get('pickable')}
              placeholder="Any"
              options={[
                { value: 'true', label: 'Pickable' },
                { value: 'false', label: 'Not pickable' },
              ]}
              onChange={(e) => list.set({ pickable: e.target.value })}
            />
            <Select
              label="Stock"
              value={list.get('has_stock')}
              placeholder="Any"
              options={[
                { value: 'true', label: 'Has stock' },
                { value: 'false', label: 'Empty' },
              ]}
              onChange={(e) => list.set({ has_stock: e.target.value })}
            />
          </FilterBar>
          <div className="wms-toolbar">
            <button
              type="button"
              className="wms-btn"
              disabled={!pageIds.length}
              onClick={() =>
                setSelected((s) => {
                  const next = new Set(s);
                  for (const id of pageIds) {
                    if (allOnPage) next.delete(id);
                    else next.add(id);
                  }
                  return next;
                })
              }
            >
              {allOnPage ? 'Unselect page' : 'Select page'}
            </button>
            {selected.size > 0 && (
              <button type="button" className="wms-btn" onClick={() => setSelected(new Set())}>
                Clear selection
              </button>
            )}
            <span className="wms-muted">{selected.size} selected</span>
          </div>
          {bins.error ? (
            <ErrorState message={bins.error.message ?? 'Request failed'} onRetry={bins.refetch} />
          ) : (
            <>
              <DataTable
                columns={columns}
                rows={bins.data?.data}
                rowKey={(b) => b.id}
                loading={bins.isFetching && !bins.data}
                sort={sortForTable}
                onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
                emptyTitle="No bins match"
                emptyHint="Use Bulk create to generate a rack layout, or import a CSV."
              />
              <Pagination
                page={list.page}
                pageSize={list.pageSize}
                total={bins.data?.meta.total ?? 0}
                onChange={(page, page_size) => list.set({ page, page_size })}
              />
            </>
          )}
        </section>
      </div>
    </>
  );
}
