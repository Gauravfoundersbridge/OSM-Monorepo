import axios from 'axios';
import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getPublicTracking } from './api';
import { PublicTracking } from './types';
import { statusLabel } from './format';

const longDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      })
    : null;

const time = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * Public branded tracking page (§6.5 `/track/{slug}/{awb or order no}`): no login, no sidebar,
 * no PII beyond the destination city.
 */
export function PublicTrackingPage(): JSX.Element {
  const { slug = '', ref = '' } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<PublicTracking | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState(ref);

  useEffect(() => {
    setSearch(ref);
    if (!ref) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    getPublicTracking(slug, ref)
      .then((d) => active && setData(d))
      .catch((e: unknown) => {
        if (!active) return;
        setData(null);
        const status = axios.isAxiosError(e) ? e.response?.status : undefined;
        setError(
          status === 404
            ? 'We could not find a shipment with that AWB or order number.'
            : status === 429
              ? 'Too many lookups. Please wait a minute and try again.'
              : 'Tracking is not available right now. Please try again shortly.',
        );
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [slug, ref]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = search.trim();
    if (value) navigate(`/track/${slug}/${encodeURIComponent(value)}`);
  }

  const brand = data?.brand;
  const s = data?.shipment;
  const colour = brand?.primaryColor ?? '#2563eb';
  const delivered = s?.status === 'delivered';
  const problem = s && (s.status === 'ndr' || s.status.startsWith('rto') || s.status === 'lost');

  return (
    <div className="public-track" style={{ ['--brand' as string]: colour }}>
      <header className="pt-header">
        <div className="pt-inner">
          {brand?.logoUrl ? (
            <img className="pt-logo" src={brand.logoUrl} alt={brand.name} />
          ) : (
            <strong className="pt-name">{brand?.name ?? 'Track your order'}</strong>
          )}
          <form className="pt-search" onSubmit={submit} role="search">
            <input
              aria-label="AWB or order number"
              placeholder="AWB or order number"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="submit">Track</button>
          </form>
        </div>
      </header>

      <main className="pt-inner pt-main">
        {!ref && (
          <section className="pt-card">
            <h1>Track your order</h1>
            <p>Enter the AWB number from your shipping message, or your order number.</p>
          </section>
        )}
        {loading && <p className="pt-muted">Looking up your shipment…</p>}
        {error && (
          <section className="pt-card" role="alert">
            <h1>Not found</h1>
            <p>{error}</p>
          </section>
        )}
        {s && (
          <>
            <section
              className={`pt-card pt-hero${problem ? ' problem' : ''}${delivered ? ' done' : ''}`}
            >
              <span className="pt-muted">Order {s.orderNo}</span>
              <h1>{s.statusLabel || statusLabel(s.status)}</h1>
              <p className="pt-eta">
                {delivered
                  ? `Delivered on ${longDate(s.deliveredAt) ?? '—'}`
                  : s.expectedDeliveryDate
                    ? `Expected by ${longDate(s.expectedDeliveryDate)}`
                    : 'Delivery date will be shared soon'}
              </p>
              <p className="pt-muted">
                {s.courierName} · AWB <span className="mono">{s.awb}</span>
                {s.destinationCity ? ` · to ${s.destinationCity}` : ''}
              </p>
              <ol className="pt-steps" aria-label="Delivery progress">
                {s.steps.map((step, i) => {
                  const current = step.done && !s.steps[i + 1]?.done;
                  return (
                    <li
                      key={step.key}
                      className={`${step.done ? 'done' : ''}${current ? ' current' : ''}`}
                    >
                      <span className="pt-dot">{step.done ? '✓' : ''}</span>
                      <span className="pt-step-label">{step.label}</span>
                      {step.at && <span className="pt-step-at">{longDate(step.at)}</span>}
                    </li>
                  );
                })}
              </ol>
            </section>

            <section className="pt-card">
              <h2>Shipment updates</h2>
              {s.events.length === 0 ? (
                <p className="pt-muted">The courier has not scanned your shipment yet.</p>
              ) : (
                <ol className="pt-timeline">
                  {s.events.map((e, i) => (
                    <li key={`${e.at}-${i}`} className={i === 0 ? 'latest' : undefined}>
                      <span className="pt-tl-dot" />
                      <div>
                        <strong>{e.status}</strong>
                        <div className="pt-muted">
                          {time(e.at)}
                          {e.location ? ` · ${e.location}` : ''}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="pt-card pt-help">
              <h2>Need help?</h2>
              <div className="pt-help-row">
                {brand?.helpUrl && (
                  <a className="pt-button" href={brand.helpUrl} target="_blank" rel="noreferrer">
                    Return or support request
                  </a>
                )}
                {brand?.supportPhone && (
                  <a className="pt-button ghost" href={`tel:${brand.supportPhone}`}>
                    Call {brand.supportPhone}
                  </a>
                )}
                {brand?.supportEmail && (
                  <a className="pt-button ghost" href={`mailto:${brand.supportEmail}`}>
                    Email support
                  </a>
                )}
                {!brand?.helpUrl && !brand?.supportPhone && !brand?.supportEmail && (
                  <p className="pt-muted">Reply to your shipping message to reach the seller.</p>
                )}
              </div>
            </section>
          </>
        )}
      </main>
      <footer className="pt-inner pt-footer pt-muted">Tracking by OSM Platform</footer>
    </div>
  );
}
