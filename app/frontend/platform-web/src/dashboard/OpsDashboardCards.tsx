import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DashboardCard, dashboardHref, getOpsDashboard } from './api';

const TONE_CLASS: Record<string, string> = {
  ok: 'green',
  warn: 'amber',
  critical: 'red',
  info: 'purple',
};

/**
 * §7.6 operations dashboard cards from `GET /v1/oms/dashboard`, rendered generically. Renders
 * nothing while loading or when the endpoint is not there, so the dashboard below stays usable.
 */
export function OpsDashboardCards(): JSX.Element | null {
  const [cards, setCards] = useState<DashboardCard[] | null>(null);

  useEffect(() => {
    let active = true;
    getOpsDashboard()
      .then((c) => active && setCards(c))
      .catch(() => active && setCards([]));
    return () => {
      active = false;
    };
  }, []);

  if (!cards || cards.length === 0) return null;
  return (
    <section className="dash-grid" aria-label="Operations dashboard">
      {cards.map((card) => (
        <article key={card.key} className="card" aria-label={card.title}>
          <h2>{card.title}</h2>
          <dl className="provider-stats">
            {card.items.map((item) => {
              const href = dashboardHref(item.link);
              const value = (
                <span
                  className={item.tone ? `spill ${TONE_CLASS[item.tone] ?? 'grey'}` : undefined}
                >
                  {item.value}
                </span>
              );
              return (
                <div key={item.label}>
                  <dt>{item.label}</dt>
                  <dd>{href ? <Link to={href}>{value}</Link> : value}</dd>
                </div>
              );
            })}
          </dl>
        </article>
      ))}
    </section>
  );
}
