import '../ndr/ndr.css';
import '../returns/returns.css';
import { useCallback, useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { isNotFound } from '../channels/helpers';
import { errorMessages } from '../orders/api';
import { ago, formatDateTime } from '../orders/format';
import { Dialog } from '../returns/ui';
import {
  API_SCOPES,
  ApiKey,
  createApiKey,
  createWebhook,
  deleteWebhook,
  listApiKeys,
  listDeliveries,
  listWebhooks,
  revokeApiKey,
  testWebhook,
  updateWebhook,
  Webhook,
  WEBHOOK_EVENTS,
  WebhookDelivery,
  webhookUrlError,
} from './api';

/** Developer settings: brand API keys (§11 public API) and outbound webhooks (§12). */
export function DeveloperSettingsPage(): JSX.Element {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [hooks, setHooks] = useState<Webhook[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [newKey, setNewKey] = useState(false);
  const [shownSecret, setShownSecret] = useState<{ title: string; value: string } | null>(null);
  const [newHook, setNewHook] = useState(false);
  const [deliveriesFor, setDeliveriesFor] = useState<Webhook | null>(null);

  const load = useCallback(() => {
    setErrors([]);
    const fail = (error: unknown) => {
      if (isNotFound(error)) setMissing(true);
      else setErrors((e) => [...e, ...errorMessages(error)]);
    };
    listApiKeys()
      .then(setKeys)
      .catch((error: unknown) => {
        setKeys([]);
        fail(error);
      });
    listWebhooks()
      .then(setHooks)
      .catch((error: unknown) => {
        setHooks([]);
        fail(error);
      });
  }, []);

  useEffect(load, [load]);

  async function run(fn: () => Promise<void>) {
    setErrors([]);
    setNotice(null);
    try {
      await fn();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Developer settings</h1>
          <p>
            API keys for the brand&apos;s own systems (public order, shipment and tracking API) and
            webhooks that tell those systems when something changes.
          </p>
        </div>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && <p className="notice">{notice}</p>}
      {missing && (
        <div className="sample-banner" role="note">
          <strong>Not available yet.</strong> The public API is not running on this server.
        </div>
      )}

      <section className="card">
        <div className="section-head">
          <h2>API keys</h2>
          <button type="button" className="primary" onClick={() => setNewKey(true)}>
            Create API key
          </button>
        </div>
        {!keys && <p className="muted">Loading…</p>}
        {keys && keys.length === 0 && <p className="muted">No API keys yet.</p>}
        {keys && keys.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table" aria-label="API keys">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Key</th>
                  <th>Scopes</th>
                  <th>Created</th>
                  <th>Last used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td>{k.name}</td>
                    <td className="mono">{k.prefix ? `${k.prefix}…` : '••••'}</td>
                    <td>{k.scopes.join(', ') || '—'}</td>
                    <td>{formatDateTime(k.createdAt)}</td>
                    <td>{k.lastUsedAt ? ago(k.lastUsedAt) : 'Never'}</td>
                    <td>
                      {k.revokedAt ? (
                        <span className="spill grey">Revoked</span>
                      ) : (
                        <button
                          type="button"
                          className="ghost small"
                          onClick={() =>
                            void run(async () => {
                              await revokeApiKey(k.id);
                              load();
                            })
                          }
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <h2>Webhooks</h2>
          <button type="button" className="primary" onClick={() => setNewHook(true)}>
            Add webhook
          </button>
        </div>
        {!hooks && <p className="muted">Loading…</p>}
        {hooks && hooks.length === 0 && <p className="muted">No webhooks yet.</p>}
        {hooks && hooks.length > 0 && (
          <div className="table-wrap">
            <table className="orders-table" aria-label="Webhooks">
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Events</th>
                  <th>Active</th>
                  <th>Last delivery</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {hooks.map((h) => (
                  <tr key={h.id}>
                    <td className="mono">{h.url}</td>
                    <td>{h.events.join(', ')}</td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Active ${h.url}`}
                        checked={h.isActive}
                        onChange={(e) =>
                          void run(async () => {
                            await updateWebhook(h.id, { isActive: e.target.checked });
                            load();
                          })
                        }
                      />
                    </td>
                    <td>
                      {h.lastDeliveryAt ? ago(h.lastDeliveryAt) : '—'}
                      {h.lastStatus && <div className="cell-sub">{h.lastStatus}</div>}
                    </td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="small"
                        onClick={() =>
                          void run(async () => {
                            const r = await testWebhook(h.id);
                            setNotice(
                              r.ok === false
                                ? `Test delivery failed${r.status ? ` (HTTP ${r.status})` : ''}.`
                                : 'Test delivery sent.',
                            );
                          })
                        }
                      >
                        Send test
                      </button>
                      <button type="button" className="small" onClick={() => setDeliveriesFor(h)}>
                        Deliveries
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() =>
                          void run(async () => {
                            await deleteWebhook(h.id);
                            load();
                          })
                        }
                      >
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

      {newKey && (
        <NewKeyDialog
          onClose={() => setNewKey(false)}
          onCreated={(key) => {
            setNewKey(false);
            setShownSecret({ title: 'Copy your API key now', value: key });
            load();
          }}
        />
      )}
      {newHook && (
        <NewWebhookDialog
          onClose={() => setNewHook(false)}
          onCreated={(secret) => {
            setNewHook(false);
            if (secret) setShownSecret({ title: 'Webhook signing secret', value: secret });
            load();
          }}
        />
      )}
      {shownSecret && (
        <Dialog
          title={shownSecret.title}
          confirmLabel="Done"
          onConfirm={() => setShownSecret(null)}
          onClose={() => setShownSecret(null)}
        >
          <p>It is shown only once. Store it in your system&apos;s secret store.</p>
          <input
            readOnly
            className="mono"
            value={shownSecret.value}
            onFocus={(e) => e.target.select()}
          />
        </Dialog>
      )}
      {deliveriesFor && (
        <DeliveriesDialog webhook={deliveriesFor} onClose={() => setDeliveriesFor(null)} />
      )}
    </>
  );
}

function NewKeyDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (key: string) => void;
}): JSX.Element {
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['orders.read']);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  async function create() {
    if (!name.trim()) return setErrors(['Give the key a name.']);
    if (scopes.length === 0) return setErrors(['Pick at least one scope.']);
    setBusy(true);
    try {
      onCreated((await createApiKey({ name: name.trim(), scopes })).key);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Create API key"
      confirmLabel="Create"
      busy={busy}
      onConfirm={() => void create()}
      onClose={onClose}
    >
      {errors.length > 0 && <ErrorList errors={errors} />}
      <label>
        Name
        <input
          value={name}
          placeholder="ERP integration"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <fieldset>
        <legend>Scopes</legend>
        {API_SCOPES.map((s) => (
          <label key={s} className="check">
            <input
              type="checkbox"
              checked={scopes.includes(s)}
              onChange={(e) =>
                setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))
              }
            />{' '}
            <span className="mono">{s}</span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}

function NewWebhookDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (secret?: string) => void;
}): JSX.Element {
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['shipment.status_changed']);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  async function create() {
    const urlError = webhookUrlError(url);
    if (urlError) return setErrors([urlError]);
    if (events.length === 0) return setErrors(['Pick at least one event.']);
    setBusy(true);
    try {
      onCreated((await createWebhook({ url: url.trim(), events })).secret);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add webhook"
      wide
      confirmLabel="Add"
      busy={busy}
      onConfirm={() => void create()}
      onClose={onClose}
    >
      {errors.length > 0 && <ErrorList errors={errors} />}
      <label>
        URL
        <input
          value={url}
          placeholder="https://example.com/hooks/oms"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <fieldset>
        <legend>Events</legend>
        {WEBHOOK_EVENTS.map((ev) => (
          <label key={ev} className="check">
            <input
              type="checkbox"
              checked={events.includes(ev)}
              onChange={(e) =>
                setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))
              }
            />{' '}
            <span className="mono">{ev}</span>
          </label>
        ))}
      </fieldset>
      <p className="muted">
        Each delivery is signed with HMAC-SHA256 (header{' '}
        <span className="mono">x-oms-signature</span>) and retried with backoff when your endpoint
        does not answer 2xx.
      </p>
    </Dialog>
  );
}

function DeliveriesDialog({
  webhook,
  onClose,
}: {
  webhook: Webhook;
  onClose: () => void;
}): JSX.Element {
  const [rows, setRows] = useState<WebhookDelivery[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    listDeliveries(webhook.id)
      .then(setRows)
      .catch((error: unknown) => {
        setRows([]);
        setErrors(errorMessages(error));
      });
  }, [webhook.id]);

  return (
    <Dialog
      title={`Deliveries · ${webhook.url}`}
      wide
      confirmLabel="Close"
      onConfirm={onClose}
      onClose={onClose}
    >
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!rows && <p className="muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="muted">No deliveries yet.</p>}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table className="orders-table" aria-label="Webhook deliveries">
            <thead>
              <tr>
                <th>At</th>
                <th>Event</th>
                <th>Status</th>
                <th className="num">HTTP</th>
                <th className="num">Attempts</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td>{formatDateTime(d.at)}</td>
                  <td className="mono">{d.event}</td>
                  <td>
                    <span
                      className={`spill ${d.status === 'delivered' || d.status === 'ok' ? 'green' : d.status === 'failed' ? 'red' : 'amber'}`}
                    >
                      {d.status}
                    </span>
                  </td>
                  <td className="num">{d.responseCode ?? '—'}</td>
                  <td className="num">{d.attempts}</td>
                  <td className="cell-sub">{d.error ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
