import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { RateQuote } from '../couriers/types';
import { errorMessages } from '../orders/api';
import { formatPaise } from '../orders/totals';
import { OrderDetail } from '../orders/types';
import { createShipment } from './api';
import { defaultPackage } from './packages';
import { PackagesEditor } from './PackagesEditor';
import { PackageInput } from './types';
import { Dialog } from './ui';

/** ClickPost "Ship now": chosen courier + packages → POST /v1/shipments → shipment record. */
export function CreateShipmentDialog({
  order,
  quote,
  onClose,
}: {
  order: OrderDetail;
  quote: RateQuote;
  onClose: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const [packages, setPackages] = useState<PackageInput[]>([
    defaultPackage(order.weightEstimateG || 500),
  ]);
  const [generate, setGenerate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  async function submit() {
    setBusy(true);
    setErrors([]);
    try {
      const record = await createShipment({
        orderId: order.id,
        courierAccountId: quote.courierAccountId,
        mode: quote.mode,
        packages,
        generateLabel: generate,
      });
      navigate(`/orders/shipments/${record.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Ship order ${order.orderNo}`} onClose={onClose} wide>
      <div className="ship-summary">
        <div>
          <span className="fact-label">Courier</span>
          <strong>{quote.label}</strong> <span className="muted">· {quote.mode}</span>
        </div>
        <div>
          <span className="fact-label">Zone · TAT</span>
          {quote.zone ?? '—'} · {quote.tatDays != null ? `${quote.tatDays} d` : '—'}
        </div>
        <div>
          <span className="fact-label">Expected cost</span>
          {quote.totalPaise != null ? formatPaise(quote.totalPaise) : '—'}
        </div>
        <div>
          <span className="fact-label">To</span>
          {order.shippingAddress.city} {order.shippingAddress.pincode}
        </div>
      </div>
      <h3>Packages</h3>
      <PackagesEditor value={packages} onChange={setPackages} />
      <label className="check-inline">
        <input type="checkbox" checked={generate} onChange={(e) => setGenerate(e.target.checked)} />
        Generate the AWB and label now
      </label>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Go back
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || packages.some((p) => p.declaredWeightG <= 0)}
          onClick={() => void submit()}
        >
          {busy ? 'Creating…' : generate ? 'Create shipment and label' : 'Create shipment'}
        </button>
      </div>
    </Dialog>
  );
}
