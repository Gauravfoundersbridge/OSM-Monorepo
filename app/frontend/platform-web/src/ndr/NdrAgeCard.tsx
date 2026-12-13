import { Component, ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getNdrSummary } from './api';
import './ndr.css';
import { AGE_BUCKETS, AGE_BUCKET_LABELS, NdrSummary } from './types';

/** Never lets a rendering problem in the card take the dashboard down with it. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Card() {
  const [summary, setSummary] = useState<NdrSummary | null>(null);
  useEffect(() => {
    let active = true;
    getNdrSummary()
      .then((s) => active && setSummary(s))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  if (!summary) return null;
  const open = Number(summary.open ?? 0);
  return (
    <section className="card ndr-age-card" aria-label="NDR open by age">
      <div className="card-head">
        <h2>NDR open by age</h2>
        <Link to="/orders/ndr">NDR workbench</Link>
      </div>
      <div className="ndr-age-row">
        <span>
          <b>{open}</b> open
        </span>
        {AGE_BUCKETS.map((b) => {
          const n = Number(summary.byAge?.[b] ?? 0);
          return (
            <Link
              key={b}
              to={`/orders/ndr?tab=all&ageBucket=${b}`}
              className={b === '72h_plus' && n > 0 ? 'danger' : undefined}
            >
              <b>{n}</b> {AGE_BUCKET_LABELS[b]}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** Control tower card (§7.6 "NDR open by age"). Renders nothing until the API answers. */
export function NdrAgeCard(): JSX.Element {
  return (
    <Guard>
      <Card />
    </Guard>
  );
}
