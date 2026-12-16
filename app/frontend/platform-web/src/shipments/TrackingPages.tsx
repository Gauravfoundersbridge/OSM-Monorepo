import { FormEvent, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { getTrackingSettings, listNotifications, listTracking, saveTrackingSettings } from './api';
import { NotificationsTable } from './ShipmentDetailPage';
import { ShipmentsTable } from './ShipmentsTable';
import { ListPage, NotificationRow, ShipmentPage, TrackingPageSettings } from './types';

const BOARD_TABS = [
  { key: 'active', label: 'Active' },
  { key: 'delayed', label: 'Delayed' },
  { key: 'stuck', label: 'Stuck' },
  { key: 'ofd', label: 'Out for delivery' },
  { key: 'ndr', label: 'NDR' },
  { key: 'delivered_today', label: 'Delivered today' },
];

function TrackingNav(): JSX.Element {
  return (
    <div className="actions">
      <Link className="button" to="/orders/tracking">
        Tracking board
      </Link>
      <Link className="button" to="/orders/tracking/notifications">
        Notifications
      </Link>
      <Link className="button" to="/orders/tracking/settings">
        Tracking page
      </Link>
    </div>
  );
}

/** Ops tracking board (§6.5): shipments in movement, delayed and stuck. */
export function TrackingBoardPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'active';
  const [data, setData] = useState<ShipmentPage | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    setData(null);
    listTracking({ tab, limit: 100 })
      .then((p) => active && setData(p))
      .catch((e: unknown) => active && setErrors(errorMessages(e)));
    const timer = setInterval(() => {
      listTracking({ tab, limit: 100 })
        .then((p) => active && setData(p))
        .catch(() => undefined);
    }, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [tab]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tracking</h1>
          <p>
            Live courier scans by webhook and hourly polling. Delayed = past expected date; stuck =
            no scan for the configured hours.
          </p>
        </div>
        <TrackingNav />
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="status-tabs" role="tablist" aria-label="Tracking views">
          {BOARD_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? 'active' : undefined}
              onClick={() => setParams(t.key === 'active' ? {} : { tab: t.key }, { replace: true })}
            >
              {t.label}{' '}
              <span className="count">
                {data?.facets.tabs?.[t.key] ?? (tab === t.key ? (data?.total ?? '–') : '–')}
              </span>
            </button>
          ))}
        </div>
        {data && data.items.length === 0 ? (
          <div className="empty">
            <strong>Nothing here</strong>No shipments match this view right now.
          </div>
        ) : (
          <ShipmentsTable items={data?.items ?? []} loading={!data && !errors.length} />
        )}
      </section>
    </>
  );
}

/** Customer notification log (§6.5: shipped, out for delivery, delivered, NDR, RTO). */
export function NotificationsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const channel = params.get('channel') ?? '';
  const status = params.get('status') ?? '';
  const [data, setData] = useState<ListPage<NotificationRow> | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    listNotifications({ channel: channel || undefined, status: status || undefined, limit: 200 })
      .then((p) => active && setData(p))
      .catch((e: unknown) => active && setErrors(errorMessages(e)));
    return () => {
      active = false;
    };
  }, [channel, status]);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customer notifications</h1>
          <p>
            WhatsApp and email messages sent on shipment milestones. Marketplace orders are skipped
            (marketplace policy).
          </p>
        </div>
        <TrackingNav />
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <section className="card">
        <div className="toolbar">
          <div className="filters">
            <select
              aria-label="Channel"
              value={channel}
              onChange={(e) => set('channel', e.target.value)}
            >
              <option value="">All channels</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="sms">SMS</option>
            </select>
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => set('status', e.target.value)}
            >
              <option value="">Any status</option>
              {['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <span className="faint">{data ? `${data.total} messages` : 'Loading…'}</span>
        </div>
        {data && <NotificationsTable rows={data.items} showShipment />}
      </section>
    </>
  );
}

const EMPTY_SETTINGS: TrackingPageSettings = {
  slug: '',
  brandName: '',
  logoUrl: null,
  primaryColor: '#2563eb',
  supportEmail: null,
  supportPhone: null,
  helpUrl: null,
  notifyWhatsapp: true,
  notifyEmail: true,
  notifySms: false,
  stuckAfterHours: 48,
};

/** Branded tracking page and notification policy (ClickPost "Tracking page" settings). */
export function TrackingSettingsPage(): JSX.Element {
  const [form, setForm] = useState<TrackingPageSettings>(EMPTY_SETTINGS);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getTrackingSettings()
      .then((s) => setForm({ ...EMPTY_SETTINGS, ...s }))
      .catch(() => undefined);
  }, []);

  const set = <K extends keyof TrackingPageSettings>(key: K, value: TrackingPageSettings[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const text = (key: 'logoUrl' | 'supportEmail' | 'supportPhone' | 'helpUrl') => ({
    value: form[key] ?? '',
    onChange: (e: { target: { value: string } }) => set(key, e.target.value || null),
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors([]);
    try {
      setForm({ ...EMPTY_SETTINGS, ...(await saveTrackingSettings(form)) });
      setSaved('Saved.');
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const previewUrl = form.slug ? `/track/${form.slug}` : null;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tracking page and notifications</h1>
          <p>Your branded customer tracking page and which messages customers receive.</p>
        </div>
        <TrackingNav />
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {saved && (
        <div className="notice" role="status">
          {saved}
        </div>
      )}
      <div className="settings-split">
        <form className="card edit-form" onSubmit={(e) => void submit(e)}>
          <h2>Brand</h2>
          <label>
            Page address (slug)
            <input
              required
              pattern="[a-z0-9-]{2,64}"
              value={form.slug}
              onChange={(e) => set('slug', e.target.value.toLowerCase())}
            />
            <span className="faint">Customers open /track/{form.slug || 'your-brand'}/AWB</span>
          </label>
          <label>
            Brand name
            <input
              required
              value={form.brandName}
              onChange={(e) => set('brandName', e.target.value)}
            />
          </label>
          <label>
            Logo URL
            <input type="url" {...text('logoUrl')} />
          </label>
          <label>
            Brand colour
            <input
              type="color"
              value={form.primaryColor}
              onChange={(e) => set('primaryColor', e.target.value)}
            />
          </label>
          <h2>Support</h2>
          <label>
            Support email
            <input type="email" {...text('supportEmail')} />
          </label>
          <label>
            Support phone
            <input {...text('supportPhone')} />
          </label>
          <label>
            Help / returns URL
            <input type="url" {...text('helpUrl')} />
          </label>
          <h2>Notifications</h2>
          {(
            [
              ['notifyWhatsapp', 'WhatsApp'],
              ['notifyEmail', 'Email'],
              ['notifySms', 'SMS'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="check-inline">
              <input
                type="checkbox"
                checked={form[key]}
                onChange={(e) => set(key, e.target.checked)}
              />
              Send {label} messages on shipped, out for delivery, delivered, NDR and RTO
            </label>
          ))}
          <label>
            Mark stuck after (hours without a scan)
            <input
              type="number"
              min={6}
              max={240}
              value={form.stuckAfterHours}
              onChange={(e) => set('stuckAfterHours', Number(e.target.value))}
            />
          </label>
          <div className="toolbar">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </form>
        <aside className="card track-preview" aria-label="Preview">
          <div className="tp-brand" style={{ background: form.primaryColor }}>
            {form.logoUrl ? (
              <img src={form.logoUrl} alt="" />
            ) : (
              <strong>{form.brandName || 'Your brand'}</strong>
            )}
          </div>
          <div className="tp-body">
            <span className="faint">Preview</span>
            <h3>Out for delivery</h3>
            <p className="muted">Arriving today · Delhivery</p>
            {previewUrl && (
              <p className="faint">
                Open a real shipment&apos;s page from its record (Customer tracking page) or{' '}
                <a href={previewUrl} target="_blank" rel="noreferrer">
                  the search page
                </a>
                .
              </p>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}
