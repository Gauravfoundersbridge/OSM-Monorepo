import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { bpToPercent, percentToBp } from '../purchaseForm';
import { getPurchaseSettings, savePurchaseSettings } from '../purchasesApi';
import { PurchaseSettings } from '../purchaseTypes';

/** Purchase settings: three-way match tolerances and whether goods must be received first. */
export function PurchaseSettingsPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => getPurchaseSettings(entity.id), `${entity.id}|purchase-settings`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  return (
    <SettingsForm key={JSON.stringify(data.data)} settings={data.data} onSaved={data.setData} />
  );
}

function SettingsForm({
  settings,
  onSaved,
}: {
  settings: PurchaseSettings;
  onSaved: (s: PurchaseSettings) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [price, setPrice] = useState(bpToPercent(settings.priceToleranceBp));
  const [quantity, setQuantity] = useState(bpToPercent(settings.quantityToleranceBp));
  const [requireReceipt, setRequireReceipt] = useState(settings.requireReceipt);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const priceBp = percentToBp(price);
    const quantityBp = percentToBp(quantity);
    const problems: string[] = [];
    if (priceBp === null) problems.push('Price tolerance must be a percentage from 0 to 50');
    if (quantityBp === null) problems.push('Quantity tolerance must be a percentage from 0 to 50');
    setSaved(false);
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      const result = await savePurchaseSettings(entity.id, {
        priceToleranceBp: priceBp!,
        quantityToleranceBp: quantityBp!,
        requireReceipt,
      });
      setErrors([]);
      setSaved(true);
      onSaved(result);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PageHeader
        title="Purchase Settings"
        subtitle="How strictly a bill is checked against its purchase order and goods received."
        actions={
          <button type="submit" className="primary" disabled={busy}>
            Save
          </button>
        }
      />
      <ErrorList errors={errors} />
      {saved && <p className="notice">Saved.</p>}
      <section className="card stack">
        <label>
          Price tolerance %
          <input
            className="num"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
          <span className="small muted">
            A bill rate this much above the order rate still matches.
          </span>
        </label>
        <label>
          Quantity tolerance %
          <input
            className="num"
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <span className="small muted">
            Billing or receiving this much over the order still matches.
          </span>
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={requireReceipt}
            onChange={(e) => setRequireReceipt(e.target.checked)}
          />
          Goods must be received before they are billed
        </label>
      </section>
    </form>
  );
}
