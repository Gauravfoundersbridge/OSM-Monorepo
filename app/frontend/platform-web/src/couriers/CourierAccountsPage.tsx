import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isConflict } from '../orders/api';
import { ago } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import { formatPaise } from '../orders/totals';
import { Location } from '../orders/types';
import { AddAccountWizard, CredentialHelp } from './AddAccountWizard';
import { saveCredentials, testCourierAccount, updateCourierAccount } from './api';
import {
  formatKg,
  loadAccounts,
  loadLocations,
  loadProviders,
  paiseToRupees,
  rupeesToPaise,
} from './data';
import { providerName, sampleUpdateAccount } from './sampleCouriers';
import {
  CourierAccount,
  CourierProvider,
  CREDENTIALS_LABELS,
  MODE_LABELS,
  SERVICE_LABELS,
  HEALTH_LABELS,
} from './types';

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  paused: 'Paused',
  disabled: 'Disabled',
};

/** Courier accounts (§8.4): one card per account, with add / edit / pause. */
export function CourierAccountsPage(): JSX.Element {
  const [accounts, setAccounts] = useState<CourierAccount[] | null>(null);
  const [sample, setSample] = useState(false);
  const [providers, setProviders] = useState<CourierProvider[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [provider, setProvider] = useState('');
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CourierAccount | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadAccounts()
      .then((loaded) => {
        if (!active) return;
        setAccounts(loaded.items);
        setSample(loaded.sample);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    loadProviders()
      .then((loaded) => active && setProviders(loaded.items))
      .catch(() => undefined);
    loadLocations()
      .then((loaded) => active && setLocations(loaded.items))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const upsert = (account: CourierAccount) =>
    setAccounts((list) =>
      list?.some((a) => a.id === account.id)
        ? list.map((a) => (a.id === account.id ? account : a))
        : [...(list ?? []), account],
    );

  const nameOf = (code: string) =>
    providers.find((p) => p.code === code)?.name ?? providerName(code);
  const locationName = (id: string) => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);

  const shown = useMemo(
    () =>
      (accounts ?? []).filter(
        (a) =>
          (!provider || a.provider === provider) &&
          (!status || a.status === status) &&
          (!search || a.label.toLowerCase().includes(search.toLowerCase())),
      ),
    [accounts, provider, status, search],
  );

  async function setAccountStatus(account: CourierAccount, next: 'active' | 'paused') {
    setBusyId(account.id);
    setErrors([]);
    try {
      upsert(
        sample
          ? sampleUpdateAccount(account.id, { status: next })
          : await updateCourierAccount(account.id, account.version, { status: next }),
      );
    } catch (error) {
      setErrors(
        isConflict(error)
          ? ['Someone else changed this account. Reload the page and try again.']
          : errorMessages(error),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function runTest(account: CourierAccount) {
    setBusyId(account.id);
    setErrors([]);
    setMessage(null);
    try {
      const result = sample
        ? { ok: true, message: 'All required credential fields are present (sample).' }
        : await testCourierAccount(account.id);
      const credentialsStatus = result.ok ? ('ok' as const) : ('failed' as const);
      upsert(
        sample
          ? sampleUpdateAccount(account.id, { credentialsStatus })
          : {
              ...account,
              credentialsStatus,
              lastTestError: result.ok ? null : result.message,
              ...(result.health ? { health: result.health } : {}),
            },
      );
      setMessage(`${account.label}: ${result.message}`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Courier accounts</h1>
          <p>Direct couriers and aggregators with credentials, modes and pickup locations.</p>
        </div>
        <button type="button" className="primary" onClick={() => setAdding(true)}>
          Add courier account
        </button>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <div className="filters">
        <input
          type="search"
          aria-label="Search accounts"
          placeholder="Search account label"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
        >
          <option value="">All providers</option>
          {[...new Set((accounts ?? []).map((a) => a.provider))].map((code) => (
            <option key={code} value={code}>
              {nameOf(code)}
            </option>
          ))}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {accounts && shown.length === 0 ? (
        <section className="card">
          <div className="empty">
            <strong>{accounts.length ? 'No accounts match' : 'No courier accounts yet'}</strong>
            Add an account, test the credentials and register pickup locations before labels work.
          </div>
        </section>
      ) : (
        <div className="account-grid">
          {shown.map((a) => {
            const parent = a.parentAccountId
              ? accounts?.find((p) => p.id === a.parentAccountId)
              : null;
            return (
              <article key={a.id} className="card provider-card" aria-label={a.label}>
                <div className="provider-head">
                  <span className="provider-mark">
                    {nameOf(a.provider).slice(0, 2).toUpperCase()}
                  </span>
                  <div className="grow">
                    <strong>{a.label}</strong>
                    <small>
                      {nameOf(a.provider)} ·{' '}
                      {a.kind === 'aggregator'
                        ? 'Aggregator'
                        : parent
                          ? `Sub-courier of ${parent.label}`
                          : 'Direct'}
                      {a.entityId ? ` · ${a.entityId}` : ''}
                    </small>
                  </div>
                  <span className={`badge acct-${a.status}`}>
                    {STATUS_LABELS[a.status] ?? a.status}
                  </span>
                </div>
                <div className="flags">
                  {a.modes.map((m) => (
                    <span key={m} className="flag info">
                      {MODE_LABELS[m] ?? m}
                    </span>
                  ))}
                  {a.services.map((s) => (
                    <span key={s} className="flag">
                      {SERVICE_LABELS[s] ?? s}
                    </span>
                  ))}
                </div>
                <dl className="provider-stats">
                  <div>
                    <dt>Credentials</dt>
                    <dd>
                      <span className={`badge cred-${a.credentialsStatus}`}>
                        {CREDENTIALS_LABELS[a.credentialsStatus] ?? a.credentialsStatus}
                      </span>
                      {a.health && a.health !== 'unknown' && (
                        <span
                          className={`badge health-${a.health}`}
                          title={
                            a.health === 'ok'
                              ? `Last call OK${a.lastSuccessAt ? ` at ${new Date(a.lastSuccessAt).toLocaleString('en-IN')}` : ''}`
                              : (a.lastError ?? undefined)
                          }
                        >
                          {HEALTH_LABELS[a.health]}
                        </span>
                      )}
                      {a.credentialsStatus === 'missing' && (
                        <span
                          className="badge sandbox-badge"
                          title="No courier credentials yet: AWBs and labels are simulated (sandbox mode)."
                        >
                          Sandbox mode
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Rate card</dt>
                    <dd>
                      {a.activeRateCard ? (
                        <Link to={`/orders/couriers/rate-cards/${a.activeRateCard.id}`}>
                          v{a.activeRateCard.version}
                        </Link>
                      ) : (
                        <span className="faint">None</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Pincodes</dt>
                    <dd>{(a.serviceablePincodes ?? 0).toLocaleString('en-IN')}</dd>
                  </div>
                  <div>
                    <dt>Last label</dt>
                    <dd>{ago(a.lastLabelAt)}</dd>
                  </div>
                  <div>
                    <dt>Failures today</dt>
                    <dd className={a.failuresToday ? 'warn-text' : undefined}>
                      {a.failuresToday ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt>Limits</dt>
                    <dd>
                      {a.maxCodPaise ? formatPaise(a.maxCodPaise) : '—'} · {formatKg(a.maxWeightG)}
                    </dd>
                  </div>
                </dl>
                <div>
                  <div className="fact-label">Pickup locations</div>
                  {a.registeredLocations.length ? (
                    <ul className="loc-list">
                      {a.registeredLocations.map((r) => (
                        <li key={r.locationId}>
                          {locationName(r.locationId)}{' '}
                          <span
                            className={r.status === 'registered' ? 'badge ok' : 'badge on_hold'}
                          >
                            {r.status === 'registered' ? 'Registered' : 'Pending'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="faint small">None registered. Labels will not work yet.</p>
                  )}
                </div>
                <p className="faint small">
                  Label {a.labelFormat === 'a4' ? 'A4' : 'thermal 4×6'} · tracking by{' '}
                  {a.trackingMethod} · divisor {a.volumetricDivisor}
                  {a.lastTestError ? ` · last test: ${a.lastTestError}` : ''}
                </p>
                <div className="provider-foot">
                  <button type="button" onClick={() => setEditing(a)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busyId === a.id || a.credentialsStatus === 'missing'}
                    title={a.credentialsStatus === 'missing' ? 'Add credentials first' : undefined}
                    onClick={() => void runTest(a)}
                  >
                    Test connection
                  </button>
                  {a.status === 'active' ? (
                    <button
                      type="button"
                      disabled={busyId === a.id}
                      onClick={() => void setAccountStatus(a, 'paused')}
                    >
                      Pause
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="primary"
                      disabled={busyId === a.id}
                      onClick={() => void setAccountStatus(a, 'active')}
                    >
                      Activate
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {!accounts && errors.length === 0 && <p className="faint">Loading…</p>}
      {adding && (
        <AddAccountWizard
          providers={providers}
          sample={sample}
          onClose={() => setAdding(false)}
          onSaved={upsert}
        />
      )}
      {editing && (
        <EditAccountDialog
          account={editing}
          provider={providers.find((p) => p.code === editing.provider)}
          sample={sample}
          onClose={() => setEditing(null)}
          onSaved={(a) => {
            upsert(a);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

function EditAccountDialog({
  account,
  provider,
  sample,
  onClose,
  onSaved,
}: {
  account: CourierAccount;
  provider?: CourierProvider;
  sample: boolean;
  onClose: () => void;
  onSaved: (account: CourierAccount) => void;
}) {
  const [form, setForm] = useState({
    label: account.label,
    modes: account.modes,
    services: account.services,
    labelFormat: account.labelFormat,
    trackingMethod: account.trackingMethod,
    volumetricDivisor: String(account.volumetricDivisor),
    maxCod: paiseToRupees(account.maxCodPaise),
    maxWeightKg: account.maxWeightG ? String(account.maxWeightG / 1000) : '',
  });
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const toggle = (key: 'modes' | 'services', value: string) =>
    setForm((f) => ({
      ...f,
      [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value],
    }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.label.trim()) return setErrors(['Give the account a label.']);
    const changes = {
      label: form.label.trim(),
      modes: form.modes,
      services: form.services,
      labelFormat: form.labelFormat,
      trackingMethod: form.trackingMethod,
      volumetricDivisor: Number(form.volumetricDivisor) || 5000,
      maxCodPaise: rupeesToPaise(form.maxCod),
      maxWeightG: form.maxWeightKg ? Math.round(Number(form.maxWeightKg) * 1000) : null,
    };
    const filled = Object.values(secrets).some((v) => v.trim());
    setBusy(true);
    setErrors([]);
    try {
      if (sample) {
        onSaved(
          sampleUpdateAccount(account.id, {
            ...changes,
            ...(filled ? { credentialsStatus: 'untested' as const } : {}),
          }),
        );
        return;
      }
      const credentialsStatus = filled ? await saveCredentials(account.id, secrets) : undefined;
      const saved = await updateCourierAccount(account.id, account.version, changes);
      onSaved(credentialsStatus ? { ...saved, credentialsStatus } : saved);
    } catch (error) {
      setErrors(
        isConflict(error)
          ? ['Someone else changed this account. Close, reload and try again.']
          : errorMessages(error),
      );
    } finally {
      setBusy(false);
    }
  }

  const allModes = [...new Set(['surface', 'air', 'express', ...account.modes])];
  const allServices = [...new Set(['cod', 'prepaid', 'reverse', 'heavy', ...account.services])];

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog card wide"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${account.label}`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <h2>Edit {account.label}</h2>
        {errors.length > 0 && <ErrorList errors={errors} />}
        <div className="grid">
          <label>
            Account label
            <input
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
            />
          </label>
          <label>
            Label format
            <select
              value={form.labelFormat}
              onChange={(e) => setForm({ ...form, labelFormat: e.target.value })}
            >
              <option value="thermal_4x6">Thermal 4×6</option>
              <option value="a4">A4</option>
            </select>
          </label>
          <label>
            Tracking method
            <select
              value={form.trackingMethod}
              onChange={(e) => setForm({ ...form, trackingMethod: e.target.value })}
            >
              <option value="webhook">Webhook</option>
              <option value="polling">Polling</option>
            </select>
          </label>
          <label>
            Volumetric divisor
            <input
              type="number"
              value={form.volumetricDivisor}
              onChange={(e) => setForm({ ...form, volumetricDivisor: e.target.value })}
            />
          </label>
          <label>
            Max COD (₹)
            <input
              type="number"
              value={form.maxCod}
              onChange={(e) => setForm({ ...form, maxCod: e.target.value })}
            />
          </label>
          <label>
            Max weight (kg)
            <input
              type="number"
              step="0.1"
              value={form.maxWeightKg}
              onChange={(e) => setForm({ ...form, maxWeightKg: e.target.value })}
            />
          </label>
        </div>
        <fieldset className="check-group">
          <legend>Modes</legend>
          {allModes.map((m) => (
            <label key={m} className="check">
              <input
                type="checkbox"
                checked={form.modes.includes(m)}
                onChange={() => toggle('modes', m)}
              />
              {MODE_LABELS[m] ?? m}
            </label>
          ))}
        </fieldset>
        <fieldset className="check-group">
          <legend>Services</legend>
          {allServices.map((s) => (
            <label key={s} className="check">
              <input
                type="checkbox"
                checked={form.services.includes(s)}
                onChange={() => toggle('services', s)}
              />
              {SERVICE_LABELS[s] ?? s}
            </label>
          ))}
        </fieldset>
        {provider && provider.credentialFields.length > 0 && (
          <fieldset className="check-group cred-group">
            <legend>Replace credentials (leave blank to keep the current ones)</legend>
            <CredentialHelp provider={provider} />
            <div className="grid">
              {provider.credentialFields.map((field) => (
                <label key={field.key}>
                  {field.label}
                  <input
                    type={field.secret ? 'password' : 'text'}
                    autoComplete={field.secret ? 'new-password' : 'off'}
                    value={secrets[field.key] ?? ''}
                    onChange={(e) => setSecrets({ ...secrets, [field.key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
