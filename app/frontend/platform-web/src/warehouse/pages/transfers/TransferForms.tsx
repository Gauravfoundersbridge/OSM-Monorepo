import { FormEvent, useState } from 'react';
import type { TransferDetail } from '../../api/types';
import { useDispatchTransferMutation, useReceiveTransferMutation } from '../../api/warehouseApi';
import { NumberInput, TextInput, useToast } from '../../components';
import { clientEventId } from '../inbound/inbound-utils';
import { BinPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatQty } from '../page-utils';
import { ActionError } from '../P9Kit';

/** Dispatch: vehicle (and transporter); picks first if needed, then stock leaves the source. */
export function DispatchForm({ transfer: t }: { transfer: TransferDetail }): JSX.Element {
  const toast = useToast();
  const [dispatch, { isLoading }] = useDispatchTransferMutation();
  const [vehicleNo, setVehicleNo] = useState('');
  const [transporter, setTransporter] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await dispatch({
      id: t.id,
      vehicleNo: vehicleNo.trim(),
      ...(transporter.trim() ? { transporterName: transporter.trim() } : {}),
      clientEventId: clientEventId('stn-dispatch'),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      toast(
        `${t.stnNo} dispatched${result.data.challanNo ? ` · challan ${result.data.challanNo}` : ''}${
          result.data.ewayBillNo ? ` · e-way bill ${result.data.ewayBillNo}` : ''
        }`,
        'success',
      );
  };

  return (
    <form className="wms-card" onSubmit={submit} aria-label="Dispatch">
      <h2>Dispatch</h2>
      <p className="wms-muted">
        Stock leaves {t.fromLocationCode} and is in transit until {t.toLocationCode} receives it.
        The delivery challan (and an e-way bill above ₹50,000) is generated on dispatch.
      </p>
      {failure && <ActionError message={failure} />}
      <div className="wms-form-grid">
        <TextInput
          label="Vehicle number"
          value={vehicleNo}
          maxLength={40}
          onChange={(e) => setVehicleNo(e.target.value)}
        />
        <TextInput
          label="Transporter (optional)"
          value={transporter}
          maxLength={120}
          onChange={(e) => setTransporter(e.target.value)}
        />
      </div>
      <div className="wms-form-actions">
        <button type="submit" className="wms-btn primary" disabled={!vehicleNo.trim() || isLoading}>
          Dispatch
        </button>
      </div>
    </form>
  );
}

/** Receive at the destination: received quantity per line; a shortfall leaves a discrepancy. */
export function ReceiveForm({ transfer: t }: { transfer: TransferDetail }): JSX.Element {
  const toast = useToast();
  const [receive, { isLoading }] = useReceiveTransferMutation();
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(t.lines.map((l) => [l.id, String(l.dispatchedQty)])),
  );
  const [binId, setBinId] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const invalid = t.lines.some((l) => {
    const n = Number(qty[l.id]);
    return qty[l.id] === '' || !Number.isInteger(n) || n < 0 || n > l.dispatchedQty;
  });
  const short = t.lines.reduce((n, l) => n + l.dispatchedQty - (Number(qty[l.id]) || 0), 0);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await receive({
      id: t.id,
      ...(binId ? { receivingBinId: binId } : {}),
      lines: t.lines.map((l) => ({ lineId: l.id, receivedQty: Number(qty[l.id]) })),
      clientEventId: clientEventId('stn-receive'),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err && 'data' in result && result.data)
      toast(
        result.data.status === 'closed'
          ? `${t.stnNo} received in full and closed`
          : `${t.stnNo} received with ${formatQty(result.data.discrepancyUnits)} unit(s) discrepancy`,
        'success',
      );
  };

  return (
    <form className="wms-card" id="receive" onSubmit={submit} aria-label="Receive transfer">
      <h2>Receive at {t.toLocationCode}</h2>
      <p className="wms-muted">
        {t.toLocationKind === 'warehouse'
          ? 'A transfer GRN is booked and put-away tasks appear in Inbound.'
          : 'Stock is booked straight into this location.'}
      </p>
      {failure && <ActionError message={failure} />}
      <table className="wms-table" aria-label="Receive lines">
        <thead>
          <tr>
            <th>SKU</th>
            <th>Batch</th>
            <th className="num">Dispatched</th>
            <th>Received</th>
          </tr>
        </thead>
        <tbody>
          {t.lines.map((l) => (
            <tr key={l.id}>
              <td>
                {l.skuCode} <span className="wms-muted">{l.skuName}</span>
              </td>
              <td>{l.batchNo ?? '—'}</td>
              <td className="num">{formatQty(l.dispatchedQty)}</td>
              <td>
                <NumberInput
                  label={`Received ${l.skuCode}`}
                  min={0}
                  max={l.dispatchedQty}
                  step={1}
                  value={qty[l.id] ?? ''}
                  onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {t.toLocationKind === 'warehouse' && (
        <BinPicker
          locationId={t.toLocationId}
          label="Receiving bin (optional)"
          value={binId}
          onChange={(id) => setBinId(id)}
        />
      )}
      {short > 0 && !invalid && (
        <div className="wms-banner warn" role="status">
          {formatQty(short)} unit(s) short. The STN will stay open with a discrepancy you can
          dispute.
        </div>
      )}
      <div className="wms-form-actions">
        <button type="submit" className="wms-btn primary" disabled={invalid || isLoading}>
          Receive
        </button>
      </div>
    </form>
  );
}
