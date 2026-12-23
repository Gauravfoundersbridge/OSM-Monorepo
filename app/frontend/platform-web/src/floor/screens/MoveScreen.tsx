import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { findBin, findSku, type SkuHit } from '../lib/barcode';
import type { FloorBin } from '../lib/types';
import { useFeedback } from '../lib/use-feedback';

type Step = 'from' | 'item' | 'qty' | 'to';

/**
 * Move (task.md §11): scan from-bin → item → qty → scan to-bin → Done. Sent as a `move` event;
 * the server plans and executes it, and rejects it if the from-bin no longer holds the stock.
 */
export function MoveScreen() {
  const f = useFloor();
  const navigate = useNavigate();
  const fb = useFeedback();
  const [step, setStep] = useState<Step>('from');
  const [from, setFrom] = useState<FloorBin | null>(null);
  const [item, setItem] = useState<SkuHit | null>(null);
  const [qty, setQty] = useState(1);
  const [count, setCount] = useState(0);
  const bins = f.boot?.masters.bins ?? [];

  const reset = () => {
    setStep('from');
    setFrom(null);
    setItem(null);
    setQty(1);
  };

  const onScan = async (code: string) => {
    if (step === 'from') {
      const bin = findBin(bins, code);
      if (!bin) return fb.give('error', `Unknown bin ${code}`);
      fb.give('success');
      setFrom(bin);
      setStep('item');
    } else if (step === 'item' || step === 'qty') {
      const hit = findSku(f.boot?.masters.skus ?? [], code);
      if (!hit) return fb.give('error', `Unknown item ${code}`);
      if (item && hit.sku.id !== item.sku.id)
        return fb.give('warning', `Moving ${item.sku.code}; scan the to-bin next`);
      fb.give('success');
      setQty(item ? +(qty + hit.qtyPer).toFixed(3) : hit.qtyPer);
      setItem(hit);
      setStep('qty');
    } else if (step === 'to') {
      const bin = findBin(bins, code);
      if (!bin) return fb.give('error', `Unknown bin ${code}`);
      if (bin.id === from?.id) return fb.give('error', 'Scan a different bin to move into');
      if (bin.status === 'blocked') return fb.give('error', `${bin.code} is blocked`);
      if (!from || !item) return;
      await f.record({
        kind: 'move',
        payload: { skuId: item.sku.id, fromBinId: from.id, toBinId: bin.id, qty },
        summary: `Move ${qty} × ${item.sku.code} ${from.code} → ${bin.code}`,
      });
      fb.give('success', `Moved ${qty} × ${item.sku.code} to ${bin.code}`);
      setCount((c) => c + 1);
      reset();
    }
  };

  const prompt = {
    from: 'Scan the bin to move from',
    item: `Scan item in ${from?.code ?? ''}`,
    qty: `Scan more ${item?.sku.code ?? ''}, or set the quantity`,
    to: 'Scan the bin to move into',
  }[step];

  return (
    <Screen title="Move" onBack={() => navigate('/floor')} flash={fb.flash}>
      {f.blocked && step === 'from' ? (
        <p className="fl-error-text">Sync needed before new moves.</p>
      ) : (
        <ScanInput prompt={prompt} onScan={(c) => void onScan(c)} />
      )}
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}
      {(from || item) && (
        <div className="fl-card">
          {from && <p>From {from.code}</p>}
          {item && (
            <p>
              {item.sku.code} <small>{item.sku.name}</small>
            </p>
          )}
          {step === 'qty' && (
            <>
              <QtyInput value={qty} onChange={setQty} label="Units" />
              <button
                className="fl-btn primary block"
                type="button"
                disabled={!(qty > 0)}
                onClick={() => setStep('to')}
              >
                Next: scan the to-bin
              </button>
            </>
          )}
          <button className="fl-btn block ghost" type="button" onClick={reset}>
            Start over
          </button>
        </div>
      )}
      {count > 0 && <p className="fl-hint">{count} move(s) recorded this visit.</p>}
    </Screen>
  );
}
