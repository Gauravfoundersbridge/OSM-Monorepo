import { ReactNode, useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isConflict, listLocations } from '../orders/api';
import { Location } from '../orders/types';
import { getSettingsSection, saveSettingsSection } from './api';
import {
  RETURN_REASONS,
  RETURN_REASON_LABELS,
  RefundsSettings,
  ReturnsSettings,
  RtoSettings,
  SettingsSections,
} from './types';

const PROVIDERS = ['delhivery', 'bluedart', 'xpressbees', 'ekart', 'shiprocket', 'ecom_express'];
const CHANNELS = ['shopify', 'woocommerce', 'amazon', 'flipkart', 'myntra', 'manual'];

/** Load + save one settings section with If-Match, as the NDR settings page does. */
function useSection<S extends keyof SettingsSections>(section: S, savedMessage: string) {
  const [form, setForm] = useState<SettingsSections[S] | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSettingsSection(section)
      .then(({ settings, version: v }) => {
        setForm(settings);
        setVersion(v);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, [section]);

  async function save(changes: Partial<SettingsSections[S]>) {
    setBusy(true);
    setErrors([]);
    setMessage(null);
    try {
      const saved = await saveSettingsSection(section, version, changes);
      setForm(saved.settings);
      setVersion(saved.version);
      setMessage(savedMessage);
    } catch (error) {
      setErrors(
        isConflict(error)
          ? ['Someone else changed these settings. Reload the page and try again.']
          : errorMessages(error),
      );
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof SettingsSections[S]>(key: K, value: SettingsSections[S][K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));

  return { form, set, errors, message, busy, save };
}

function Shell({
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
}) {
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

function NumberField({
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
}) {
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

/** Rupee input stored as paise. */
function RupeeField(props: {
  label: string;
  hint?: string;
  paise: number;
  onChange: (paise: number) => void;
}) {
  return (
    <NumberField
      label={props.label}
      hint={props.hint}
      value={Math.round(props.paise / 100)}
      onChange={(rupees) => props.onChange(Math.round(rupees) * 100)}
    />
  );
}

/** Per-key day map editor (window per channel, RTO TAT per courier). Empty = use the default. */
function DayMap({
  keys,
  value,
  onChange,
  placeholder,
}: {
  keys: string[];
  value: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
  placeholder: string;
}) {
  const all = [...new Set([...keys, ...Object.keys(value)])];
  return (
    <>
      {all.map((k) => (
        <label key={k}>
          {k}
          <input
            type="number"
            className="short"
            min={0}
            placeholder={placeholder}
            value={value[k] ?? ''}
            onChange={(e) => {
              const next = { ...value };
              if (e.target.value === '') delete next[k];
              else next[k] = Math.max(0, Math.round(Number(e.target.value) || 0));
              onChange(next);
            }}
          />
        </label>
      ))}
    </>
  );
}

/** Order settings → Returns (§8.8): window, reasons, deductions, approval and QC rules. */
export function ReturnsSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'returns',
    'Return settings saved.',
  );
  const [locations, setLocations] = useState<Location[]>([]);
  const [skuText, setSkuText] = useState<string | null>(null);

  useEffect(() => {
    listLocations()
      .then(setLocations)
      .catch(() => setLocations([]));
  }, []);

  const toggleReason = (code: ReturnsSettings['allowedReasons'][number]) =>
    form &&
    set(
      'allowedReasons',
      form.allowedReasons.includes(code)
        ? form.allowedReasons.filter((r) => r !== code)
        : [...form.allowedReasons, code],
    );

  const skus = skuText ?? form?.nonReturnableSkus.join(', ') ?? '';

  return (
    <Shell
      title="Returns"
      intro="Who can return what and for how long, how the refund proposal is worked out, and when returns are approved and refunded automatically."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Return window</legend>
            <NumberField
              label="Days after delivery"
              hint="0 = returns are not accepted"
              value={form.returnWindowDays}
              max={365}
              onChange={(v) => set('returnWindowDays', Math.round(v))}
            />
            <p className="faint">Per-channel window (leave empty to use the default):</p>
            <DayMap
              keys={CHANNELS}
              value={form.windowByChannel}
              placeholder={String(form.returnWindowDays)}
              onChange={(v) => set('windowByChannel', v)}
            />
          </fieldset>

          <fieldset className="rule-section">
            <legend>Reasons and products</legend>
            <div className="inline-checks" role="group" aria-label="Allowed reasons">
              {RETURN_REASONS.map((r) => (
                <label key={r} className="check">
                  <input
                    type="checkbox"
                    checked={form.allowedReasons.includes(r)}
                    onChange={() => toggleReason(r)}
                  />
                  {RETURN_REASON_LABELS[r]}
                </label>
              ))}
            </div>
            <label>
              Non-returnable SKUs
              <textarea
                rows={2}
                placeholder="SKU-1, SKU-2"
                value={skus}
                onChange={(e) => setSkuText(e.target.value)}
              />
              <span className="faint">Comma or new-line separated</span>
            </label>
          </fieldset>

          <fieldset className="rule-section">
            <legend>Refund proposal</legend>
            <RupeeField
              label="Reverse shipping deduction (₹)"
              hint="Deducted for customer-side reasons (size, changed mind)"
              paise={form.reverseShippingDeductionPaise}
              onChange={(v) => set('reverseShippingDeductionPaise', v)}
            />
            <NumberField
              label="Restocking fee (%)"
              value={form.restockingFeePercent}
              max={100}
              step={0.5}
              onChange={(v) => set('restockingFeePercent', Math.round(v * 100) / 100)}
            />
            <label>
              Default refund method
              <select
                value={form.refundMethodDefault}
                onChange={(e) =>
                  set(
                    'refundMethodDefault',
                    e.target.value as ReturnsSettings['refundMethodDefault'],
                  )
                }
              >
                <option value="original_payment">Original payment (gateway; bank for COD)</option>
                <option value="store_credit">Store credit</option>
              </select>
            </label>
          </fieldset>

          <fieldset className="rule-section">
            <legend>Approval, QC and refund</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.autoApprove}
                onChange={(e) => set('autoApprove', e.target.checked)}
              />
              Approve returns that pass the policy automatically
            </label>
            {form.autoApprove && (
              <RupeeField
                label="Auto-approve up to (₹)"
                paise={form.autoApproveMaxPaise}
                onChange={(v) => set('autoApproveMaxPaise', v)}
              />
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={form.requireQc}
                onChange={(e) => set('requireQc', e.target.checked)}
              />
              QC every returned item before refunding
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={form.refundOnPickup}
                onChange={(e) => set('refundOnPickup', e.target.checked)}
              />
              Refund as soon as the courier picks up (before it reaches the warehouse)
            </label>
            <label>
              Return location
              <select
                value={form.returnLocationId ?? ''}
                onChange={(e) => set('returnLocationId', e.target.value || null)}
              >
                <option value="">Location the order shipped from</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>

          <div className="toolbar">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() =>
                void save({
                  ...form,
                  nonReturnableSkus: skus
                    .split(/[,\n]/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
            >
              {busy ? 'Saving…' : 'Save return settings'}
            </button>
          </div>
        </section>
      )}
    </Shell>
  );
}

/** Order settings → Refunds: approval limits (maker-checker). */
export function RefundsSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'refunds',
    'Refund settings saved.',
  );
  return (
    <Shell
      title="Refunds"
      intro="How much can be refunded without approval, and when a second approver is needed."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Approvals</legend>
            <RupeeField
              label="Approve automatically up to (₹)"
              hint="Refunds at or below this go straight to execution"
              paise={form.autoApproveUpToPaise}
              onChange={(v) => set('autoApproveUpToPaise', v)}
            />
            <RupeeField
              label="Second approval above (₹)"
              hint="Two different people must approve refunds above this"
              paise={form.secondApprovalAbovePaise}
              onChange={(v) => set('secondApprovalAbovePaise', v)}
            />
            {form.secondApprovalAbovePaise < form.autoApproveUpToPaise && (
              <p className="danger">The second-approval limit is below the auto-approve limit.</p>
            )}
          </fieldset>
          <div className="toolbar">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void save(form as RefundsSettings)}
            >
              {busy ? 'Saving…' : 'Save refund settings'}
            </button>
          </div>
        </section>
      )}
    </Shell>
  );
}

/** Order settings → RTO: expected RTO turnaround and when to claim. */
export function RtoSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection('rto', 'RTO settings saved.');
  return (
    <Shell
      title="RTO"
      intro="How long a return to origin should take per courier, and when an RTO that has not reached the warehouse becomes a courier claim."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Turnaround</legend>
            <NumberField
              label="Default RTO turnaround (days)"
              value={form.defaultRtoTatDays}
              min={1}
              max={60}
              onChange={(v) => set('defaultRtoTatDays', Math.round(v))}
            />
            <p className="faint">Per courier (leave empty to use the default):</p>
            <DayMap
              keys={PROVIDERS}
              value={form.rtoTatDaysByProvider}
              placeholder={String(form.defaultRtoTatDays)}
              onChange={(v) => set('rtoTatDaysByProvider', v)}
            />
          </fieldset>
          <fieldset className="rule-section">
            <legend>Claims</legend>
            <NumberField
              label="Raise a claim after (days overdue)"
              value={form.claimAfterDays}
              min={1}
              max={60}
              onChange={(v) => set('claimAfterDays', Math.round(v))}
            />
          </fieldset>
          <div className="toolbar">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void save(form as RtoSettings)}
            >
              {busy ? 'Saving…' : 'Save RTO settings'}
            </button>
          </div>
        </section>
      )}
    </Shell>
  );
}
