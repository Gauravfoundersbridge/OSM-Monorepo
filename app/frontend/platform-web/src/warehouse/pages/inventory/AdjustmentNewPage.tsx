import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  useAdjustmentQuery,
  useBatchesQuery,
  useCreateAdjustmentMutation,
  usePositionsQuery,
  useUpdateAdjustmentMutation,
} from '../../api/warehouseApi';
import type {
  AdjustmentDetail,
  AdjustmentKind,
  AdjustmentLineInput,
  ReasonKind,
} from '../../api/types';
import {
  EmptyState,
  ErrorState,
  NumberInput,
  PageHeader,
  Select,
  Skeleton,
  TextInput,
  humanise,
  usePermission,
} from '../../components';
import { useWmsLocation } from '../../location';
import { formatQty, options } from '../page-utils';
import { BinPicker, InventoryNav, SkuPicker } from './InventoryKit';
import { ADJUSTMENT_KINDS, signedQty, useReasonOptions, useResultToast } from './inventory-utils';

/** Reason-code kinds allowed per adjustment kind (mirrors the service). */
const REASON_KINDS: Record<AdjustmentKind, ReasonKind[]> = {
  count: ['adjustment'],
  correction: ['adjustment'],
  found: ['adjustment'],
  damage: ['damage'],
  scrap: ['damage', 'adjustment'],
};
const KIND_HELP: Record<AdjustmentKind, string> = {
  count: 'Physical count differs from the system. Enter + or − per position.',
  correction: 'Fix a booking error. Enter + or − per position.',
  found: 'Stock found that the system did not know about. Quantities are added.',
  damage:
    'Damaged stock moves to the damaged state (optionally to a damage bin); it is not written off yet.',
  scrap: 'Write stock off. Quantities are removed and valued at FIFO cost.',
};

export interface DraftLine extends AdjustmentLineInput {
  label: string;
}

/** A saved line as the editor holds it (draft editing; the service replaces all lines on save). */
function toDraftLine(kind: AdjustmentKind, l: AdjustmentDetail['lines'][number]): DraftLine {
  return {
    skuId: l.skuId,
    binId: l.binId ?? undefined,
    batchId: l.batchId ?? undefined,
    state: kind === 'found' ? undefined : l.state,
    toBinId: l.toBinId ?? undefined,
    qtyDelta: l.qtyDelta,
    note: l.note ?? undefined,
    label: `${l.skuCode} · ${l.binCode ?? 'new stock'}${l.batchNo ? ` · ${l.batchNo}` : ''}${
      kind === 'found' ? '' : ` · ${humanise(l.state)}`
    }${l.toBinCode ? ` → ${l.toBinCode}` : ''}`,
  };
}

function LineEditor({
  locationId,
  kind,
  presetSku,
  onAdd,
}: {
  locationId: string;
  kind: AdjustmentKind;
  presetSku: string;
  onAdd: (line: DraftLine) => void;
}): JSX.Element {
  const [skuId, setSkuId] = useState(presetSku);
  const [skuLabel, setSkuLabel] = useState('');
  const [positionId, setPositionId] = useState('');
  const [binId, setBinId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [toBinId, setToBinId] = useState('');
  const [qty, setQty] = useState('');
  const positions = usePositionsQuery(
    { location_id: locationId, sku_id: skuId, page_size: 200, sort: 'bin:asc' },
    { skip: !skuId || kind === 'found' },
  );
  const batches = useBatchesQuery(
    { sku_id: skuId, page_size: 100, sort: 'expiry:asc' },
    { skip: !skuId || kind !== 'found' },
  );
  const adjustable = (positions.data?.data ?? []).filter(
    (p) => p.binId && !['reserved', 'picked', 'packed', 'dispatched', 'scrapped'].includes(p.state),
  );
  const position = adjustable.find((p) => p.id === positionId);
  const qtyNum = Number(qty);
  const delta = signedQty(kind, qtyNum);
  const valid =
    skuId &&
    qtyNum !== 0 &&
    !Number.isNaN(qtyNum) &&
    (kind === 'found'
      ? Boolean(binId)
      : position !== undefined && (delta > 0 || -delta <= position.qty));

  useEffect(() => setPositionId(''), [skuId]);

  const add = (): void => {
    if (!valid) return;
    if (kind === 'found') {
      onAdd({
        skuId,
        binId,
        batchId: batchId || undefined,
        qtyDelta: delta,
        label: `${skuLabel || batches.data?.data[0]?.skuCode || 'SKU'} → new stock`,
      });
    } else if (position) {
      onAdd({
        skuId,
        binId: position.binId!,
        batchId: position.batchId ?? undefined,
        state: position.state,
        toBinId: kind === 'damage' && toBinId ? toBinId : undefined,
        qtyDelta: delta,
        label: `${position.skuCode} · ${position.binCode}${position.batchNo ? ` · ${position.batchNo}` : ''} · ${humanise(position.state)} (has ${formatQty(position.qty)})`,
      });
    }
    setQty('');
    setPositionId('');
  };

  return (
    <div className="wms-card">
      <h2>Add a line</h2>
      <SkuPicker
        value={skuId}
        onChange={(id, code) => {
          setSkuId(id);
          setSkuLabel(code ?? '');
        }}
      />
      {skuId && kind !== 'found' && (
        <Select
          label="Position"
          value={positionId}
          placeholder={
            adjustable.length ? 'Choose bin / batch / state' : 'No stock of this SKU here'
          }
          options={adjustable.map((p) => ({
            value: p.id,
            label: `${p.binCode}${p.batchNo ? ` · ${p.batchNo}` : ''} · ${humanise(p.state)} · ${formatQty(p.qty)}`,
          }))}
          onChange={(e) => setPositionId(e.target.value)}
        />
      )}
      {skuId && kind === 'found' && (
        <>
          <BinPicker locationId={locationId} value={binId} onChange={setBinId} />
          <Select
            label="Batch"
            value={batchId}
            placeholder="No batch"
            options={(batches.data?.data ?? []).map((b) => ({
              value: b.id,
              label: `${b.batchNo}${b.expiresOn ? ` (exp ${b.expiresOn})` : ''}`,
            }))}
            onChange={(e) => setBatchId(e.target.value)}
          />
        </>
      )}
      {kind === 'damage' && (
        <BinPicker
          locationId={locationId}
          label="Move damaged stock to (optional)"
          value={toBinId}
          onChange={setToBinId}
        />
      )}
      <NumberInput
        label={kind === 'count' || kind === 'correction' ? 'Quantity change (±)' : 'Quantity'}
        value={qty}
        onChange={(e) => setQty(e.target.value)}
        hint={position ? `Currently ${formatQty(position.qty)} in this position` : undefined}
        error={
          position && delta < 0 && -delta > position.qty
            ? `Only ${formatQty(position.qty)} available to remove`
            : undefined
        }
      />
      <button type="button" className="wms-btn" disabled={!valid} onClick={add}>
        Add line
      </button>
    </div>
  );
}

/**
 * New adjustment (P4-FE-05): build lines, save as draft, then submit from the detail page.
 * At `adjustments/:id/edit` the same form edits a draft (reason, note, lines; kind and
 * warehouse are fixed once saved), with the draft's version as the optimistic check.
 */
export function AdjustmentNewPage(): JSX.Element {
  const { id: editId } = useParams();
  const editing = Boolean(editId);
  const draft = useAdjustmentQuery(editId ?? '', { skip: !editing });
  const [params] = useSearchParams();
  const { locationId: selected } = useWmsLocation();
  const locationId = draft.data?.locationId ?? (params.get('location_id') || selected);
  const canAdjust = usePermission('wms.stock.adjust');
  const navigate = useNavigate();
  const [kind, setKind] = useState<AdjustmentKind>('count');
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const reasons = useReasonOptions(REASON_KINDS[kind]);
  const [create, { isLoading: creating }] = useCreateAdjustmentMutation();
  const [update, { isLoading: updating }] = useUpdateAdjustmentMutation();
  const isLoading = creating || updating;
  const report = useResultToast();

  // Load the draft into the form once (later refetches must not wipe the person's edits).
  useEffect(() => {
    const a = draft.data;
    if (!a || loadedVersion !== null) return;
    setKind(a.kind);
    setReasonCode(a.reasonCode);
    setNote(a.note ?? '');
    setLines(a.lines.map((l) => toDraftLine(a.kind, l)));
    setLoadedVersion(a.version);
  }, [draft.data, loadedVersion]);

  if (!canAdjust)
    return (
      <EmptyState title="You cannot raise adjustments">Ask a supervisor or manager.</EmptyState>
    );
  if (editing) {
    if (draft.error)
      return (
        <ErrorState
          message={(draft.error as { message?: string }).message ?? 'Request failed'}
          onRetry={draft.refetch}
        />
      );
    if (!draft.data || loadedVersion === null) return <Skeleton lines={6} />;
    if (draft.data.status !== 'draft')
      return (
        <EmptyState title={`Adjustment ${draft.data.adjustmentNo} can no longer be edited`}>
          Only drafts can be edited; this one is {humanise(draft.data.status)}.
        </EmptyState>
      );
  }
  if (!locationId) return <EmptyState title="Choose a warehouse first" />;

  const changeKind = (next: AdjustmentKind): void => {
    setKind(next);
    setReasonCode('');
    setLines([]);
  };
  const strip = (all: DraftLine[]): AdjustmentLineInput[] =>
    all.map(({ label: _l, ...line }) => {
      void _l;
      return line;
    });
  const save = async (): Promise<void> => {
    if (editing && draft.data && loadedVersion !== null) {
      const result = await update({
        id: draft.data.id,
        version: loadedVersion,
        reasonCode,
        note,
        lines: strip(lines),
      });
      if (report(result, 'Draft updated'))
        navigate(`/warehouse/inventory/adjustments/${draft.data.id}`);
      return;
    }
    const result = await create({
      locationId,
      kind,
      reasonCode,
      note: note || undefined,
      lines: lines.map(({ label: _l, ...line }) => {
        void _l;
        return line;
      }),
    });
    if (report(result, 'Draft adjustment saved') && 'data' in result && result.data)
      navigate(`/warehouse/inventory/adjustments/${result.data.id}`);
  };

  return (
    <>
      <PageHeader
        title={editing ? `Edit draft ${draft.data?.adjustmentNo ?? ''}` : 'New adjustment'}
        subtitle={KIND_HELP[kind]}
        crumbs={[
          { label: 'Inventory' },
          { label: 'Adjustments', to: '/warehouse/inventory/adjustments' },
          ...(editing && draft.data
            ? [
                {
                  label: draft.data.adjustmentNo,
                  to: `/warehouse/inventory/adjustments/${draft.data.id}`,
                },
                { label: 'Edit' },
              ]
            : [{ label: 'New' }]),
        ]}
      />
      <InventoryNav />
      <div className="wms-two-col">
        <div className="wms-card">
          <h2>Details</h2>
          <Select
            label="Kind"
            value={kind}
            options={options(ADJUSTMENT_KINDS)}
            disabled={editing}
            hint={editing ? 'The kind is fixed once a draft is saved.' : undefined}
            onChange={(e) => changeKind(e.target.value as AdjustmentKind)}
          />
          <Select
            label="Reason"
            value={reasonCode}
            placeholder="Select a reason…"
            options={reasons.map((r) => ({ value: r.code, label: r.label }))}
            onChange={(e) => setReasonCode(e.target.value)}
          />
          <TextInput label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <LineEditor
          locationId={locationId}
          kind={kind}
          presetSku={params.get('sku_id') ?? ''}
          onAdd={(line) => setLines((current) => [...current, line])}
        />
      </div>
      <div className="wms-card">
        <h2>Lines ({lines.length})</h2>
        {lines.length === 0 ? (
          <p className="wms-muted">No lines yet.</p>
        ) : (
          <table className="wms-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Position</th>
                <th className="num">Change</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{l.label}</td>
                  <td className="num">{l.qtyDelta > 0 ? `+${l.qtyDelta}` : l.qtyDelta}</td>
                  <td>
                    <button
                      type="button"
                      className="wms-btn"
                      onClick={() => setLines((current) => current.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="wms-toolbar">
          <button
            type="button"
            className="wms-btn primary"
            disabled={!reasonCode || lines.length === 0 || isLoading}
            onClick={save}
          >
            {editing ? 'Save changes' : 'Save draft'}
          </button>
        </div>
      </div>
    </>
  );
}
