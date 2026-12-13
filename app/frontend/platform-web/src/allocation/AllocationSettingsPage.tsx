import { useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { loadLocations } from '../couriers/data';
import { errorMessages, isConflict } from '../orders/api';
import { SampleBanner } from '../orders/shared';
import { Location } from '../orders/types';
import { getOrderSettings, patchOrderSettings } from '../sla/api';
import { sampleSaveSettings, sampleSettings } from '../sla/sampleSla';
import { getChannelRules, saveChannelRules } from './api';
import { orSample, sampleChannelRules, sampleSaveChannelRules } from './sampleAllocation';
import {
  AllocationSettings,
  BalancedWeights,
  ChannelRule,
  DEFAULT_BALANCED_WEIGHTS,
} from './types';

const WEIGHT_LABELS: [keyof BalancedWeights, string][] = [
  ['cost', 'Cost'],
  ['tat', 'Speed (TAT)'],
  ['delivered', 'Lane delivered %'],
  ['rto', 'Lane RTO %'],
];

const CHANNELS = ['shopify', 'amazon', 'flipkart', 'myntra', 'nykaa', 'manual', 'csv', 'api'];

const withDefaults = (a: Partial<AllocationSettings> | undefined): AllocationSettings => ({
  autoAllocateOnConfirm: a?.autoAllocateOnConfirm ?? false,
  courierChosenAt: a?.courierChosenAt ?? 'pack',
  onPartialStock: a?.onPartialStock ?? 'hold',
  splitAllowed: a?.splitAllowed ?? true,
  balancedWeights: { ...DEFAULT_BALANCED_WEIGHTS, ...(a?.balancedWeights ?? {}) },
  fallbackOnLabelFailure: a?.fallbackOnLabelFailure ?? true,
});

/** Order settings → Allocation (§8.8). */
export function AllocationSettingsPage(): JSX.Element {
  const [form, setForm] = useState<AllocationSettings | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locations, setLocations] = useState<Location[]>([]);

  useEffect(() => {
    orSample(getOrderSettings, sampleSettings)
      .then(({ value, sample: s }) => {
        setForm(withDefaults(value.allocation));
        setVersion(value.version);
        setSample(s);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
    loadLocations()
      .then((loaded) => setLocations(loaded.items))
      .catch(() => undefined);
  }, []);

  const weightSum = form
    ? Object.values(form.balancedWeights).reduce((a, b) => a + (Number(b) || 0), 0)
    : 0;

  async function save() {
    if (!form) return;
    setBusy(true);
    setErrors([]);
    setMessage(null);
    try {
      const saved = sample
        ? sampleSaveSettings('allocation', { ...form })
        : await patchOrderSettings('allocation', version, { ...form });
      setForm(withDefaults(saved.allocation));
      setVersion(saved.version);
      setMessage('Allocation settings saved.');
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

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Order settings</span>
          <h1>Allocation</h1>
          <p>
            When orders are allocated, when the courier is fixed, and how stock gaps are handled.
          </p>
        </div>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {!form && errors.length === 0 && <p className="muted">Loading…</p>}
      {form && (
        <section className="card settings-form">
          <label className="check">
            <input
              type="checkbox"
              checked={form.autoAllocateOnConfirm}
              onChange={(e) => setForm({ ...form, autoAllocateOnConfirm: e.target.checked })}
            />
            Allocate automatically when an order is confirmed
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={form.fallbackOnLabelFailure}
              onChange={(e) => setForm({ ...form, fallbackOnLabelFailure: e.target.checked })}
            />
            Fall back to the next courier when label or AWB creation fails (logged as an automatic
            re-allocation)
          </label>

          <fieldset className="rule-section">
            <legend>Courier is chosen</legend>
            <label className="check">
              <input
                type="radio"
                name="courierChosenAt"
                checked={form.courierChosenAt === 'allocation'}
                onChange={() => setForm({ ...form, courierChosenAt: 'allocation' })}
              />
              At allocation (with the ship-from location)
            </label>
            <label className="check">
              <input
                type="radio"
                name="courierChosenAt"
                checked={form.courierChosenAt === 'pack'}
                onChange={() => setForm({ ...form, courierChosenAt: 'pack' })}
              />
              At pack, once the real weight is known (recommended at allocation, not fixed)
            </label>
          </fieldset>

          <fieldset className="rule-section">
            <legend>When no single location has every line</legend>
            <label className="check">
              <input
                type="radio"
                name="onPartialStock"
                checked={form.onPartialStock === 'hold'}
                onChange={() => setForm({ ...form, onPartialStock: 'hold' })}
              />
              Hold the order (reason: stock short)
            </label>
            <label className="check">
              <input
                type="radio"
                name="onPartialStock"
                checked={form.onPartialStock === 'split'}
                disabled={!form.splitAllowed}
                onChange={() => setForm({ ...form, onPartialStock: 'split' })}
              />
              Split: ship what the best location has, the rest as a second order
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={form.splitAllowed}
                onChange={(e) =>
                  setForm({
                    ...form,
                    splitAllowed: e.target.checked,
                    onPartialStock: e.target.checked ? form.onPartialStock : 'hold',
                  })
                }
              />
              Allow orders to be split
            </label>
          </fieldset>

          <fieldset className="rule-section">
            <legend>Balanced strategy weights</legend>
            <p className="faint">
              Used when no rule matches. Lower score wins: cost, TAT, (1 − delivered %) and RTO %
              are each scaled across the serviceable couriers and weighted.
            </p>
            <div className="grid">
              {WEIGHT_LABELS.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step="0.05"
                    value={form.balancedWeights[key]}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        balancedWeights: { ...form.balancedWeights, [key]: Number(e.target.value) },
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <p className={Math.abs(weightSum - 1) > 0.001 ? 'danger' : 'faint'}>
              Weights add up to {weightSum.toFixed(2)}
              {Math.abs(weightSum - 1) > 0.001 ? ' — they should add up to 1.' : '.'}
            </p>
          </fieldset>

          <div className="toolbar">
            <span />
            <button
              type="button"
              className="primary"
              disabled={busy || Math.abs(weightSum - 1) > 0.001}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save allocation settings'}
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Channel → location rules</h2>
            <span className="card-sub">
              Which locations may ship each channel&apos;s orders, in order of preference. A channel
              with no rows may ship from every location.
            </span>
          </div>
        </div>
        {locations.map((l) => (
          <ChannelRulesEditor key={l.id} location={l} />
        ))}
        {locations.length === 0 && <p className="muted">No locations yet.</p>}
      </section>
    </>
  );
}

function ChannelRulesEditor({ location }: { location: Location }) {
  const [rows, setRows] = useState<ChannelRule[] | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [channel, setChannel] = useState('');

  useEffect(() => {
    orSample(
      () => getChannelRules(location.id),
      () => sampleChannelRules(location.id),
    )
      .then(({ value, sample: s }) => {
        setRows(value);
        setSample(s);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, [location.id]);

  async function save(next: ChannelRule[]) {
    setRows(next);
    setSaved(false);
    setErrors([]);
    try {
      if (sample) sampleSaveChannelRules(location.id, next);
      else await saveChannelRules(location.id, next);
      setSaved(true);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <div className="channel-rules">
      <strong>{location.name}</strong>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="flags">
        {rows?.length === 0 && <span className="faint">All channels</span>}
        {rows
          ?.slice()
          .sort((a, b) => a.priority - b.priority)
          .map((r) => (
            <span key={r.channel} className="tag-chip">
              {r.channel} · priority {r.priority}
              <button
                type="button"
                className="ghost"
                aria-label={`Remove ${r.channel} from ${location.name}`}
                onClick={() => void save(rows.filter((x) => x.channel !== r.channel))}
              >
                ×
              </button>
            </span>
          ))}
        <select
          aria-label={`Add channel to ${location.name}`}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
        >
          <option value="">Add channel…</option>
          {CHANNELS.filter((c) => !rows?.some((r) => r.channel === c)).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ghost small"
          disabled={!channel || !rows}
          onClick={() => {
            void save([...(rows ?? []), { channel, priority: (rows?.length ?? 0) + 1 }]);
            setChannel('');
          }}
        >
          Add
        </button>
        {saved && <span className="faint">Saved</span>}
      </div>
    </div>
  );
}
