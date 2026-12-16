import { useEffect, useState } from 'react';
import { sampleDataEnabled } from '../allocation/sampleAllocation';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isConflict } from '../orders/api';
import { SampleBanner } from '../orders/shared';
import { getNdrSettings, saveNdrSettings } from './api';
import { DEFAULT_NDR_SETTINGS, NdrSettings } from './types';

const PROVIDERS = ['delhivery', 'bluedart', 'xpressbees', 'ekart', 'shiprocket', 'ecom_express'];

/** Order settings → NDR automation (§7.1 automation, §8.8). Thresholds are per brand. */
export function NdrSettingsPage(): JSX.Element {
  const [form, setForm] = useState<NdrSettings | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getNdrSettings()
      .then(({ settings, version: v }) => {
        setForm(settings);
        setVersion(v);
      })
      .catch((error: unknown) => {
        if (sampleDataEnabled()) {
          setForm({ ...DEFAULT_NDR_SETTINGS });
          setSample(true);
        } else setErrors(errorMessages(error));
      });
  }, []);

  const set = <K extends keyof NdrSettings>(key: K, value: NdrSettings[K]) =>
    form && setForm({ ...form, [key]: value });

  const toggleChannel = (channel: NdrSettings['promptChannels'][number]) => {
    if (!form) return;
    const has = form.promptChannels.includes(channel);
    set(
      'promptChannels',
      has ? form.promptChannels.filter((c) => c !== channel) : [...form.promptChannels, channel],
    );
  };

  async function save() {
    if (!form) return;
    setBusy(true);
    setErrors([]);
    setMessage(null);
    try {
      if (sample) {
        setMessage('Saved in this tab only (sample data).');
      } else {
        const emails = Object.fromEntries(
          Object.entries(form.courierNdrEmails).filter(([, v]) => v.trim()),
        );
        const saved = await saveNdrSettings(version, { ...form, courierNdrEmails: emails });
        setForm(saved.settings);
        setVersion(saved.version);
        setMessage('NDR settings saved.');
      }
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

  const number = (key: keyof NdrSettings, label: string, hint: string, min = 1, max = 720) =>
    form && (
      <label>
        {label}
        <input
          type="number"
          className="short"
          min={min}
          max={max}
          value={Number(form[key])}
          onChange={(e) => set(key, Math.max(min, Number(e.target.value) || min) as never)}
        />
        <span className="faint">{hint}</span>
      </label>
    );

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Order settings</span>
          <h1>NDR automation</h1>
          <p>
            What happens after a failed delivery attempt: the customer prompt, acting on replies,
            handing over to the desk and converting to RTO.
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
          <fieldset className="rule-section">
            <legend>Customer prompt</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.autoPrompt}
                onChange={(e) => set('autoPrompt', e.target.checked)}
              />
              Send the prompt as soon as an NDR is raised (website orders; marketplace customers are
              never messaged)
            </label>
            <div className="inline-checks" role="group" aria-label="Prompt channels">
              {(['whatsapp', 'sms', 'email'] as const).map((c) => (
                <label key={c} className="check">
                  <input
                    type="checkbox"
                    checked={form.promptChannels.includes(c)}
                    onChange={() => toggleChannel(c)}
                  />
                  {c === 'whatsapp' ? 'WhatsApp (buttons)' : c === 'sms' ? 'SMS' : 'Email'}
                </label>
              ))}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={form.autoActionOnReply}
                onChange={(e) => set('autoActionOnReply', e.target.checked)}
              />
              When the customer replies, send the action to the courier automatically
            </label>
            {number(
              'noReplyAssignAfterHours',
              'No reply after (hours)',
              'then the NDR goes to the desk',
              1,
              72,
            )}
          </fieldset>

          <fieldset className="rule-section">
            <legend>Convert to RTO automatically</legend>
            {number('autoRtoAfterAttempts', 'After failed attempts', 'per shipment', 1, 10)}
            {number(
              'autoRtoAfterDays',
              'Or after days open',
              'unless a re-attempt is pending',
              1,
              30,
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={form.rtoImmediatelyOnRefused}
                onChange={(e) => set('rtoImmediatelyOnRefused', e.target.checked)}
              />
              Convert to RTO at once when the customer refused the parcel
            </label>
          </fieldset>

          <fieldset className="rule-section">
            <legend>Priority</legend>
            <label>
              Priority from order value (₹)
              <input
                type="number"
                className="short"
                min={0}
                value={Math.round(form.priorityValuePaise / 100)}
                onChange={(e) =>
                  set(
                    'priorityValuePaise',
                    Math.max(0, Math.round(Number(e.target.value) || 0) * 100),
                  )
                }
              />
              <span className="faint">COD NDRs are always priority</span>
            </label>
          </fieldset>

          <fieldset className="rule-section">
            <legend>Courier NDR desks (for couriers without an NDR API)</legend>
            {PROVIDERS.map((p) => (
              <label key={p}>
                {p}
                <input
                  type="email"
                  placeholder="ndr-desk@courier.com"
                  value={form.courierNdrEmails[p] ?? ''}
                  onChange={(e) =>
                    set('courierNdrEmails', { ...form.courierNdrEmails, [p]: e.target.value })
                  }
                />
              </label>
            ))}
          </fieldset>

          <div className="toolbar">
            <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save NDR settings'}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
