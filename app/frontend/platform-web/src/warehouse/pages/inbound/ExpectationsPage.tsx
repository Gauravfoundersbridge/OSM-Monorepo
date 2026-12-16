import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  useCreateExpectationMutation,
  useExpectationsQuery,
  useImportExpectationsMutation,
} from '../../api/warehouseApi';
import type { ExpectationImportReport, ExpectationRow } from '../../api/types';
import {
  Column,
  DataTable,
  DateInput,
  ErrorState,
  FilterBar,
  Modal,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Tabs,
  TextInput,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { SkuPicker } from '../inventory/InventoryKit';
import { formatDate, useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, readFileText, useListParams } from '../page-utils';
import { InboundNav, InboundStatus, ReceivedOf } from './InboundKit';
import { EXPECTATION_KINDS, KIND_LABELS, today } from './inbound-utils';

type View = 'open' | 'today' | 'overdue' | 'week' | 'closed' | 'all';

const VIEWS: { value: View; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'today', label: 'Due today' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'week', label: 'Next 7 days' },
  { value: 'closed', label: 'Received & closed' },
  { value: 'all', label: 'All' },
];

const SOURCE_LABELS: Record<string, string> = {
  manual: 'Typed',
  csv: 'CSV',
  books: 'Books',
  oms: 'OMS',
  transfer: 'Transfer',
};

/** Expected receipts: POs, ASNs, transfers and returns due in (P5-FE-01, spec §6.1). */
export function ExpectationsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'expected_on:asc' });
  const canReceive = usePermission('wms.inbound.receive');
  const view = (list.get('view') || 'open') as View;
  // `?new=1` (from the top-bar + New menu) opens the form straight away.
  const [openParams] = useSearchParams();
  const [creating, setCreating] = useState(openParams.get('new') === '1');
  const [importing, setImporting] = useState(false);
  const { data, isFetching, error, refetch } = useExpectationsQuery({
    ...list.query(['kind', 'q']),
    location_id: locationId || undefined,
    state_group: view === 'open' || view === 'closed' ? view : undefined,
    due: view === 'today' || view === 'overdue' || view === 'week' ? view : undefined,
  });

  const columns: Column<ExpectationRow>[] = [
    {
      key: 'expectation_no',
      header: 'Expected receipt',
      sortable: true,
      render: (e) => (
        <>
          <Link to={`/warehouse/inbound/expected/${e.id}`}>{e.expectationNo}</Link>
          <div className="wms-muted">
            {KIND_LABELS[e.kind]} {e.referenceNo}
          </div>
        </>
      ),
    },
    { key: 'vendor', header: 'Vendor', render: (e) => e.vendorName ?? '—' },
    {
      key: 'expected_on',
      header: 'Due',
      sortable: true,
      render: (e) => (
        <>
          {formatDate(e.expectedOn)}
          {e.appointmentAt && (
            <div className="wms-muted">
              Slot {formatDateTime(e.appointmentAt)}
              {e.dock ? ` · ${e.dock}` : ''}
            </div>
          )}
        </>
      ),
    },
    { key: 'lines', header: 'SKUs', numeric: true, render: (e) => e.lines },
    {
      key: 'qty',
      header: 'Received',
      numeric: true,
      render: (e) => <ReceivedOf received={e.receivedQty} expected={e.expectedQty} />,
    },
    { key: 'source', header: 'Source', render: (e) => SOURCE_LABELS[e.sourceKind] ?? e.sourceKind },
    { key: 'location', header: 'Location', render: (e) => e.locationCode },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (e) => <InboundStatus status={e.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Expected receipts"
        subtitle="What suppliers, other warehouses and customers are sending in. Receive against one to start a GRN."
        crumbs={[{ label: 'Inbound' }, { label: 'Expected receipts' }]}
        actions={
          canReceive && locationId ? (
            <span className="wms-row-actions">
              <button type="button" className="wms-btn" onClick={() => setImporting(true)}>
                Import CSV
              </button>
              <button type="button" className="wms-btn primary" onClick={() => setCreating(true)}>
                New expected receipt
              </button>
            </span>
          ) : undefined
        }
      />
      <InboundNav />
      <Tabs
        label="Expected receipt view"
        tabs={VIEWS}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar
        activeCount={['kind', 'q'].filter((k) => list.get(k)).length}
        onClear={() => list.set({ kind: '', q: '' })}
      >
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="Number, PO / ASN or vendor"
        />
        <Select
          label="Kind"
          value={list.get('kind')}
          placeholder="Any"
          options={EXPECTATION_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
          onChange={(e) => list.set({ kind: e.target.value })}
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(e) => e.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={view === 'overdue' ? 'Nothing is overdue' : 'No expected receipts'}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {creating && locationId && (
        <NewExpectationModal locationId={locationId} onClose={() => setCreating(false)} />
      )}
      {importing && locationId && (
        <ImportModal locationId={locationId} onClose={() => setImporting(false)} />
      )}
    </>
  );
}

interface DraftLine {
  skuId: string;
  skuCode?: string;
  qty: string;
  costRupees: string;
}

/** Manual ASN / PO form (spec §6.1 "manual ASN entry"). */
function NewExpectationModal({
  locationId,
  onClose,
}: {
  locationId: string;
  onClose: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const report = useResultToast();
  const [create, { isLoading }] = useCreateExpectationMutation();
  const [kind, setKind] = useState<string>('po');
  const [referenceNo, setReferenceNo] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [expectedOn, setExpectedOn] = useState(today());
  const [lines, setLines] = useState<DraftLine[]>([{ skuId: '', qty: '', costRupees: '' }]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const setLine = (i: number, patch: Partial<DraftLine>): void =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const submit = async (): Promise<void> => {
    const next: Record<string, string> = {};
    if (!referenceNo.trim()) next.referenceNo = 'Enter the PO / ASN number.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedOn)) next.expectedOn = 'Pick the due date.';
    const filled = lines.filter((l) => l.skuId);
    if (filled.length === 0) next.lines = 'Add at least one SKU.';
    filled.forEach((l, i) => {
      if (!(Number(l.qty) > 0)) next[`qty${i}`] = 'Quantity above 0.';
      if (l.costRupees && !/^\d+(\.\d{1,2})?$/.test(l.costRupees))
        next[`cost${i}`] = 'Rupees, up to 2 decimals.';
    });
    if (new Set(filled.map((l) => l.skuId)).size !== filled.length)
      next.lines = 'Each SKU may appear once.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const result = await create({
      locationId,
      kind: kind as 'po',
      referenceNo: referenceNo.trim(),
      vendorName: vendorName.trim() || undefined,
      expectedOn,
      lines: filled.map((l) => ({
        skuId: l.skuId,
        expectedQty: Number(l.qty),
        unitCostPaise: l.costRupees ? String(Math.round(Number(l.costRupees) * 100)) : undefined,
      })),
    });
    if (report(result, 'Expected receipt created') && 'data' in result && result.data) {
      onClose();
      navigate(`/warehouse/inbound/expected/${result.data.id}`);
    }
  };

  return (
    <Modal
      open
      title="New expected receipt"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="wms-btn primary" disabled={isLoading} onClick={submit}>
            {isLoading ? 'Saving…' : 'Create'}
          </button>
        </>
      }
    >
      <div className="wms-form-grid">
        <Select
          label="Kind"
          value={kind}
          options={EXPECTATION_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
          onChange={(e) => setKind(e.target.value)}
        />
        <TextInput
          label="PO / ASN number"
          value={referenceNo}
          error={errors.referenceNo}
          onChange={(e) => setReferenceNo(e.target.value)}
        />
        <TextInput
          label="Vendor"
          value={vendorName}
          onChange={(e) => setVendorName(e.target.value)}
        />
        <DateInput
          label="Expected on"
          value={expectedOn}
          error={errors.expectedOn}
          onChange={(e) => setExpectedOn(e.target.value)}
        />
      </div>
      <h3>Lines</h3>
      {errors.lines && (
        <p className="wms-field-error" role="alert">
          {errors.lines}
        </p>
      )}
      {lines.map((l, i) => (
        <div key={i} className="wms-form-grid three">
          <SkuPicker
            label={`SKU ${i + 1}`}
            value={l.skuId}
            onChange={(skuId, skuCode) => setLine(i, { skuId, skuCode })}
          />
          <NumberInput
            label={`Quantity ${i + 1}`}
            value={l.qty}
            error={errors[`qty${i}`]}
            onChange={(e) => setLine(i, { qty: e.target.value })}
          />
          <TextInput
            label={`Unit cost ₹ ${i + 1}`}
            hint="Optional; defaults to the SKU's standard cost."
            inputMode="decimal"
            value={l.costRupees}
            error={errors[`cost${i}`]}
            onChange={(e) => setLine(i, { costRupees: e.target.value })}
          />
        </div>
      ))}
      <button
        type="button"
        className="wms-btn"
        onClick={() => setLines([...lines, { skuId: '', qty: '', costRupees: '' }])}
      >
        Add line
      </button>
    </Modal>
  );
}

const CSV_TEMPLATE =
  'reference_no,kind,vendor,expected_on,sku_code,expected_qty,unit_cost_paise\n' +
  `PO-1001,po,Acme Supplies,${today()},SKU-001,24,15000\n`;

/** CSV import with a dry run first; nothing is written while any row has a problem. */
function ImportModal({
  locationId,
  onClose,
}: {
  locationId: string;
  onClose: () => void;
}): JSX.Element {
  const report = useResultToast();
  const [run, { isLoading }] = useImportExpectationsMutation();
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<ExpectationImportReport | null>(null);
  const [checked, setChecked] = useState(false);

  const go = async (dryRun: boolean): Promise<void> => {
    const r = await run({ locationId, csv, dryRun });
    if ('error' in r) {
      report(r, '');
      return;
    }
    setResult(r.data);
    if (dryRun) setChecked(r.data.problems.length === 0);
    else if (r.data.created.length) {
      report(r, `${r.data.created.length} expected receipts imported`);
      onClose();
    }
  };

  return (
    <Modal
      open
      title="Import expected receipts"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn"
            disabled={!csv.trim() || isLoading}
            onClick={() => go(true)}
          >
            Check file
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={!checked || isLoading}
            onClick={() => go(false)}
          >
            Import
          </button>
        </>
      }
    >
      <p className="wms-muted">
        Columns: reference_no, kind (po / asn / transfer / return), vendor, expected_on
        (YYYY-MM-DD), sku_code, expected_qty, unit_cost_paise. Rows with the same reference_no
        become one expected receipt.{' '}
        <button type="button" className="wms-link" onClick={() => setCsv(CSV_TEMPLATE)}>
          Use the template
        </button>
      </p>
      <label className="wms-field">
        CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) {
              setCsv(await readFileText(file));
              setChecked(false);
              setResult(null);
            }
          }}
        />
      </label>
      <label className="wms-field">
        Or paste rows
        <textarea
          rows={6}
          value={csv}
          onChange={(e) => {
            setCsv(e.target.value);
            setChecked(false);
            setResult(null);
          }}
        />
      </label>
      {result && (
        <div className="wms-card" role="status">
          <strong>
            {result.rows} rows → {result.expectations} expected receipts, {result.lines} lines
          </strong>
          {result.problems.length > 0 ? (
            <ul className="wms-problems">
              {result.problems.slice(0, 50).map((p) => (
                <li key={`${p.row}-${p.message}`}>
                  Row {p.row}: {p.message}
                </li>
              ))}
            </ul>
          ) : (
            <p>No problems found. {checked ? 'Ready to import.' : ''}</p>
          )}
        </div>
      )}
    </Modal>
  );
}
