import { useEffect, useState } from 'react';
import { fetchLedgerCsv, useLedgerQuery } from '../../api/warehouseApi';
import type { LedgerRow } from '../../api/types';
import {
  Column,
  DataTable,
  DateInput,
  ErrorState,
  FilterBar,
  PageHeader,
  SearchInput,
  Select,
  humanise,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatDateTime, formatPaise, formatQty, options } from '../page-utils';
import { useSearchParams } from 'react-router-dom';
import { InventoryNav, SkuPicker, StateBadge } from './InventoryKit';

const REASONS = [
  'receipt',
  'opening_balance',
  'putaway',
  'pick',
  'pack',
  'dispatch',
  'return_receipt',
  'adjust_count',
  'adjust_damage',
  'adjust_found',
  'scrap',
  'move',
  'replenish',
  'transfer_out',
  'transfer_in',
  'kit_build',
  'kit_break',
];
const FILTERS = ['sku_id', 'reason', 'document_id', 'from', 'to', 'location_id'];

/** Stock ledger (P4-FE-04, spec §5.9): append-only history, keyset "load more", CSV export. */
export function LedgerPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const [params, setParams] = useSearchParams();
  const get = (k: string): string => params.get(k) ?? '';
  const set = (patch: Record<string, string>): void =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  const filters: Record<string, string | undefined> = Object.fromEntries(
    FILTERS.map((k) => [k, get(k) || undefined]),
  );
  filters.location_id = filters.location_id ?? (locationId || undefined);
  if (filters.to) filters.to = `${filters.to}T23:59:59.999Z`;
  const key = JSON.stringify(filters);
  const [cursor, setCursor] = useState<string | undefined>();
  // Pages already loaded, keyed by the cursor that fetched them; reset on filter change.
  const [pages, setPages] = useState<{ key: string; byCursor: Record<string, LedgerRow[]> }>({
    key,
    byCursor: {},
  });
  const {
    currentData: data,
    isFetching,
    error,
    refetch,
    originalArgs,
  } = useLedgerQuery({
    ...filters,
    cursor,
    limit: 100,
  });
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  // A filter change starts again from the newest entry.
  useEffect(() => {
    setCursor(undefined);
    setPages({ key, byCursor: {} });
  }, [key]);
  useEffect(() => {
    if (!data) return;
    const fetchedWith = (originalArgs?.cursor as string | undefined) ?? '';
    setPages((current) =>
      current.key === key
        ? { key, byCursor: { ...current.byCursor, [fetchedWith]: data.data } }
        : current,
    );
  }, [data, originalArgs, key]);
  const rows = Object.values(pages.byCursor).flat();

  const exportCsv = async (): Promise<void> => {
    setExporting(true);
    try {
      const csv = await fetchLedgerCsv(filters);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `stock-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast((e as Error).message ?? 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  const showCost = rows.some((r) => r.unitCostPaise !== undefined);
  const columns: Column<LedgerRow>[] = [
    { key: 'when', header: 'Recorded', render: (r) => formatDateTime(r.recordedAt) },
    { key: 'location', header: 'Location', render: (r) => r.locationCode },
    {
      key: 'sku',
      header: 'SKU',
      render: (r) => (
        <>
          {r.skuCode} <span className="wms-muted">{r.skuName}</span>
        </>
      ),
    },
    { key: 'batch', header: 'Batch', render: (r) => r.batchNo ?? '—' },
    {
      key: 'from',
      header: 'From',
      render: (r) => (
        <>
          {r.fromBin ?? ''}{' '}
          {r.fromState ? <StateBadge state={r.fromState} /> : r.fromBin ? '' : '—'}
        </>
      ),
    },
    {
      key: 'to',
      header: 'To',
      render: (r) => (
        <>
          {r.toBin ?? ''} {r.toState ? <StateBadge state={r.toState} /> : r.toBin ? '' : '—'}
        </>
      ),
    },
    { key: 'qty', header: 'Qty', numeric: true, render: (r) => formatQty(r.qty) },
    { key: 'reason', header: 'Reason', render: (r) => humanise(r.reasonCode) },
    {
      key: 'document',
      header: 'Document',
      render: (r) => (
        <button
          type="button"
          className="wms-link"
          title="Show this document's entries"
          onClick={() => set({ document_id: r.documentId })}
        >
          {humanise(r.documentKind)} {r.documentId}
        </button>
      ),
    },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Unit cost',
            numeric: true,
            render: (r: LedgerRow) => formatPaise(r.unitCostPaise),
          },
        ]
      : []),
    { key: 'actor', header: 'By', render: (r) => r.actorName ?? (r.actorUserId ? '—' : 'System') },
  ];

  return (
    <>
      <PageHeader
        title="Stock ledger"
        subtitle="Every stock change, newest first. Entries are never edited; corrections are new entries."
        crumbs={[{ label: 'Inventory' }, { label: 'Ledger' }]}
        actions={
          <button type="button" className="wms-btn" onClick={exportCsv} disabled={exporting}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        }
      />
      <InventoryNav />
      <FilterBar
        activeCount={FILTERS.filter((k) => get(k)).length}
        onClear={() => set(Object.fromEntries(FILTERS.map((k) => [k, ''])))}
      >
        <SkuPicker value={get('sku_id')} onChange={(sku_id) => set({ sku_id })} />
        <Select
          label="Reason"
          value={get('reason')}
          placeholder="Any"
          options={options(REASONS)}
          onChange={(e) => set({ reason: e.target.value })}
        />
        <SearchInput
          value={get('document_id')}
          onSearch={(document_id) => set({ document_id })}
          placeholder="Document no."
        />
        <DateInput
          label="From"
          value={get('from')}
          onChange={(e) => set({ from: e.target.value })}
        />
        <DateInput label="To" value={get('to')} onChange={(e) => set({ to: e.target.value })} />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            loading={isFetching && rows.length === 0}
            emptyTitle="No ledger entries match"
          />
          {data?.meta.next_cursor && !isFetching && (
            <div className="wms-pagination">
              <button
                type="button"
                className="wms-btn"
                onClick={() => setCursor(data.meta.next_cursor!)}
              >
                Load more
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
