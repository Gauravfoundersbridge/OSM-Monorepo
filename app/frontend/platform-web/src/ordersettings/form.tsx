import { ReactNode } from 'react';
import { ErrorList } from '../components/ErrorList';

export function Shell({
  title,
  intro,
  errors,
  message,
  loading,
  children,
}: {
  title: string;
  intro: string;
  errors: string[];
  message: string | null;
  loading: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Order settings</span>
          <h1>{title}</h1>
          <p>{intro}</p>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {loading && errors.length === 0 && <p className="muted">Loading…</p>}
      {children}
    </>
  );
}

export function NumberField({
  label,
  hint,
  value,
  min = 0,
  max,
  step,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}): JSX.Element {
  return (
    <label>
      {label}
      <input
        type="number"
        className="short"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const n = Number(e.target.value);
          onChange(Math.max(min, Math.min(max ?? Infinity, Number.isFinite(n) ? n : min)));
        }}
      />
      {hint && <span className="faint">{hint}</span>}
    </label>
  );
}

/** Number or "off" (null) — e.g. auto-cancel after N hours. */
export function OptionalNumberField({
  label,
  hint,
  value,
  min = 1,
  max,
  offLabel = 'Off',
  onChange,
}: {
  label: string;
  hint?: string;
  value: number | null;
  min?: number;
  max?: number;
  offLabel?: string;
  onChange: (value: number | null) => void;
}): JSX.Element {
  return (
    <label>
      {label}
      <input
        type="number"
        className="short"
        min={min}
        max={max}
        placeholder={offLabel}
        value={value ?? ''}
        onChange={(e) => {
          if (e.target.value === '') return onChange(null);
          const n = Math.round(Number(e.target.value));
          onChange(Number.isFinite(n) ? Math.max(min, Math.min(max ?? Infinity, n)) : null);
        }}
      />
      <span className="faint">{hint ?? 'Leave empty to switch off'}</span>
    </label>
  );
}

/** Rupee input stored as paise. */
export function RupeeField(props: {
  label: string;
  hint?: string;
  paise: number;
  onChange: (paise: number) => void;
}): JSX.Element {
  return (
    <NumberField
      label={props.label}
      hint={props.hint}
      value={Math.round(props.paise / 100)}
      onChange={(rupees) => props.onChange(Math.round(rupees) * 100)}
    />
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function SaveBar({
  busy,
  label,
  onSave,
}: {
  busy: boolean;
  label: string;
  onSave: () => void;
}): JSX.Element {
  return (
    <div className="toolbar">
      <button type="button" className="primary" disabled={busy} onClick={onSave}>
        {busy ? 'Saving…' : label}
      </button>
    </div>
  );
}
