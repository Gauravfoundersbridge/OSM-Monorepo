import { useEffect, useState } from 'react';
import { useCreateMoveMutation, usePlaceHoldMutation } from '../../api/warehouseApi';
import type { HoldScope, StockState } from '../../api/types';
import { Checkbox, Modal, NumberInput, Select, TextInput, usePermission } from '../../components';
import { BinPicker, SkuPicker } from './InventoryKit';
import { useReasonOptions, useResultToast } from './inventory-utils';

/** What a hold is placed on; preset from the row the user acted on. */
export interface HoldTarget {
  locationId: string;
  scopeKind: HoldScope;
  scopeId: string;
  label: string;
}

/** Place a hold (P4-FE-05): stock stays in place but leaves sellable at once. */
export function HoldDialog({
  target,
  onClose,
}: {
  target: HoldTarget | null;
  onClose: () => void;
}): JSX.Element {
  const reasons = useReasonOptions(['hold']);
  const [placeHold, { isLoading }] = usePlaceHoldMutation();
  const report = useResultToast();
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    setReasonCode('');
    setNote('');
  }, [target]);
  const submit = async (): Promise<void> => {
    if (!target) return;
    const { label: _label, ...scope } = target;
    void _label;
    const result = await placeHold({ ...scope, reasonCode, note: note || undefined });
    if (report(result, `Hold placed on ${target.label}`)) onClose();
  };
  return (
    <Modal
      open={target !== null}
      title="Place hold"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={!reasonCode || isLoading}
            onClick={submit}
          >
            Place hold
          </button>
        </>
      }
    >
      <p>
        Hold <strong>{target?.label}</strong>. Stock stays where it is but is no longer sellable or
        reservable until the hold is released.
      </p>
      <Select
        label="Reason"
        value={reasonCode}
        placeholder="Select a reason…"
        options={reasons.map((r) => ({ value: r.code, label: r.label }))}
        onChange={(e) => setReasonCode(e.target.value)}
      />
      <TextInput label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  );
}

export interface MovePreset {
  locationId: string;
  skuId?: string;
  skuLabel?: string;
  batchId?: string | null;
  fromBinId?: string;
  fromBinLabel?: string;
  state?: StockState;
  maxQty?: number;
}

/** Create a bin move task; supervisors can execute it at once (P4-FE-05). */
export function MoveDialog({
  preset,
  onClose,
}: {
  preset: MovePreset | null;
  onClose: () => void;
}): JSX.Element {
  const canDirect = usePermission('wms.stock.adjust');
  const [createMove, { isLoading }] = useCreateMoveMutation();
  const report = useResultToast();
  const [skuId, setSkuId] = useState('');
  const [fromBinId, setFromBinId] = useState('');
  const [toBinId, setToBinId] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [executeNow, setExecuteNow] = useState(false);
  useEffect(() => {
    setSkuId(preset?.skuId ?? '');
    setFromBinId(preset?.fromBinId ?? '');
    setToBinId('');
    setQty(preset?.maxQty ? String(preset.maxQty) : '');
    setNote('');
    setExecuteNow(false);
  }, [preset]);
  const qtyNum = Number(qty);
  const valid =
    skuId &&
    fromBinId &&
    toBinId &&
    fromBinId !== toBinId &&
    qtyNum > 0 &&
    (!preset?.maxQty || qtyNum <= preset.maxQty);
  const submit = async (): Promise<void> => {
    if (!preset || !valid) return;
    const result = await createMove({
      locationId: preset.locationId,
      skuId,
      batchId: preset.batchId ?? undefined,
      fromBinId,
      toBinId,
      qty: qtyNum,
      state: preset.state,
      note: note || undefined,
      executeNow: executeNow || undefined,
    });
    if (report(result, executeNow ? 'Stock moved' : 'Move task created')) onClose();
  };
  return (
    <Modal
      open={preset !== null}
      title="Move stock"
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
            {executeNow ? 'Move now' : 'Create task'}
          </button>
        </>
      }
    >
      {preset?.skuLabel ? (
        <p>
          SKU <strong>{preset.skuLabel}</strong>
          {preset.fromBinLabel && (
            <>
              {' '}
              from <strong>{preset.fromBinLabel}</strong>
            </>
          )}
        </p>
      ) : (
        <SkuPicker value={skuId} onChange={setSkuId} />
      )}
      {preset && !preset.fromBinId && (
        <BinPicker
          locationId={preset.locationId}
          label="From bin"
          value={fromBinId}
          onChange={setFromBinId}
        />
      )}
      {preset && (
        <BinPicker
          locationId={preset.locationId}
          label="To bin"
          value={toBinId}
          onChange={setToBinId}
        />
      )}
      <NumberInput
        label="Quantity"
        min={1}
        value={qty}
        hint={preset?.maxQty ? `Up to ${preset.maxQty} in the source bin` : undefined}
        onChange={(e) => setQty(e.target.value)}
      />
      <TextInput label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
      {canDirect && (
        <Checkbox
          label="Move now (skip the task queue)"
          checked={executeNow}
          onChange={(e) => setExecuteNow(e.target.checked)}
        />
      )}
    </Modal>
  );
}
