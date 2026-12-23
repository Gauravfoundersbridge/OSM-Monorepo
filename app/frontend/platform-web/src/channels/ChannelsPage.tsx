import '../ndr/ndr.css';
import '../returns/returns.css';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, listLocations } from '../orders/api';
import { ago, formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { Location } from '../orders/types';
import { Dialog } from '../returns/ui';
import {
  channelAction,
  ChannelTestResult,
  createChannel,
  deleteChannel,
  listChannels,
  updateChannel,
} from './api';
import {
  channelTone,
  isNotFound,
  missingCredentials,
  PROVIDER_ORDER,
  PROVIDERS,
  STATUS_LABELS,
  WIZARD_STEPS,
} from './helpers';
import { ChannelConnection, ChannelProvider, ChannelSettings } from './types';

/** Channel connections (Build Spec 1 §8.1): one card per connection, add-channel wizard. */
export function ChannelsPage(): JSX.Element {
  const [channels, setChannels] = useState<ChannelConnection[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ChannelConnection | null>(null);
  const [removing, setRemoving] = useState<ChannelConnection | null>(null);

  const load = useCallback(() => {
    setErrors([]);
    listChannels()
      .then((rows) => {
        setChannels(rows);
        setMissing(false);
      })
      .catch((error: unknown) => {
        setChannels([]);
        if (isNotFound(error)) setMissing(true);
        else setErrors(errorMessages(error));
      });
  }, []);

  useEffect(load, [load]);

  async function act(c: ChannelConnection, action: 'sync' | 'pause' | 'resume' | 'test') {
    setBusy(`${c.id}:${action}`);
    setErrors([]);
    try {
      const result = await channelAction(c.id, action);
      if (action === 'test' && result.ok === false)
        setErrors([result.message ?? 'Connection test failed.']);
      load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(`${removing.id}:delete`);
    try {
      await deleteChannel(removing.id);
      setRemoving(null);
      load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Channel connections</h1>
          <p>
            Every sales channel with its health, last order sync and listing counts. Orders from a
            connected channel land in the same order list as manual and imported orders.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/orders/channels/listings">
            Listings
          </Link>
          <Link className="button" to="/orders/channels/inventory">
            Inventory sync
          </Link>
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            Add channel
          </button>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {missing && (
        <div className="sample-banner" role="note">
          <strong>Not available yet.</strong> The channel service is not running on this server.
        </div>
      )}
      {!channels && <p className="muted">Loading…</p>}
      {channels && channels.length === 0 && !missing && (
        <section className="card">
          <div className="empty">
            <strong>No channels connected</strong>
            Orders come in from manual entry and CSV import until a channel is connected. Add a
            Sandbox channel to try the flow with test orders.
          </div>
        </section>
      )}
      {channels && channels.length > 0 && (
        <div className="account-grid">
          {channels.map((c) => {
            const meta = PROVIDERS[c.provider] ?? PROVIDERS.sandbox;
            return (
              <article key={c.id} className="card provider-card" aria-label={c.name}>
                <div className="provider-head">
                  <span className="provider-mark">{meta.label.slice(0, 2).toUpperCase()}</span>
                  <div className="grow">
                    <strong>{c.name}</strong>
                    <small>
                      {meta.label}
                      {c.storeId ? ` · ${c.storeId}` : ''}
                    </small>
                  </div>
                  <span className={`spill ${channelTone(c.status, c.health)}`}>
                    {STATUS_LABELS[c.status] ?? c.status}
                  </span>
                </div>
                <dl className="provider-stats">
                  <div>
                    <dt>Last order sync</dt>
                    <dd title={formatDateTime(c.lastOrderSyncAt)}>
                      {c.lastOrderSyncAt ? ago(c.lastOrderSyncAt) : 'Never'}
                    </dd>
                  </div>
                  <div>
                    <dt>Orders today</dt>
                    <dd>
                      <Link to={`/orders/all?channel=${encodeURIComponent(c.provider)}`}>
                        {c.ordersToday ?? 0}
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt>Listings</dt>
                    <dd>
                      <Link to={`/orders/channels/listings?channelId=${c.id}&tab=mapped`}>
                        {c.listingsMapped ?? 0} mapped
                      </Link>{' '}
                      ·{' '}
                      <Link to={`/orders/channels/listings?channelId=${c.id}&tab=unmapped`}>
                        {c.listingsUnmapped ?? 0} unmapped
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt>Inventory push</dt>
                    <dd>
                      <Link to={`/orders/channels/inventory?channelId=${c.id}`}>
                        {c.inventoryPushStatus ?? '—'}
                      </Link>
                    </dd>
                  </div>
                </dl>
                {c.lastError && <p className="error-text">{c.lastError}</p>}
                <div className="toolbar">
                  <button
                    type="button"
                    className="small"
                    disabled={!!busy || c.status === 'paused'}
                    onClick={() => void act(c, 'sync')}
                  >
                    {busy === `${c.id}:sync` ? 'Syncing…' : 'Sync now'}
                  </button>
                  <button
                    type="button"
                    className="small"
                    disabled={!!busy}
                    onClick={() => void act(c, c.status === 'paused' ? 'resume' : 'pause')}
                  >
                    {c.status === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    className="small"
                    disabled={!!busy}
                    onClick={() => void act(c, 'test')}
                  >
                    {busy === `${c.id}:test` ? 'Testing…' : 'Test'}
                  </button>
                  <button type="button" className="small" onClick={() => setEditing(c)}>
                    Settings
                  </button>
                  <button type="button" className="small ghost" onClick={() => setRemoving(c)}>
                    Disconnect
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {adding && (
        <AddChannelWizard
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            load();
          }}
        />
      )}
      {editing && (
        <ChannelSettingsDialog
          channel={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {removing && (
        <Dialog
          title={`Disconnect ${removing.name}?`}
          confirmLabel="Disconnect"
          danger
          busy={busy === `${removing.id}:delete`}
          onConfirm={() => void remove()}
          onClose={() => setRemoving(null)}
        >
          <p>
            New orders stop syncing and inventory is no longer pushed. Orders already synced stay in
            the order list.
          </p>
        </Dialog>
      )}
    </>
  );
}

/** §8.1 "Add channel": pick provider, authorise, verify, map listings, backfill, go live. */
export function AddChannelWizard({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [step, setStep] = useState(0);
  const [provider, setProvider] = useState<ChannelProvider | null>(null);
  const [name, setName] = useState('');
  const [storeId, setStoreId] = useState('');
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [channel, setChannel] = useState<ChannelConnection | null>(null);
  const [verify, setVerify] = useState<ChannelTestResult | null>(null);
  const [backfillFrom, setBackfillFrom] = useState(
    new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const meta = provider ? PROVIDERS[provider] : null;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErrors([]);
    try {
      await fn();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const next = () => {
    if (step === 0) {
      if (!provider) return setErrors(['Pick a channel.']);
      setName((n) => n || PROVIDERS[provider].label);
      return setStep(1);
    }
    if (step === 1 && provider) {
      const gaps = missingCredentials(provider, credentials);
      if (!name.trim()) gaps.unshift('Connection name');
      if (gaps.length) return setErrors(gaps.map((g) => `${g} is required.`));
      return void run(async () => {
        const created = await createChannel({
          provider,
          name: name.trim(),
          storeId: storeId.trim() || undefined,
          credentials,
          settings: { inventoryPush: false },
        });
        setChannel(created);
        setCredentials({});
        setVerify(await channelAction(created.id, 'test'));
        setStep(2);
      });
    }
    if (step === 4 && channel)
      return void run(async () => {
        await updateChannel(channel.id, { settings: { ...channel.settings, backfillFrom } });
        await channelAction(channel.id, 'sync', { since: backfillFrom });
        setStep(5);
      });
    if (step === 5 && channel)
      return void run(async () => {
        await updateChannel(channel.id, { settings: { ...channel.settings, inventoryPush: true } });
        if (channel.status === 'paused') await channelAction(channel.id, 'resume');
        onDone();
      });
    setStep((s) => Math.min(s + 1, WIZARD_STEPS.length - 1));
  };

  const confirmLabel =
    step === 1
      ? 'Connect'
      : step === 4
        ? 'Start backfill'
        : step === WIZARD_STEPS.length - 1
          ? 'Go live'
          : 'Next';

  return (
    <Dialog
      title="Add channel"
      wide
      confirmLabel={confirmLabel}
      busy={busy}
      onConfirm={next}
      onClose={channel ? onDone : onClose}
    >
      <ol className="wizard-steps" aria-label="Steps">
        {WIZARD_STEPS.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? 'step' : undefined}
            className={i === step ? 'current' : i < step ? 'done' : undefined}
          >
            <span className="step-no">{i < step ? '✓' : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      {errors.length > 0 && <ErrorList errors={errors} />}

      {step === 0 && (
        <div className="account-grid" role="radiogroup" aria-label="Channel">
          {PROVIDER_ORDER.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={provider === p}
              className={`card provider-card${provider === p ? ' selected' : ''}`}
              onClick={() => setProvider(p)}
            >
              <strong>{PROVIDERS[p].label}</strong>
              <small>{PROVIDERS[p].auth}</small>
            </button>
          ))}
        </div>
      )}

      {step === 1 && meta && (
        <div className="grid">
          <label>
            Connection name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Store or seller name
            <input value={storeId} onChange={(e) => setStoreId(e.target.value)} />
          </label>
          {meta.fields.map((f) => (
            <label key={f.key}>
              {f.label}
              <input
                type={f.secret ? 'password' : 'text'}
                autoComplete={f.secret ? 'new-password' : 'off'}
                placeholder={f.placeholder}
                value={credentials[f.key] ?? ''}
                onChange={(e) => setCredentials({ ...credentials, [f.key]: e.target.value })}
              />
            </label>
          ))}
          {meta.fileBased && (
            <p className="muted">
              {meta.label} has no order API for us yet: orders come from the portal export, uploaded
              in <Link to="/orders/import">Bulk import</Link> with a saved mapping.
            </p>
          )}
          <p className="muted">Credentials are stored encrypted and never shown again.</p>
        </div>
      )}

      {step === 2 && (
        <div>
          <p>
            {verify?.ok === false
              ? `Connection test failed: ${verify.message ?? 'no details'}. You can fix the credentials in Settings later.`
              : `Connected. ${verify?.listingCount ?? 0} listings found.`}
          </p>
          {verify?.orders && verify.orders.length > 0 ? (
            <div className="table-wrap">
              <table className="orders-table" aria-label="Latest channel orders">
                <thead>
                  <tr>
                    <th>Channel order</th>
                    <th>Placed</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {verify.orders.slice(0, 50).map((o) => (
                    <tr key={o.channelOrderId}>
                      <td className="mono">{o.orderNo ?? o.channelOrderId}</td>
                      <td>{formatDateTime(o.createdAt)}</td>
                      <td className="num">
                        {o.totalPaise != null ? formatPaise(o.totalPaise) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No recent orders returned by the channel.</p>
          )}
        </div>
      )}

      {step === 3 && channel && (
        <p>
          Map the channel&apos;s listings to master SKUs so their orders are not held as unmapped.{' '}
          <Link to={`/orders/channels/listings?channelId=${channel.id}&tab=unmapped`}>
            Open unmapped listings
          </Link>{' '}
          (opens the listings page; you can also do this after going live).
        </p>
      )}

      {step === 4 && (
        <label>
          Backfill orders placed since
          <input
            type="date"
            value={backfillFrom}
            onChange={(e) => setBackfillFrom(e.target.value)}
          />
        </label>
      )}

      {step === 5 && channel && (
        <p>
          {channel.name} is connected. Going live turns on inventory push for mapped listings (FBA /
          FBF listings are never pushed). New orders keep syncing from now on.
        </p>
      )}
    </Dialog>
  );
}

/** §8.1 channel settings per connection. */
function ChannelSettingsDialog({
  channel,
  onClose,
  onSaved,
}: {
  channel: ChannelConnection;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const [settings, setSettings] = useState<ChannelSettings>({ ...channel.settings });
  const [name, setName] = useState(channel.name);
  const [locations, setLocations] = useState<Location[]>([]);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const meta = PROVIDERS[channel.provider] ?? PROVIDERS.sandbox;
  const writeBack = settings.writeBack ?? {};

  useEffect(() => {
    listLocations()
      .then(setLocations)
      .catch(() => setLocations([]));
  }, []);

  async function save() {
    setBusy(true);
    setErrors([]);
    try {
      const credentials = Object.fromEntries(
        Object.entries(secrets).filter(([, v]) => v.trim() !== ''),
      );
      await updateChannel(channel.id, {
        name: name.trim() || channel.name,
        settings,
        ...(Object.keys(credentials).length ? { credentials } : {}),
      });
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const check = (key: keyof ChannelSettings, label: string) => (
    <label className="check">
      <input
        type="checkbox"
        checked={!!settings[key]}
        onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
      />{' '}
      {label}
    </label>
  );

  return (
    <Dialog
      title={`${channel.name} settings`}
      wide
      confirmLabel="Save"
      busy={busy}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="grid">
        <label>
          Connection name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Default ship-from location
          <select
            value={settings.defaultLocationId ?? ''}
            onChange={(e) =>
              setSettings({ ...settings, defaultLocationId: e.target.value || null })
            }
          >
            <option value="">Use allocation rules</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Default buffer (units held back)
          <input
            type="number"
            min={0}
            value={settings.bufferDefault ?? 0}
            onChange={(e) => setSettings({ ...settings, bufferDefault: Number(e.target.value) })}
          />
        </label>
        <label>
          Max quantity pushed (blank = no cap)
          <input
            type="number"
            min={0}
            value={settings.maxPush ?? ''}
            onChange={(e) =>
              setSettings({
                ...settings,
                maxPush: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </label>
      </div>
      <fieldset>
        <legend>Behaviour</legend>
        {check('autoConfirm', 'Auto-confirm orders from this channel (risk rules still apply)')}
        {check('inventoryPush', 'Push inventory to this channel')}
        {check('marketplaceInvoices', 'The marketplace invoices on our behalf')}
      </fieldset>
      <fieldset>
        <legend>Write back to the channel</legend>
        {(['confirm', 'ship', 'cancel'] as const).map((k) => (
          <label key={k} className="check">
            <input
              type="checkbox"
              checked={!!writeBack[k]}
              onChange={(e) =>
                setSettings({ ...settings, writeBack: { ...writeBack, [k]: e.target.checked } })
              }
            />{' '}
            {k === 'confirm' ? 'Confirmation' : k === 'ship' ? 'Shipped with AWB' : 'Cancellation'}
          </label>
        ))}
      </fieldset>
      {meta.fields.length > 0 && (
        <fieldset>
          <legend>Re-authorise (leave blank to keep the current credentials)</legend>
          <div className="grid">
            {meta.fields.map((f) => (
              <label key={f.key}>
                {f.label}
                <input
                  type={f.secret ? 'password' : 'text'}
                  autoComplete={f.secret ? 'new-password' : 'off'}
                  value={secrets[f.key] ?? ''}
                  onChange={(e) => setSecrets({ ...secrets, [f.key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </Dialog>
  );
}
