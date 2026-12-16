import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  uploadFile,
  useQcQueueQuery,
  useQcResultMutation,
  useReasonCodesQuery,
} from '../../api/warehouseApi';
import type { QcQueueRow } from '../../api/types';
import {
  Checkbox,
  Column,
  DataTable,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  Modal,
  NumberInput,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Tabs,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { useWmsLocation } from '../../location';
import { useResultToast } from '../inventory/inventory-utils';
import { formatDateTime, formatQty, useListParams } from '../page-utils';
import { InboundNav, InboundStatus } from './InboundKit';

type View = 'pending' | 'done' | 'all';

/** Lines waiting for inbound QC, with the checklist for the SKU's item class (spec §6.3). */
export function QcQueuePage(): JSX.Element {
  const { locationId } = useWmsLocation();
  const list = useListParams({ sort: 'received_at:asc' });
  const canQc = usePermission('wms.inbound.qc');
  const view = (list.get('view') || 'pending') as View;
  const [checking, setChecking] = useState<QcQueueRow | null>(null);
  const { data, isFetching, error, refetch } = useQcQueueQuery({
    ...list.query(['q']),
    location_id: locationId || undefined,
    status: view,
  });

  const columns: Column<QcQueueRow>[] = [
    {
      key: 'grn_no',
      header: 'GRN',
      sortable: true,
      render: (r) => (
        <>
          <Link to={`/warehouse/inbound/grns/${r.grnId}`}>{r.grnNo}</Link>
          <div className="wms-muted">{r.vendorName ?? '—'}</div>
        </>
      ),
    },
    {
      key: 'sku_code',
      header: 'SKU',
      sortable: true,
      render: (r) => (
        <>
          {r.skuCode} <span className="wms-muted">{r.skuName}</span>
          <div className="wms-muted">{humanise(r.itemClass)}</div>
        </>
      ),
    },
    {
      key: 'batch',
      header: 'Batch',
      render: (r) => (
        <>
          {r.batchNo ?? '—'}
          {r.expiresOn && (
            <div>
              <ExpiryBadge expiresOn={r.expiresOn} />
            </div>
          )}
        </>
      ),
    },
    { key: 'qty', header: 'Units', numeric: true, render: (r) => formatQty(r.receivedQty) },
    {
      key: 'checklist',
      header: 'Checklist',
      render: (r) =>
        r.checklist ? `${r.checklist.name} (${r.checklist.steps.length} steps)` : '—',
    },
    {
      key: 'received_at',
      header: 'Waiting since',
      sortable: true,
      render: (r) => formatDateTime(r.receivedAt),
    },
    {
      key: 'status',
      header: 'Result',
      render: (r) =>
        r.outcome ? (
          <>
            <InboundStatus status={r.outcome} />
            <div className="wms-muted">
              {formatQty(r.acceptedQty)} ok · {formatQty(r.rejectedQty)} rejected ·{' '}
              {r.checkedByName ?? '—'}
            </div>
          </>
        ) : (
          <InboundStatus status={r.qcStatus} />
        ),
    },
    ...(canQc
      ? [
          {
            key: 'actions',
            header: '',
            render: (r: QcQueueRow) =>
              r.qcStatus === 'pending' ? (
                <button
                  type="button"
                  className="wms-btn small primary"
                  onClick={() => setChecking(r)}
                >
                  Record result
                </button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="QC queue"
        subtitle="Stock in QC hold is not sellable. Accept what passes; rejected units go to the damaged bin with a reason and photo."
        crumbs={[{ label: 'Inbound' }, { label: 'QC queue' }]}
      />
      <InboundNav />
      <Tabs
        label="QC view"
        tabs={[
          { value: 'pending' as View, label: 'Waiting' },
          { value: 'done' as View, label: 'Checked' },
          { value: 'all' as View, label: 'All' },
        ]}
        value={view}
        onChange={(v) => list.set({ view: v })}
      />
      <FilterBar activeCount={list.get('q') ? 1 : 0} onClear={() => list.set({ q: '' })}>
        <SearchInput
          value={list.get('q')}
          onSearch={(q) => list.set({ q })}
          placeholder="GRN, SKU or batch"
        />
      </FilterBar>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.data}
            rowKey={(r) => r.grnLineId}
            loading={isFetching && !data}
            sort={list.sort}
            onSort={(s) => list.set({ sort: `${s.field}:${s.direction}` })}
            emptyTitle={view === 'pending' ? 'Nothing is waiting for QC' : 'No QC results'}
          />
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={data?.meta.total ?? 0}
            onChange={(page, page_size) => list.set({ page, page_size })}
          />
        </>
      )}
      {checking && <QcResultModal row={checking} onClose={() => setChecking(null)} />}
    </>
  );
}

function QcResultModal({ row, onClose }: { row: QcQueueRow; onClose: () => void }): JSX.Element {
  const report = useResultToast();
  const toast = useToast();
  const [save, { isLoading }] = useQcResultMutation();
  const { data: reasons } = useReasonCodesQuery();
  const damageReasons = (reasons ?? []).filter((r) => r.isActive && r.kind === 'damage');
  const steps = row.checklist?.steps ?? [];
  const [passed, setPassed] = useState<Record<string, boolean>>(
    Object.fromEntries(steps.map((s) => [s.step, true])),
  );
  const [rejected, setRejected] = useState('0');
  const [reasonCode, setReasonCode] = useState('');
  const [rejectedTo, setRejectedTo] = useState<'damaged' | 'vendor_return'>('damaged');
  const [photos, setPhotos] = useState<{ id: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [holdBatch, setHoldBatch] = useState(false);
  const [note, setNote] = useState('');

  const rejectedQty = Number(rejected) || 0;
  const acceptedQty = Math.max(0, row.receivedQty - rejectedQty);
  const reason = damageReasons.find((r) => r.code === reasonCode);
  const photoNeeded =
    rejectedQty > 0 &&
    (Boolean(reason?.requiresPhoto) || steps.some((s) => s.photoRequired && !passed[s.step]));
  const problems = [
    !/^\d+(\.\d{1,3})?$/.test(rejected) || rejectedQty > row.receivedQty
      ? `Rejected units between 0 and ${row.receivedQty}.`
      : null,
    rejectedQty > 0 && !reasonCode ? 'Choose the damage reason.' : null,
    photoNeeded && photos.length === 0 ? 'Attach a photo of the damage.' : null,
  ].filter(Boolean) as string[];

  const upload = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const added: { id: string; name: string }[] = [];
      for (const file of Array.from(files)) {
        const stored = await uploadFile(file, {
          kind: 'photo',
          locationId: row.locationId,
          ownerKind: 'grn_line',
          ownerId: row.grnLineId,
        });
        added.push({ id: stored.id, name: file.name });
      }
      setPhotos([...photos, ...added]);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = async (): Promise<void> => {
    if (problems.length) return;
    const result = await save({
      grnLineId: row.grnLineId,
      acceptedQty,
      rejectedQty,
      reasonCode: rejectedQty > 0 ? reasonCode : undefined,
      rejectedTo: rejectedQty > 0 ? rejectedTo : undefined,
      results: steps.map((s) => ({ step: s.step, passed: passed[s.step] })),
      photoFileIds: photos.length ? photos.map((p) => p.id) : undefined,
      holdBatch: holdBatch || undefined,
      note: note.trim() || undefined,
    });
    const done =
      'data' in result && result.data?.rejectBinCode && rejectedQty > 0
        ? `QC saved; ${formatQty(rejectedQty)} units moved to ${result.data.rejectBinCode}`
        : 'QC saved';
    if (report(result, done)) onClose();
  };

  return (
    <Modal
      open
      title={`QC ${row.skuCode} · ${row.grnNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={isLoading || uploading || problems.length > 0}
            onClick={submit}
          >
            Save result
          </button>
        </>
      }
    >
      <p>
        {formatQty(row.receivedQty)} units of {row.skuName}
        {row.batchNo ? `, batch ${row.batchNo}` : ''}.
      </p>
      {steps.length > 0 && (
        <fieldset className="wms-fieldset">
          <legend>{row.checklist?.name}</legend>
          {steps.map((s) => (
            <Checkbox
              key={s.step}
              label={`${s.step}${s.photoRequired ? ' (photo if it fails)' : ''}`}
              checked={passed[s.step]}
              onChange={(e) => setPassed({ ...passed, [s.step]: e.target.checked })}
            />
          ))}
        </fieldset>
      )}
      <div className="wms-form-grid">
        <NumberInput
          label="Rejected units"
          value={rejected}
          onChange={(e) => setRejected(e.target.value)}
        />
        <TextInput label="Accepted units" value={String(acceptedQty)} readOnly />
      </div>
      {rejectedQty > 0 && (
        <>
          <div className="wms-form-grid">
            <Select
              label="Damage reason"
              value={reasonCode}
              placeholder="Choose a reason"
              options={damageReasons.map((r) => ({
                value: r.code,
                label: `${r.label}${r.requiresPhoto ? ' (photo)' : ''}`,
              }))}
              onChange={(e) => setReasonCode(e.target.value)}
            />
            <Select
              label="Send rejected units to"
              value={rejectedTo}
              options={[
                { value: 'damaged', label: 'Damaged bin' },
                { value: 'vendor_return', label: 'Quarantine for vendor return' },
              ]}
              onChange={(e) => setRejectedTo(e.target.value as 'damaged' | 'vendor_return')}
            />
          </div>
          <label className="wms-field">
            Damage photos{photoNeeded ? ' (required)' : ''}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploading}
              onChange={(e) => upload(e.target.files)}
            />
          </label>
          {uploading && <p className="wms-muted">Uploading…</p>}
          {photos.length > 0 && (
            <p className="wms-muted">Attached: {photos.map((p) => p.name).join(', ')}</p>
          )}
          {row.batchId && (
            <Checkbox
              label="Hold the whole batch at this warehouse (quality complaint)"
              checked={holdBatch}
              onChange={(e) => setHoldBatch(e.target.checked)}
            />
          )}
        </>
      )}
      <TextInput label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
      {problems.length > 0 && (
        <ul className="wms-problems" aria-label="Before saving">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
