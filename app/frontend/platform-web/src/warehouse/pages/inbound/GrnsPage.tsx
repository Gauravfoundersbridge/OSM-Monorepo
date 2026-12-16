import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCreateGrnMutation, useGrnsQuery } from '../../api/warehouseApi';
import type { GrnRow, GrnStatus } from '../../api/types';
import {
  Column,
  DataTable,
  ErrorState,
  FilterBar,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  StatusBadge,
  Tabs,
  TextInput,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { InboundNav, InboundStatus, ReceivedOf } from './InboundKit';

type View = 'open' | 'counting' | 'qc_pending' | 'putaway_pending' | 'closed' | 'all';

const VIEWS: { value: View; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'counting', label: 'Counting' },
  { value: 'qc_pending', label: 'In QC' },
  { value: 'putaway_pending', label: 'Put-away pending' },
  { value: 'closed', label: 'Posted & cancelled' },
  { value: 'all', label: 'All' },
];

/** Goods received notes (P5-FE-01, spec §6.2). */
export function GrnsPage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'started_at:desc' });
  const canReceive = usePermission('wms.inbound.receive');
  const view = (list.get('view') || 'open') as View;
  // `?blind=1` (from the top-bar + New menu) opens the form straight away.
  const [openParams] = useSearchParams();
  const [blind, setBlind] = useState(openParams.get('blind') === '1');
  const { data, isFetching, error, refetch } = useGrnsQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    state_group: view === 'open' || view === 'closed' ? view : undefined,
    status: ['counting', 'qc_pending', 'putaway_pending'].includes(view)
      ? (view as GrnStatus)
      : undefined,
  });

  const columns: Column<GrnRow>[] = [
    {
      key: 'grn_no',
      header: 'GRN',
      sortable: true,
      render: (g) => (
        <>
          <Link to={`/warehouse/inbound/grns/${g.id}`}>{g.grnNo}</Link>
          {g.isBlind && (
            <div>
              <StatusBadge
                status="blind"
                tone={g.blindReason === 'closed_expectation' ? 'red' : 'grey'}
                label={g.blindReason === 'closed_expectation' ? 'Blind: PO closed' : 'Blind'}
              />
            </div>
          )}
        </>
      ),
    },
    {
      key: 'against',
      header: 'Against',
      render: (g) =>
        g.expectationId ? (
          <Link to={`/warehouse/inbound/expected/${g.expectationId}`}>{g.referenceNo}</Link>
        ) : (
          '—'
        ),
    },
    {
      key: 'vendor',
      header: 'Vendor / docket',
      render: (g) => (
        <>
          {g.vendorName ?? '—'}
          {g.docketNo && <div className="wms-muted">{g.docketNo}</div>}
        </>
      ),
    },
    {
      key: 'received',
      header: 'Received',
      numeric: true,
      render: (g) => <ReceivedOf received={g.receivedQty} expected={g.expectedQty} />,
    },
    {
      key: 'rejected',
      header: 'QC rejected',
      numeric: true,
      render: (g) => (g.qcRequired ? formatQty(g.rejectedQty) : '—'),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (g) => (
        <>
          <InboundStatus status={g.status} />
          {g.excessStatus === 'pending' && (
            <div>
              <StatusBadge status="excess" tone="amber" label="Excess needs approval" />
            </div>
          )}
        </>
      ),
    },
    {
      key: 'started_at',
      header: 'Started',
      sortable: true,
      render: (g) => (
        <>
          {formatDateTime(g.startedAt)}
          <div className="wms-muted">
            {g.locationCode} · {g.receivedByName ?? '—'}
          </div>
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Receipts (GRNs)"
        subtitle="Count what arrived, send it to QC, post it, then put it away. Stock is sellable only after put-away."
        crumbs={[{ label: 'Inbound' }, { label: 'Receipts' }]}
        actions={
          canReceive && locationId ? (
            <span className="wms-row-actions">
              <Link className="wms-btn" to="/warehouse/inbound/expected?view=today">
                Receive against a PO
              </Link>
              <button type="button" className="wms-btn primary" onClick={() => setBlind(true)}>
                Receive without a PO
              </button>
            </span>
          ) : undefined
        }
      />
      <InboundNav />
      <Tabs label="GRN view" tabs={VIEWS} value={view} onChange={(v) => list.set({ view: v })} />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="GRN, PO, vendor or docket"
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(g) => g.id}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle="No receipts"
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {blind && locationId && (
        <BlindGrnModal locationId={locationId} onClose={() => setBlind(false)} />
      )}
    </>
  );
}

/** Goods with no PO / ASN: a blind GRN, flagged for the buyer (spec §6.2). */
function BlindGrnModal({
  locationId,
  onClose,
}: {
  locationId: string;
  onClose: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const report = useResultToast();
  const [create, { isLoading }] = useCreateGrnMutation();
  const [form, setForm] = useState({ vendorName: '', vehicleNo: '', docketNo: '', notes: '' });
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  return (
    <Modal
      open
      title="Receive without a PO"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={isLoading}
            onClick={async () => {
              const result = await create({
                locationId,
                vendorName: form.vendorName.trim() || undefined,
                vehicleNo: form.vehicleNo.trim() || undefined,
                docketNo: form.docketNo.trim() || undefined,
                notes: form.notes.trim() || undefined,
              });
              if (report(result, 'Blind GRN started') && 'data' in result && result.data) {
                onClose();
                navigate(`/warehouse/inbound/grns/${result.data.id}`);
              }
            }}
          >
            Start GRN
          </button>
        </>
      }
    >
      <p className="wms-muted">
        The receipt is flagged as blind so purchasing can match it to a PO later.
      </p>
      <div className="wms-form-grid">
        <TextInput label="Vendor" {...field('vendorName')} />
        <TextInput label="Vehicle number" {...field('vehicleNo')} />
        <TextInput label="Docket / LR number" {...field('docketNo')} />
        <TextInput label="Note" {...field('notes')} />
      </div>
    </Modal>
  );
}
