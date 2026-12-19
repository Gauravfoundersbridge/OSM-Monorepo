import { useState } from 'react';
import type { PackageDetail, PutBackOrder } from '../../api/types';
import { usePutBackMutation, useUnpackPackageMutation } from '../../api/warehouseApi';
import { Modal, TextInput } from '../../components';
import { BinPicker } from '../inventory/InventoryKit';
import { useResultToast } from '../inventory/inventory-utils';
import { formatQty } from '../page-utils';
import { packageOf } from './outbound-utils';

const OUTCOMES: Record<string, string> = {
  restock: 'returned to stock',
  repack: 'back to picked, ready to repack',
  discarded_open: 'emptied; its items are back to picked',
};

/**
 * Unpack a package (task.md §7.7): an open package drops its items, a closed one of an active
 * order goes back to picked, a closed one of a cancelled order goes back to stock (original bin
 * or the chosen bin). A manifested package is refused (it becomes an RTO).
 */
export function UnpackDialog({
  pkg,
  onClose,
  onDone,
}: {
  pkg: Pick<
    PackageDetail,
    'id' | 'ref' | 'status' | 'locationId' | 'packageNo' | 'packageCount' | 'unpackReason'
  >;
  onClose: () => void;
  onDone?: () => void;
}): JSX.Element {
  const [unpack, { isLoading }] = useUnpackPackageMutation();
  const report = useResultToast();
  const [reason, setReason] = useState(pkg.unpackReason ?? '');
  const [toBinId, setToBinId] = useState('');

  const submit = async (): Promise<void> => {
    const result = await unpack({
      id: pkg.id,
      reason: reason.trim(),
      toBinId: toBinId || undefined,
    });
    const outcome = 'data' in result && result.data ? OUTCOMES[result.data.outcome] : '';
    if (report(result, `${pkg.ref} unpacked${outcome ? `: ${outcome}` : ''}`)) {
      onDone?.();
      onClose();
    }
  };

  return (
    <Modal
      open
      title={`Unpack ${pkg.ref}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="wms-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wms-btn danger"
            disabled={!reason.trim() || isLoading}
            onClick={() => void submit()}
          >
            {isLoading ? 'Unpacking…' : 'Unpack'}
          </button>
        </>
      }
    >
      <p>
        Package {packageOf(pkg)}.{' '}
        {pkg.status === 'open'
          ? 'The items come out of the box and go back to picked.'
          : 'If the order is still active the units go back to picked for repacking; if it was cancelled they go back to stock.'}
      </p>
      <TextInput
        label="Reason"
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
      />
      {pkg.status !== 'open' && (
        <BinPicker
          locationId={pkg.locationId}
          label="Put back into bin (optional, cancelled orders)"
          value={toBinId}
          onChange={setToBinId}
        />
      )}
      <p className="wms-muted">Leave the bin empty to return units to the bin they came from.</p>
    </Modal>
  );
}

/** Put picked units of a cancelled order back into stock (OMS cancel after picking). */
export function PutBackDialog({
  order,
  locationId,
  onClose,
}: {
  order: PutBackOrder;
  locationId: string;
  onClose: () => void;
}): JSX.Element {
  const [putBack, { isLoading }] = usePutBackMutation();
  const report = useResultToast();
  const [toBinId, setToBinId] = useState('');
  const [note, setNote] = useState('');
  const name = order.orderNo ?? order.orderId;

  const submit = async (): Promise<void> => {
    const result = await putBack({
      orderId: order.orderId,
      toBinId: toBinId || undefined,
      note: note.trim() || undefined,
    });
    const units = 'data' in result && result.data ? result.data.units : order.units;
    if (report(result, `${formatQty(units)} unit(s) of ${name} put back`)) onClose();
  };

  return (
    <Modal
      open
      title={`Put back ${name}`}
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
            onClick={() => void submit()}
          >
            {isLoading ? 'Putting back…' : 'Put back'}
          </button>
        </>
      }
    >
      <p>The order was cancelled after picking. These picked units go back to stock:</p>
      <ul className="wms-trail">
        {order.positions.map((p) => (
          <li key={`${p.skuId}-${p.batchId ?? ''}-${p.binId}`}>
            {formatQty(p.qty)} × {p.skuCode}
            {p.batchNo ? ` (batch ${p.batchNo})` : ''} from {p.binCode}
          </li>
        ))}
      </ul>
      {locationId && (
        <BinPicker
          locationId={locationId}
          label="Put back into bin (optional)"
          value={toBinId}
          onChange={setToBinId}
        />
      )}
      <p className="wms-muted">Leave the bin empty to return units to the bin they came from.</p>
      <TextInput
        label="Note (optional)"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
    </Modal>
  );
}
