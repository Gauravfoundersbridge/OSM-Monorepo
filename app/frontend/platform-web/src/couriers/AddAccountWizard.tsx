import { FormEvent, useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { Location } from '../orders/types';
import { createCourierAccount, registerLocation, saveCredentials, testCourierAccount } from './api';
import { loadLocations, rupeesToPaise } from './data';
import { sampleCreateAccount, sampleUpdateAccount } from './sampleCouriers';
import {
  CourierAccount,
  CourierProvider,
  CREDENTIALS_LABELS,
  MODE_LABELS,
  NewCourierAccount,
  SERVICE_LABELS,
} from './types';

const STEPS = ['Provider', 'Details', 'Credentials', 'Test', 'Pickup locations'] as const;

/**
 * Add courier account (§8.4): provider → label, modes, services, limits → credentials → test call →
 * register pickup locations. The account is created at the end of "Details" so the later steps
 * have an id to save against; closing early leaves a usable account with missing credentials.
 */
export function AddAccountWizard({
  providers,
  sample,
  onClose,
  onSaved,
}: {
  providers: CourierProvider[];
  sample: boolean;
  onClose: () => void;
  onSaved: (account: CourierAccount) => void;
}): JSX.Element {
  const [step, setStep] = useState(0);
  const [provider, setProvider] = useState<CourierProvider | null>(null);
  const [details, setDetails] = useState({
    label: '',
    entityId: '',
    modes: [] as string[],
    services: [] as string[],
    labelFormat: 'thermal_4x6',
    trackingMethod: 'webhook',
    volumetricDivisor: '5000',
    maxCod: '',
    maxWeightKg: '',
  });
  const [account, setAccount] = useState<CourierAccount | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (step !== 4) return;
    loadLocations()
      .then((loaded) => setLocations(loaded.items))
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, [step]);

  async function guard(work: () => Promise<void>) {
    setBusy(true);
    setErrors([]);
    try {
      await work();
    } catch (error) {
      setErrors(sample ? [(error as Error).message] : errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  function chooseProvider(p: CourierProvider) {
    setProvider(p);
    setDetails((d) => ({
      ...d,
      label: d.label || p.name,
      modes: p.modes,
      services: p.services.filter((s) => s !== 'heavy'),
      volumetricDivisor: String(p.defaultDivisor || 5000),
    }));
    setStep(1);
  }

  const toggle = (key: 'modes' | 'services', value: string) =>
    setDetails((d) => ({
      ...d,
      [key]: d[key].includes(value) ? d[key].filter((v) => v !== value) : [...d[key], value],
    }));

  function submitDetails(e: FormEvent) {
    e.preventDefault();
    if (!provider) return;
    const problems: string[] = [];
    if (!details.label.trim()) problems.push('Give the account a label.');
    if (details.modes.length === 0) problems.push('Choose at least one mode.');
    if (problems.length) return setErrors(problems);
    const input: NewCourierAccount = {
      provider: provider.code,
      kind: provider.kind,
      label: details.label.trim(),
      entityId: details.entityId.trim() || undefined,
      modes: details.modes,
      services: details.services,
      labelFormat: details.labelFormat,
      trackingMethod: details.trackingMethod,
      volumetricDivisor: Number(details.volumetricDivisor) || 5000,
      maxCodPaise: rupeesToPaise(details.maxCod),
      maxWeightG: details.maxWeightKg ? Math.round(Number(details.maxWeightKg) * 1000) : null,
    };
    void guard(async () => {
      const created = sample ? sampleCreateAccount(input) : await createCourierAccount(input);
      setAccount(created);
      onSaved(created);
      setStep(2);
    });
  }

  function submitCredentials(e: FormEvent) {
    e.preventDefault();
    if (!account || !provider) return;
    const missing = provider.credentialFields.filter((f) => !values[f.key]?.trim());
    if (missing.length) return setErrors(missing.map((f) => `${f.label} is required.`));
    void guard(async () => {
      const status = sample ? 'untested' : await saveCredentials(account.id, values);
      const next = sample
        ? sampleUpdateAccount(account.id, { credentialsStatus: status })
        : { ...account, credentialsStatus: status };
      setAccount(next);
      onSaved(next);
      setValues({});
      setStep(3);
    });
  }

  function runTest() {
    if (!account) return;
    void guard(async () => {
      const result = sample
        ? { ok: true, message: 'All required credential fields are present (sample).' }
        : await testCourierAccount(account.id);
      setTest(result);
      const next = {
        ...account,
        credentialsStatus: result.ok ? ('ok' as const) : ('failed' as const),
      };
      setAccount(sample ? sampleUpdateAccount(account.id, next) : next);
      onSaved(next);
    });
  }

  function register(locationId: string) {
    if (!account) return;
    void guard(async () => {
      const next = sample
        ? sampleUpdateAccount(account.id, {
            registeredLocations: [
              ...account.registeredLocations,
              {
                locationId,
                courierCode: codes[locationId] || null,
                status: 'registered',
                registeredAt: new Date().toISOString(),
              },
            ],
          })
        : await registerLocation(account.id, locationId, codes[locationId]);
      setAccount(next);
      onSaved(next);
    });
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog card wide"
        role="dialog"
        aria-modal="true"
        aria-label="Add courier account"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Add courier account</h2>
        <ol className="wizard-steps">
          {STEPS.map((name, i) => (
            <li key={name} className={i === step ? 'current' : i < step ? 'done' : undefined}>
              <span className="step-no">{i < step ? '✓' : i + 1}</span>
              {name}
            </li>
          ))}
        </ol>
        {errors.length > 0 && <ErrorList errors={errors} />}

        {step === 0 && (
          <>
            <p className="muted">
              Choose the courier. Aggregators such as Shiprocket and ClickPost expose their couriers
              as sub-couriers you can pick in allocation rules.
            </p>
            <div className="provider-grid">
              {providers.map((p) => (
                <button
                  key={p.code}
                  type="button"
                  className="group-card provider-pick"
                  onClick={() => chooseProvider(p)}
                >
                  <strong>{p.name}</strong>
                  <small>
                    {p.kind === 'aggregator' ? 'Aggregator' : 'Direct'} ·{' '}
                    {p.modes.map((m) => MODE_LABELS[m] ?? m).join(', ')}
                  </small>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 1 && provider && (
          <form className="edit-form" onSubmit={submitDetails}>
            <div className="grid">
              <label>
                Account label
                <input
                  autoFocus
                  value={details.label}
                  onChange={(e) => setDetails({ ...details, label: e.target.value })}
                />
              </label>
              <label>
                Entity (optional)
                <input
                  placeholder="Legal entity or GSTIN"
                  value={details.entityId}
                  onChange={(e) => setDetails({ ...details, entityId: e.target.value })}
                />
              </label>
              <label>
                Label format
                <select
                  value={details.labelFormat}
                  onChange={(e) => setDetails({ ...details, labelFormat: e.target.value })}
                >
                  <option value="thermal_4x6">Thermal 4×6</option>
                  <option value="a4">A4</option>
                </select>
              </label>
              <label>
                Tracking method
                <select
                  value={details.trackingMethod}
                  onChange={(e) => setDetails({ ...details, trackingMethod: e.target.value })}
                >
                  <option value="webhook">Webhook</option>
                  <option value="polling">Polling</option>
                </select>
              </label>
              <label>
                Volumetric divisor
                <input
                  type="number"
                  min={1000}
                  value={details.volumetricDivisor}
                  onChange={(e) => setDetails({ ...details, volumetricDivisor: e.target.value })}
                />
              </label>
              <label>
                Max COD (₹)
                <input
                  type="number"
                  min={0}
                  value={details.maxCod}
                  onChange={(e) => setDetails({ ...details, maxCod: e.target.value })}
                />
              </label>
              <label>
                Max weight (kg)
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={details.maxWeightKg}
                  onChange={(e) => setDetails({ ...details, maxWeightKg: e.target.value })}
                />
              </label>
            </div>
            <fieldset className="check-group">
              <legend>Modes</legend>
              {provider.modes.map((m) => (
                <label key={m} className="check">
                  <input
                    type="checkbox"
                    checked={details.modes.includes(m)}
                    onChange={() => toggle('modes', m)}
                  />
                  {MODE_LABELS[m] ?? m}
                </label>
              ))}
            </fieldset>
            <fieldset className="check-group">
              <legend>Services</legend>
              {provider.services.map((s) => (
                <label key={s} className="check">
                  <input
                    type="checkbox"
                    checked={details.services.includes(s)}
                    onChange={() => toggle('services', s)}
                  />
                  {SERVICE_LABELS[s] ?? s}
                </label>
              ))}
            </fieldset>
            <div className="toolbar">
              <button type="button" onClick={() => setStep(0)}>
                Back
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? 'Creating…' : 'Create account'}
              </button>
            </div>
          </form>
        )}

        {step === 2 && provider && (
          <form className="edit-form" onSubmit={submitCredentials} autoComplete="off">
            <CredentialHelp provider={provider} />
            <p className="muted">
              Credentials are stored encrypted and never shown again. Only their status is kept on
              the account.
            </p>
            <div className="grid">
              {provider.credentialFields.map((field, i) => (
                <label key={field.key}>
                  {field.label}
                  <input
                    autoFocus={i === 0}
                    type={field.secret ? 'password' : 'text'}
                    autoComplete={field.secret ? 'new-password' : 'off'}
                    value={values[field.key] ?? ''}
                    onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            <div className="toolbar">
              <button type="button" onClick={onClose}>
                Finish later
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save credentials'}
              </button>
            </div>
          </form>
        )}

        {step === 3 && account && (
          <>
            <p className="muted">
              The test checks that every required credential is present. A live call to the courier
              arrives with its connector (Delhivery in Phase 3, the rest in Phase 8).
            </p>
            <p>
              Status:{' '}
              <span className={`badge cred-${account.credentialsStatus}`}>
                {CREDENTIALS_LABELS[account.credentialsStatus]}
              </span>
            </p>
            {test && (
              <div className={test.ok ? 'notice good' : 'errors'} role="status">
                {test.message}
              </div>
            )}
            <div className="toolbar">
              <button type="button" onClick={runTest} disabled={busy}>
                {busy ? 'Testing…' : test ? 'Test again' : 'Run test'}
              </button>
              <button type="button" className="primary" onClick={() => setStep(4)}>
                Next
              </button>
            </div>
          </>
        )}

        {step === 4 && account && (
          <>
            <p className="muted">
              Each pickup location must be registered with the courier before labels work. Add the
              courier&apos;s pickup code if it gave you one.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Location</th>
                    <th>Pincode</th>
                    <th>Courier pickup code</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {locations.map((loc) => {
                    const reg = account.registeredLocations.find((r) => r.locationId === loc.id);
                    return (
                      <tr key={loc.id}>
                        <td className="cell-main">{loc.name}</td>
                        <td className="mono">{loc.pincode ?? '—'}</td>
                        <td>
                          {reg ? (
                            <span className="mono">{reg.courierCode ?? '—'}</span>
                          ) : (
                            <input
                              aria-label={`Pickup code for ${loc.name}`}
                              placeholder="Optional"
                              value={codes[loc.id] ?? ''}
                              onChange={(e) => setCodes({ ...codes, [loc.id]: e.target.value })}
                            />
                          )}
                        </td>
                        <td>
                          {reg ? (
                            <span className="badge ok">Registered</span>
                          ) : (
                            <button type="button" disabled={busy} onClick={() => register(loc.id)}>
                              Register {loc.name}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="toolbar row-gap">
              <span className="faint">
                Upload a rate card next from Rate cards so this account gets quotes.
              </span>
              <button type="button" className="primary" onClick={onClose}>
                Finish
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Where a brand gets its courier API credentials, in plain words (client feedback 11 Dec). */
export function CredentialHelp({ provider }: { provider: CourierProvider }) {
  if (!provider.credentialHelp) return null;
  return (
    <div className="cred-help" role="note">
      <strong>Where do I get these?</strong>
      <p>{provider.credentialHelp}</p>
      <p className="muted">
        Without credentials the account runs in sandbox mode: AWBs and labels are simulated so you
        can try the full flow.
      </p>
    </div>
  );
}
