import { FormEvent, useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import {
  createOverride,
  deleteOverride,
  getCoverage,
  importServiceabilityCsv,
  listOverrides,
  lookupServiceability,
  syncServiceability,
} from './api';
import { loadAccounts, withSample } from './data';
import {
  providerName,
  sampleAddOverride,
  sampleCoverage,
  sampleDataEnabled,
  sampleDeleteOverride,
  sampleOverrides,
  sampleServiceability,
} from './sampleCouriers';
import {
  CourierAccount,
  Coverage,
  ImportResult,
  MODE_LABELS,
  ServiceabilityLookup,
  ServiceabilityOverride,
} from './types';

const PINCODE = /^[1-9][0-9]{5}$/;
const yes = (value: boolean) =>
  value ? <span className="badge ok">Yes</span> : <span className="badge duplicate">No</span>;

/** Serviceability (§8.6): pincode lookup, overrides, coverage report and per-account upload. */
export function ServiceabilityPage(): JSX.Element {
  const [accounts, setAccounts] = useState<CourierAccount[]>([]);
  const [accountsSample, setAccountsSample] = useState(false);

  useEffect(() => {
    loadAccounts()
      .then((loaded) => {
        setAccounts(loaded.items);
        setAccountsSample(loaded.sample);
      })
      .catch(() => undefined);
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Serviceability</h1>
          <p>Pincode coverage per courier and mode, with overrides.</p>
        </div>
      </div>
      <div className="stack">
        <LookupCard />
        <CoverageCard />
        <OverridesCard accounts={accounts} />
        <UploadCard accounts={accounts} sample={accountsSample} />
      </div>
    </>
  );
}

function LookupCard() {
  const [pincode, setPincode] = useState('');
  const [cod, setCod] = useState(false);
  const [mode, setMode] = useState('');
  const [result, setResult] = useState<ServiceabilityLookup | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!PINCODE.test(pincode)) return setErrors(['Enter a valid 6-digit pincode.']);
    setBusy(true);
    setErrors([]);
    try {
      let data: ServiceabilityLookup;
      try {
        data = await lookupServiceability({ pincode, cod, mode: mode || undefined });
        if (data.couriers.length === 0 && sampleDataEnabled())
          data = sampleServiceability(pincode, cod, mode || undefined);
      } catch (error) {
        if (!sampleDataEnabled()) throw error;
        data = sampleServiceability(pincode, cod, mode || undefined);
      }
      setResult(data);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const served = result?.couriers.filter((c) => c.serviceable).length ?? 0;

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Pincode lookup</h2>
          <span className="card-sub">
            Which couriers deliver to a pincode, with COD, reverse and TAT.
          </span>
        </div>
      </div>
      <form className="inline-form" onSubmit={(e) => void submit(e)} noValidate>
        <input
          aria-label="Pincode"
          inputMode="numeric"
          maxLength={6}
          placeholder="e.g. 400001"
          value={pincode}
          onChange={(e) => setPincode(e.target.value.trim())}
        />
        <select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="">Any mode</option>
          {Object.entries(MODE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={cod} onChange={(e) => setCod(e.target.checked)} />
          COD order
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Checking…' : 'Check'}
        </button>
      </form>
      {errors.length > 0 && (
        <div className="row-gap">
          <ErrorList errors={errors} />
        </div>
      )}
      {result && (
        <div className="row-gap">
          {result.sample && <SampleBanner>Coverage comes from sample data.</SampleBanner>}
          <p>
            <strong className="mono">{result.pincode}</strong>{' '}
            {result.location
              ? `· ${result.location.city}, ${result.location.state}`
              : '· not in the pincode master'}{' '}
            · <strong>{served}</strong> of {result.couriers.length} courier options serve it
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Courier account</th>
                  <th>Mode</th>
                  <th>Serviceable</th>
                  <th>COD</th>
                  <th>Prepaid</th>
                  <th>Reverse</th>
                  <th className="num">TAT</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {result.couriers.map((c) => (
                  <tr
                    key={`${c.courierAccountId}:${c.mode}`}
                    className={c.serviceable ? undefined : 'unserviceable'}
                  >
                    <td>
                      <div className="cell-main">{c.label}</div>
                      <div className="cell-sub">{providerName(c.provider)}</div>
                    </td>
                    <td>{MODE_LABELS[c.mode] ?? c.mode}</td>
                    <td>
                      {c.serviceable ? (
                        <span className="badge ok">Yes</span>
                      ) : (
                        <span className="badge failed">No</span>
                      )}
                      {c.reason && <div className="cell-sub">{c.reason}</div>}
                    </td>
                    <td>{yes(c.cod)}</td>
                    <td>{yes(c.prepaid)}</td>
                    <td>{yes(c.reverse)}</td>
                    <td className="num">{c.tatDays != null ? `${c.tatDays} d` : '—'}</td>
                    <td>{c.preferred && <span className="flag warn">Preferred</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function CoverageCard() {
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    getCoverage()
      .then((c) => (c.pincodesKnown === 0 && sampleDataEnabled() ? sampleCoverage() : c))
      .catch((error: unknown) => {
        if (sampleDataEnabled()) return sampleCoverage();
        throw error;
      })
      .then(setCoverage)
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, []);

  const n = (v: number) => v.toLocaleString('en-IN');

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Coverage report</h2>
          <span className="card-sub">Pincodes served by zero, one or many courier accounts.</span>
        </div>
      </div>
      {coverage?.sample && <SampleBanner>Coverage counts are sample data.</SampleBanner>}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {coverage && (
        <>
          <div className="summary-tiles">
            <div>
              <span className="faint">Pincodes known</span>
              <b>{n(coverage.pincodesKnown)}</b>
            </div>
            <div className="tile-critical">
              <span className="faint">Served by none</span>
              <b>{n(coverage.servedByZero)}</b>
            </div>
            <div className="tile-warn">
              <span className="faint">Served by one</span>
              <b>{n(coverage.servedByOne)}</b>
            </div>
            <div className="tile-good">
              <span className="faint">Served by many</span>
              <b>{n(coverage.servedByMany)}</b>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Courier account</th>
                  <th className="num">Pincodes</th>
                  <th className="num">With COD</th>
                  <th className="num">Share of known</th>
                </tr>
              </thead>
              <tbody>
                {coverage.byAccount.map((a) => (
                  <tr key={a.courierAccountId}>
                    <td className="cell-main">{a.label}</td>
                    <td className="num">{n(a.pincodes)}</td>
                    <td className="num">{n(a.cod)}</td>
                    <td className="num">
                      {coverage.pincodesKnown
                        ? `${Math.round((a.pincodes / coverage.pincodesKnown) * 100)}%`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function OverridesCard({ accounts }: { accounts: CourierAccount[] }) {
  const [rows, setRows] = useState<ServiceabilityOverride[] | null>(null);
  const [sample, setSample] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [form, setForm] = useState({
    pincode: '',
    courierAccountId: '',
    action: 'block' as 'block' | 'prefer',
    reason: '',
    expiresAt: '',
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    withSample(listOverrides, sampleOverrides)
      .then((loaded) => {
        setRows(loaded.items);
        setSample(loaded.sample);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, []);

  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? 'Unknown account';

  async function add(e: FormEvent) {
    e.preventDefault();
    const problems: string[] = [];
    if (!PINCODE.test(form.pincode)) problems.push('Enter a valid 6-digit pincode.');
    if (!form.courierAccountId) problems.push('Choose a courier account.');
    if (!form.reason.trim()) problems.push('Say why, so others know when to lift it.');
    if (problems.length) return setErrors(problems);
    const input = {
      pincode: form.pincode,
      courierAccountId: form.courierAccountId,
      action: form.action,
      reason: form.reason.trim(),
      expiresAt: form.expiresAt || null,
    };
    setBusy(true);
    setErrors([]);
    try {
      const row = sample ? sampleAddOverride(input) : await createOverride(input);
      setRows((all) => [row, ...(all ?? [])]);
      setForm({ ...form, pincode: '', reason: '', expiresAt: '' });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setErrors([]);
    try {
      if (sample) sampleDeleteOverride(id);
      else await deleteOverride(id);
      setRows((all) => all?.filter((r) => r.id !== id) ?? null);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Overrides</h2>
          <span className="card-sub">
            Block a pincode for a courier after repeated RTO, or prefer a courier for a pincode.
          </span>
        </div>
      </div>
      {sample && <SampleBanner>These overrides are sample data and stay in this tab.</SampleBanner>}
      {errors.length > 0 && <ErrorList errors={errors} />}
      <form className="inline-form wrap" onSubmit={(e) => void add(e)} noValidate>
        <input
          aria-label="Override pincode"
          placeholder="Pincode"
          inputMode="numeric"
          maxLength={6}
          value={form.pincode}
          onChange={(e) => setForm({ ...form, pincode: e.target.value.trim() })}
        />
        <select
          aria-label="Override courier account"
          value={form.courierAccountId}
          onChange={(e) => setForm({ ...form, courierAccountId: e.target.value })}
        >
          <option value="">Courier account…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Override action"
          value={form.action}
          onChange={(e) => setForm({ ...form, action: e.target.value as 'block' | 'prefer' })}
        >
          <option value="block">Block</option>
          <option value="prefer">Prefer</option>
        </select>
        <input
          aria-label="Override reason"
          placeholder="Reason"
          className="grow"
          value={form.reason}
          onChange={(e) => setForm({ ...form, reason: e.target.value })}
        />
        <input
          aria-label="Expires on"
          type="date"
          value={form.expiresAt}
          onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
        />
        <button type="submit" className="primary" disabled={busy}>
          Add override
        </button>
      </form>
      {rows && rows.length === 0 ? (
        <div className="empty">
          <strong>No overrides</strong>
          Coverage comes straight from the courier data.
        </div>
      ) : (
        <div className="table-wrap row-gap">
          <table>
            <thead>
              <tr>
                <th>Pincode</th>
                <th>Courier account</th>
                <th>Action</th>
                <th>Reason</th>
                <th>Added</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.pincode}</td>
                  <td>{label(r.courierAccountId)}</td>
                  <td>
                    <span className={r.action === 'block' ? 'badge failed' : 'badge ok'}>
                      {r.action === 'block' ? 'Block' : 'Prefer'}
                    </span>
                  </td>
                  <td>{r.reason}</td>
                  <td className="muted">
                    {formatDate(r.createdAt)}
                    {r.createdBy ? ` · ${r.createdBy}` : ''}
                  </td>
                  <td className="muted">{r.expiresAt ? formatDate(r.expiresAt) : 'Never'}</td>
                  <td>
                    <button type="button" className="ghost" onClick={() => void remove(r.id)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function UploadCard({ accounts, sample }: { accounts: CourierAccount[]; sample: boolean }) {
  const [accountId, setAccountId] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    setErrors([]);
    setResult(null);
    setMessage(null);
    try {
      setResult(await importServiceabilityCsv(accountId, file));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function sync() {
    setBusy(true);
    setErrors([]);
    setMessage(null);
    try {
      setMessage((await syncServiceability(accountId)).message);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Upload coverage</h2>
          <span className="card-sub">
            CSV per courier account: pincode, mode, cod, prepaid, reverse, tat_days. Rows update
            existing coverage for that account.
          </span>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <div className="inline-form wrap">
        <select
          aria-label="Upload for account"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
        >
          <option value="">Courier account…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Serviceability CSV"
          disabled={!accountId || busy || sample}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }}
        />
        <button type="button" disabled={!accountId || busy || sample} onClick={() => void sync()}>
          Sync from courier API
        </button>
      </div>
      {sample && (
        <p className="faint small">
          Uploading needs the order service; accounts above are sample data.
        </p>
      )}
      {result && (
        <div className="row-gap">
          <p>
            <strong>{result.imported}</strong> added, <strong>{result.updated ?? 0}</strong> updated
            {result.errors.length ? `, ${result.errors.length} rows with errors` : ''}.
          </p>
          {result.errors.length > 0 && (
            <ul className="error-rows">
              {result.errors.slice(0, 50).map((err, i) => (
                <li key={i}>
                  {typeof err === 'string' ? err : `Row ${err.row ?? '?'}: ${err.message}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="faint small row-gap">
        Coverage refreshes weekly once courier connectors arrive (Phase 3 and 8).
      </p>
    </section>
  );
}
