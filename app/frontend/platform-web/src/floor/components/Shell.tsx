import type { ReactNode } from 'react';
import { useFloor } from '../floor-state';

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
}

/** Status strip: who, where, online/offline, unsent actions, last sync (task.md §11 Sign-in/Home). */
export function StatusBar() {
  const f = useFloor();
  return (
    <div className="fl-status" role="status">
      <span className={`fl-dot ${f.online ? 'on' : 'off'}`} aria-hidden />
      <span>{f.online ? 'Online' : 'Offline'}</span>
      <span className="fl-sep">·</span>
      <span>
        {f.pending.length ? `${f.pending.length} to send` : 'All sent'}
        {f.syncing ? ' (sending…)' : ''}
      </span>
      <span className="fl-sep">·</span>
      <span>Synced {ago(f.lastSyncAt)}</span>
    </div>
  );
}

export function NoticeBar() {
  const { notice, setNotice } = useFloor();
  if (!notice) return null;
  return (
    <div className={`fl-notice ${notice.kind}`} role="alert">
      <span>{notice.text}</span>
      <button
        className="fl-link"
        type="button"
        onClick={() => setNotice(null)}
        aria-label="Close message"
      >
        ✕
      </button>
    </div>
  );
}

interface ScreenProps {
  title: string;
  children: ReactNode;
  /** Pause / Back: the only way out of a task screen (task.md §11 Principles). */
  onBack?: () => void;
  backLabel?: string;
  flash?: 'error' | 'warning' | null;
  footer?: ReactNode;
}

export function Screen({
  title,
  children,
  onBack,
  backLabel = 'Back',
  flash,
  footer,
}: ScreenProps) {
  const f = useFloor();
  return (
    <div className={`fl-screen${flash ? ` flash-${flash}` : ''}`}>
      <header className="fl-header">
        {onBack ? (
          <button className="fl-btn small ghost" type="button" onClick={onBack}>
            ‹ {backLabel}
          </button>
        ) : (
          <span className="fl-brand">Floor</span>
        )}
        <h1>{title}</h1>
        <span className="fl-who">
          {f.session?.user.displayName ?? f.device?.label ?? ''}
          {f.boot?.location ? ` · ${f.boot.location.code}` : ''}
        </span>
      </header>
      <StatusBar />
      <NoticeBar />
      <main className="fl-main">{children}</main>
      {footer && <footer className="fl-footer">{footer}</footer>}
    </div>
  );
}

/** Large digit keypad for PINs (no soft keyboard on shared handhelds). */
export function PinPad({
  value,
  onChange,
  max = 6,
}: {
  value: string;
  onChange(value: string): void;
  max?: number;
}) {
  const press = (d: string) => value.length < max && onChange(value + d);
  return (
    <div className="fl-pin">
      <div className="fl-pin-dots" aria-label={`${value.length} digits entered`}>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={i < value.length ? 'full' : ''} />
        ))}
      </div>
      <div className="fl-pin-keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" className="fl-key" onClick={() => press(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="fl-key" onClick={() => onChange('')} aria-label="Clear">
          C
        </button>
        <button type="button" className="fl-key" onClick={() => press('0')}>
          0
        </button>
        <button
          type="button"
          className="fl-key"
          onClick={() => onChange(value.slice(0, -1))}
          aria-label="Delete"
        >
          ⌫
        </button>
      </div>
    </div>
  );
}

/** Quantity with big − / + buttons and a typed value. */
export function QtyInput({
  value,
  onChange,
  label = 'Quantity',
  step = 1,
}: {
  value: number;
  onChange(value: number): void;
  label?: string;
  step?: number;
}) {
  return (
    <div className="fl-qty">
      <button
        type="button"
        className="fl-key"
        aria-label={`Less ${label}`}
        onClick={() => onChange(Math.max(0, +(value - step).toFixed(3)))}
      >
        −
      </button>
      <input
        className="fl-input fl-qty-value"
        aria-label={label}
        inputMode="decimal"
        value={Number.isFinite(value) ? String(value) : ''}
        onChange={(e) => {
          const n = Number(e.target.value);
          onChange(Number.isFinite(n) && n >= 0 ? n : 0);
        }}
      />
      <button
        type="button"
        className="fl-key"
        aria-label={`More ${label}`}
        onClick={() => onChange(+(value + step).toFixed(3))}
      >
        +
      </button>
    </div>
  );
}
