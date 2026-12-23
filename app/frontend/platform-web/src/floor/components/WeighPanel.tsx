import { useState } from 'react';
import {
  bluetoothSupported,
  connectBluetooth,
  connectSerial,
  protocolOf,
  readSettled,
  serialSupported,
  type ScaleConnection,
} from '../lib/scale';
import type { ScaleConfig, WeightSource } from '../lib/types';

/**
 * Weigh the sealed box (task.md §14): read a steady weight from the station scale over Web
 * Serial or Web Bluetooth, or type it in. A typed weight is recorded as `manual` and shown as
 * weaker evidence everywhere.
 */
export function WeighPanel({
  scale,
  disabled,
  onWeight,
}: {
  scale: ScaleConfig | null;
  disabled?: boolean;
  onWeight(weightG: number, source: WeightSource, scaleId: string | null): void;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [live, setLive] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [reading, setReading] = useState(false);
  const protocol = protocolOf(scale?.protocol);
  const unit = scale?.unit || 'kg';
  const serial = serialSupported();
  const bluetooth = bluetoothSupported();

  const read = async (how: 'serial' | 'bluetooth') => {
    setReading(true);
    setStatus('Put the box on the scale and keep it still…');
    let conn: ScaleConnection | null = null;
    try {
      conn =
        how === 'serial'
          ? await connectSerial(protocol, unit)
          : await connectBluetooth(protocol, unit);
      const weight = await readSettled(conn, 8000, (_raw, r) => {
        if (r) setLive(`${r.weightG} g${r.stable ? '' : ' (moving)'}`);
      });
      if (weight === null)
        setStatus('No steady weight. Keep the box still and read again, or type the weight.');
      else {
        setStatus(null);
        onWeight(weight, 'scale', scale?.id ?? null);
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'The scale could not be read');
    } finally {
      setReading(false);
      await conn?.close().catch(() => undefined);
    }
  };

  const grams = Number(typed);
  return (
    <div className="fl-weigh">
      {(serial || bluetooth) && (
        <div className="fl-row">
          {serial && (
            <button
              className="fl-btn primary"
              type="button"
              disabled={disabled || reading}
              onClick={() => void read('serial')}
            >
              Read scale (USB)
            </button>
          )}
          {bluetooth && (
            <button
              className="fl-btn"
              type="button"
              disabled={disabled || reading}
              onClick={() => void read('bluetooth')}
            >
              Read scale (Bluetooth)
            </button>
          )}
        </div>
      )}
      {scale && (
        <p className="fl-hint">
          Scale {scale.code} · {scale.name}
        </p>
      )}
      {live && reading && <p className="fl-big">{live}</p>}
      {status && <p className="fl-warn-text">{status}</p>}
      <form
        className="fl-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (grams > 0) {
            onWeight(Math.round(grams * 10) / 10, 'manual', null);
            setTyped('');
          }
        }}
      >
        <input
          className="fl-input"
          aria-label="Weight in grams"
          inputMode="decimal"
          placeholder="Weight (g)"
          value={typed}
          disabled={disabled}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button className="fl-btn" type="submit" disabled={disabled || !(grams > 0)}>
          Use typed weight
        </button>
      </form>
      <p className="fl-hint">
        {serial || bluetooth
          ? 'A typed weight is marked MANUAL (weaker evidence for courier disputes).'
          : 'This device cannot read a scale: type the weight. It is marked MANUAL (weaker evidence).'}
      </p>
    </div>
  );
}
