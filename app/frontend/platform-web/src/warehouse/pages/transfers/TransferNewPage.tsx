import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  useBatchesQuery,
  useCreateTransferMutation,
  useTransferQuery,
  useUpdateTransferMutation,
  useWarehousesQuery,
} from '../../api/warehouseApi';
import type { TransferDetail } from '../../api/types';
import {
  NumberInput,
  PageHeader,
  Select,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { SkuPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatQty } from '../page-utils';
import { ActionError } from '../P9Kit';
import { RequireLocation } from '../RequireLocation';
import { TransfersNav } from './TransfersKit';

interface DraftLine {
  skuId: string;
  skuCode: string;
  batchId: string;
  batchNo: string;
  qty: number;
}

/** New STN (spec §7.8): from the current warehouse to another of the brand's locations. */
export function TransferNewPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="New stock transfer"
        subtitle="Creates a draft STN. It is approved, picked and dispatched from the source warehouse."
        crumbs={[{ label: 'Transfers', to: '/warehouse/transfers' }, { label: 'New STN' }]}
      />
      <TransfersNav />
      <RequireLocation>
        {(locationId) => <TransferForm fromLocationId={locationId} />}
      </RequireLocation>
    </>
  );
}

/** Edit a draft STN: lines, expected days and notes (the route is fixed once created). */
export function TransferEditPage(): JSX.Element {
  const { id = '' } = useParams();
  const transfer = useTransferQuery(id, { skip: !id });
  const t = transfer.data;
  return (
    <>
      <PageHeader
        title={t ? `Edit STN ${t.stnNo}` : 'Edit STN'}
        subtitle="Only draft STNs can change. Approval runs again on the new value."
        crumbs={[
          { label: 'Transfers', to: '/warehouse/transfers' },
          ...(t ? [{ label: t.stnNo, to: `/warehouse/transfers/${t.id}` }] : []),
          { label: 'Edit' },
        ]}
      />
      <TransfersNav />
      {transfer.isLoading && <p className="wms-muted">Loading…</p>}
      {transfer.isError && <ActionError message="Could not load this STN." />}
      {t && t.status !== 'draft' && (
        <p className="wms-muted">
          {t.stnNo} is {humanise(t.status)}: only draft STNs can be edited.
        </p>
      )}
      {t && t.status === 'draft' && (
        <TransferForm key={`${t.id}-${t.version}`} fromLocationId={t.fromLocationId} existing={t} />
      )}
    </>
  );
}

function TransferForm({
  fromLocationId,
  existing,
}: {
  fromLocationId: string;
  existing?: TransferDetail;
}): JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const canCreate = usePermission('wms.transfers.create');
  const warehouses = useWarehousesQuery({ page_size: 200 });
  const [create, { isLoading: creating }] = useCreateTransferMutation();
  const [update, { isLoading: updating }] = useUpdateTransferMutation();
  const isLoading = creating || updating;
  const [toLocationId, setTo] = useState(existing?.toLocationId ?? '');
  const [expectedDays, setExpectedDays] = useState(String(existing?.expectedDays ?? 2));
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    (existing?.lines ?? []).map((l) => ({
      skuId: l.skuId,
      skuCode: l.skuCode,
      batchId: l.batchId ?? '',
      batchNo: l.batchNo ?? '',
      qty: l.qty,
    })),
  );
  const [skuId, setSkuId] = useState('');
  const [skuCode, setSkuCode] = useState('');
  const [batchId, setBatchId] = useState('');
  const [qty, setQty] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const batches = useBatchesQuery(
    { sku_id: skuId, page_size: 100, sort: 'expiry:asc' },
    { skip: !skuId },
  );

  const all = warehouses.data?.data ?? [];
  const from = all.find((w) => w.id === fromLocationId);
  const destinations = all.filter(
    (w) => w.id !== fromLocationId && w.kind !== 'in_transit' && w.status !== 'closed',
  );
  const units = Number(qty);
  const lineValid = skuId && Number.isInteger(units) && units > 0;

  const addLine = (): void => {
    if (!lineValid) return;
    const batch = batches.data?.data.find((b) => b.id === batchId);
    setLines((l) => [
      ...l,
      {
        skuId,
        skuCode: skuCode || skuId.slice(0, 8),
        batchId,
        batchNo: batch?.batchNo ?? '',
        qty: units,
      },
    ]);
    setSkuId('');
    setSkuCode('');
    setBatchId('');
    setQty('');
  };

  const submit = async (): Promise<void> => {
    const payload = {
      ...(expectedDays ? { expectedDays: Number(expectedDays) } : {}),
      lines: lines.map((l) => ({
        skuId: l.skuId,
        ...(l.batchId ? { batchId: l.batchId } : {}),
        qty: l.qty,
      })),
    };
    const result = existing
      ? await update({
          id: existing.id,
          version: existing.version,
          notes: notes.trim(),
          ...payload,
        })
      : await create({
          fromLocationId,
          toLocationId,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          ...payload,
        });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data) {
      toast(
        existing ? `${result.data.stnNo} updated` : `${result.data.stnNo} created as a draft`,
        'success',
      );
      navigate(`/warehouse/transfers/${result.data.id}`);
    }
  };

  if (!canCreate) return <p className="wms-muted">You need permission to create transfers.</p>;

  return (
    <>
      {failure && <ActionError message={failure} />}
      <div className="wms-card">
        <h2>Route</h2>
        <div className="wms-form-grid three">
          <TextInput label="From" value={from ? `${from.code} — ${from.name}` : '…'} readOnly />
          {existing ? (
            <TextInput label="To" value={existing.toLocationCode} readOnly />
          ) : (
            <Select
              label="To"
              value={toLocationId}
              placeholder="Choose a location"
              options={destinations.map((w) => ({
                value: w.id,
                label: `${w.code} — ${w.name}${w.kind !== 'warehouse' ? ` (${humanise(w.kind)})` : ''}`,
              }))}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
          <NumberInput
            label="Expected days in transit"
            min={0}
            step={1}
            value={expectedDays}
            onChange={(e) => setExpectedDays(e.target.value)}
          />
        </div>
        <TextInput
          label="Notes (optional)"
          value={notes}
          maxLength={500}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div className="wms-card">
        <h2>Lines</h2>
        <div className="wms-form-grid four">
          <SkuPicker
            value={skuId}
            onChange={(id, code) => {
              setSkuId(id);
              setSkuCode(code ?? '');
              setBatchId('');
            }}
          />
          <Select
            label="Batch (optional)"
            value={batchId}
            placeholder="Any (FEFO)"
            options={(batches.data?.data ?? []).map((b) => ({
              value: b.id,
              label: `${b.batchNo}${b.expiresOn ? ` (exp ${b.expiresOn})` : ''}`,
            }))}
            onChange={(e) => setBatchId(e.target.value)}
          />
          <NumberInput
            label="Quantity"
            min={1}
            step={1}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <div>
            <button type="button" className="wms-btn" disabled={!lineValid} onClick={addLine}>
              Add line
            </button>
          </div>
        </div>
        {lines.length === 0 ? (
          <p className="wms-muted">No lines yet.</p>
        ) : (
          <table className="wms-table" aria-label="Transfer lines">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Batch</th>
                <th className="num">Qty</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={`${l.skuId}-${l.batchId}-${i}`}>
                  <td>{l.skuCode}</td>
                  <td>{l.batchNo || 'Any (FEFO)'}</td>
                  <td className="num">{formatQty(l.qty)}</td>
                  <td>
                    <button
                      type="button"
                      className="wms-link"
                      onClick={() => setLines((all) => all.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="wms-form-actions">
          <button
            type="button"
            className="wms-btn primary"
            disabled={!toLocationId || lines.length === 0 || isLoading}
            onClick={() => void submit()}
          >
            {existing ? 'Save changes' : 'Create STN'}
          </button>
        </div>
      </div>
    </>
  );
}
