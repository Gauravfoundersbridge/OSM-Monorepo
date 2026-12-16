import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import { formatPaise } from '../orders/totals';
import { createRateCard, listRateCards } from './api';
import { loadAccounts, withSample } from './data';
import { RateCalculator } from './RateCalculator';
import { sampleCloneRateCard, sampleRateCards } from './sampleCouriers';
import { CourierAccount, RateCard } from './types';

const RATE_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  active: 'Active',
  archived: 'Archived',
};
const STATUS_CLASS: Record<string, string> = {
  draft: 'on_hold',
  active: 'ok',
  archived: 'duplicate',
};

export function RateStatusBadge({ status }: { status: string }): JSX.Element {
  return (
    <span className={`badge ${STATUS_CLASS[status] ?? ''}`}>
      {RATE_STATUS_LABELS[status] ?? status}
    </span>
  );
}

function codFeeText(card: RateCard): string {
  const fixed = formatPaise(card.codFeeFixedPaise);
  if (card.codFeeRule === 'fixed') return fixed;
  if (card.codFeeRule === 'pct') return `${card.codFeePct}%`;
  return `${fixed} or ${card.codFeePct}%`;
}

const RTO_TEXT: Record<string, string> = { same: 'Same as forward', half: 'Half', fixed: 'Fixed' };

/** Rate cards (§8.5): versions grouped by courier account, plus the calculator tab. */
export function RateCardsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'calculator' ? 'calculator' : 'cards';
  const [cards, setCards] = useState<RateCard[] | null>(null);
  const [accounts, setAccounts] = useState<CourierAccount[]>([]);
  const [sample, setSample] = useState(false);
  const [status, setStatus] = useState('');
  const [accountId, setAccountId] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    withSample(() => listRateCards(), sampleRateCards)
      .then((loaded) => {
        if (!active) return;
        setCards(loaded.items);
        setSample(loaded.sample);
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    loadAccounts()
      .then((loaded) => active && setAccounts(loaded.items))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const shown = (cards ?? []).filter(
    (c) => (!status || c.status === status) && (!accountId || c.courierAccountId === accountId),
  );
  const groups = [...new Set(shown.map((c) => c.courierAccountId))];
  const accountLabel = (id: string) =>
    accounts.find((a) => a.id === id)?.label ?? 'Unknown account';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rate cards</h1>
          <p>Versioned rates per courier account, and a calculator to compare couriers.</p>
        </div>
        <button type="button" className="primary" onClick={() => setCreating(true)}>
          New rate card
        </button>
      </div>
      <div className="status-tabs" role="tablist" aria-label="Rate card views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'cards'}
          className={tab === 'cards' ? 'active' : undefined}
          onClick={() => setParams({}, { replace: true })}
        >
          Rate cards
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'calculator'}
          className={tab === 'calculator' ? 'active' : undefined}
          onClick={() => setParams({ tab: 'calculator' }, { replace: true })}
        >
          Rate calculator
        </button>
      </div>
      {tab === 'calculator' ? (
        <RateCalculator />
      ) : (
        <>
          {sample && <SampleBanner />}
          {errors.length > 0 && <ErrorList errors={errors} />}
          <div className="filters">
            <select
              aria-label="Courier account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              {Object.entries(RATE_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {cards && shown.length === 0 && (
            <section className="card">
              <div className="empty">
                <strong>No rate cards yet</strong>
                Create a rate card and upload the courier&apos;s rate sheet to get expected shipping
                cost on every order.
              </div>
            </section>
          )}
          {!cards && errors.length === 0 && <p className="faint">Loading…</p>}
          <div className="stack">
            {groups.map((id) => (
              <section key={id} className="card">
                <div className="card-head">
                  <h2>{accountLabel(id)}</h2>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th className="num">Version</th>
                        <th>Status</th>
                        <th>Effective from</th>
                        <th>Effective to</th>
                        <th>Zone scheme</th>
                        <th className="num">Divisor</th>
                        <th className="num">Fuel %</th>
                        <th>COD fee</th>
                        <th>RTO</th>
                        <th className="num">Slabs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown
                        .filter((c) => c.courierAccountId === id)
                        .sort((a, b) => b.version - a.version)
                        .map((c) => (
                          <tr key={c.id}>
                            <td>
                              <Link to={`/orders/couriers/rate-cards/${c.id}`}>{c.name}</Link>
                            </td>
                            <td className="num">v{c.version}</td>
                            <td>
                              <RateStatusBadge status={c.status} />
                            </td>
                            <td className="muted">{formatDate(c.effectiveFrom)}</td>
                            <td className="muted">
                              {c.effectiveTo ? formatDate(c.effectiveTo) : 'Open'}
                            </td>
                            <td>{c.zoneScheme === 'custom' ? 'Custom' : 'Standard A–E'}</td>
                            <td className="num">{c.volumetricDivisor}</td>
                            <td className="num">{c.fuelSurchargePct}</td>
                            <td>{codFeeText(c)}</td>
                            <td>{RTO_TEXT[c.rtoRule] ?? c.rtoRule}</td>
                            <td className="num">{c.slabs?.length ?? '—'}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      {creating && (
        <NewRateCardDialog
          accounts={accounts}
          cards={cards ?? []}
          sample={sample}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}

function NewRateCardDialog({
  accounts,
  cards,
  sample,
  onClose,
}: {
  accounts: CourierAccount[];
  cards: RateCard[];
  sample: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    courierAccountId: accounts[0]?.id ?? '',
    name: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    zoneScheme: 'standard' as 'standard' | 'custom',
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.courierAccountId || !form.name.trim())
      return setErrors(['Choose an account and give the card a name.']);
    setBusy(true);
    setErrors([]);
    try {
      const account = accounts.find((a) => a.id === form.courierAccountId);
      let id: string;
      if (sample) {
        // Sample mode: start from the account's latest card so the grid has rows to edit.
        const base = cards
          .filter((c) => c.courierAccountId === form.courierAccountId)
          .sort((a, b) => b.version - a.version)[0];
        if (!base)
          throw new Error('Sample mode can only add versions for accounts that have a card.');
        id = sampleCloneRateCard(base.id).id;
      } else {
        id = (
          await createRateCard({
            ...form,
            name: form.name.trim(),
            volumetricDivisor: account?.volumetricDivisor ?? 5000,
          })
        ).id;
      }
      navigate(`/orders/couriers/rate-cards/${id}`);
    } catch (error) {
      setErrors(sample ? [(error as Error).message] : errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog card"
        role="dialog"
        aria-modal="true"
        aria-label="New rate card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <h2>New rate card</h2>
        <p className="muted">
          A new card starts as a draft with the next version number. Add slabs in the grid or import
          the courier&apos;s sheet as CSV, then activate it.
        </p>
        {errors.length > 0 && <ErrorList errors={errors} />}
        <label>
          Courier account
          <select
            value={form.courierAccountId}
            onChange={(e) => setForm({ ...form, courierAccountId: e.target.value })}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Name
          <input
            autoFocus
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          Effective from
          <input
            type="date"
            value={form.effectiveFrom}
            onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
          />
        </label>
        <label>
          Zone scheme
          <select
            value={form.zoneScheme}
            onChange={(e) =>
              setForm({ ...form, zoneScheme: e.target.value as 'standard' | 'custom' })
            }
          >
            <option value="standard">Standard A–E</option>
            <option value="custom">Custom zone rules</option>
          </select>
        </label>
        <div className="toolbar">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create draft'}
          </button>
        </div>
      </form>
    </div>
  );
}
