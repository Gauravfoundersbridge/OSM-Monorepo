import { FormEvent, Fragment, ReactNode, useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { SampleBanner } from '../orders/shared';
import { formatPaise } from '../orders/totals';
import { Location } from '../orders/types';
import { quoteRates } from './api';
import { formatKg, highlights, loadLocations, rupeesToPaise } from './data';
import { providerName, sampleDataEnabled, sampleRates } from './sampleCouriers';
import { MODE_LABELS, RateQuote, RateRequest, RatesResponse } from './types';

const PINCODE = /^[1-9][0-9]{5}$/;

const quoteKey = (q: RateQuote) => `${q.courierAccountId}:${q.mode}`;
const money = (paise: number | null | undefined) => (paise == null ? '—' : formatPaise(paise));

/** Rate calculator (§8.5, §16 #12): expected charge per courier side by side. */
export function RateCalculator(): JSX.Element {
  const [locations, setLocations] = useState<Location[]>([]);
  const [fromKind, setFromKind] = useState<'location' | 'pincode'>('location');
  const [form, setForm] = useState({
    locationId: '',
    fromPincode: '',
    toPincode: '',
    weightKg: '0.5',
    length: '',
    width: '',
    height: '',
    paymentMode: 'prepaid' as 'prepaid' | 'cod',
    codAmount: '',
    mode: '',
  });
  const [result, setResult] = useState<RatesResponse | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    loadLocations()
      .then((loaded) => {
        setLocations(loaded.items);
        const preferred = loaded.items.find((l) => l.isDefault) ?? loaded.items[0];
        if (preferred) setForm((f) => (f.locationId ? f : { ...f, locationId: preferred.id }));
      })
      .catch(() => setFromKind('pincode'));
  }, []);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: string[] = [];
    if (fromKind === 'pincode' && !PINCODE.test(form.fromPincode))
      problems.push('Enter a valid 6-digit from pincode.');
    if (fromKind === 'location' && !form.locationId) problems.push('Choose a ship-from location.');
    if (!PINCODE.test(form.toPincode)) problems.push('Enter a valid 6-digit to pincode.');
    const weightG = Math.round(Number(form.weightKg) * 1000);
    if (!weightG || weightG <= 0) problems.push('Enter a weight above zero.');
    if (form.paymentMode === 'cod' && !(Number(form.codAmount) > 0))
      problems.push('Enter the amount to collect on delivery.');
    if (problems.length) return setErrors(problems);

    const dim = (v: string) => (Number(v) > 0 ? Number(v) : undefined);
    const request: RateRequest = {
      ...(fromKind === 'pincode'
        ? { fromPincode: form.fromPincode }
        : { shipFromLocationId: form.locationId }),
      toPincode: form.toPincode,
      weightG,
      lengthCm: dim(form.length),
      widthCm: dim(form.width),
      heightCm: dim(form.height),
      paymentMode: form.paymentMode,
      codAmountPaise:
        form.paymentMode === 'cod' ? (rupeesToPaise(form.codAmount) ?? undefined) : undefined,
      mode: form.mode || undefined,
    };
    setBusy(true);
    setErrors([]);
    setOpen(null);
    try {
      let response: RatesResponse;
      try {
        response = await quoteRates(request);
        if (response.quotes.length === 0 && sampleDataEnabled()) response = sampleRates(request);
      } catch (error) {
        if (!sampleDataEnabled()) throw error;
        response = sampleRates(request);
      }
      setResult(response);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const { cheapest, fastest } = highlights(result?.quotes ?? []);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Rate calculator</h2>
          <span className="card-sub">
            Expected charge per courier from the active rate cards, side by side.
          </span>
        </div>
      </div>
      <form className="calc-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="grid">
          <label>
            Ship from
            <select
              value={fromKind}
              onChange={(e) => setFromKind(e.target.value as 'location' | 'pincode')}
            >
              <option value="location">Pickup location</option>
              <option value="pincode">Pincode</option>
            </select>
          </label>
          {fromKind === 'location' ? (
            <label>
              Location
              <select value={form.locationId} onChange={set('locationId')}>
                <option value="">Choose…</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                    {l.pincode ? ` · ${l.pincode}` : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              From pincode
              <input
                inputMode="numeric"
                maxLength={6}
                value={form.fromPincode}
                onChange={set('fromPincode')}
              />
            </label>
          )}
          <label>
            To pincode
            <input
              inputMode="numeric"
              maxLength={6}
              value={form.toPincode}
              onChange={set('toPincode')}
            />
          </label>
          <label>
            Dead weight (kg)
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.weightKg}
              onChange={set('weightKg')}
            />
          </label>
          <label>
            L × W × H (cm)
            <span className="dims">
              <input
                aria-label="Length (cm)"
                type="number"
                min={0}
                value={form.length}
                onChange={set('length')}
              />
              <input
                aria-label="Width (cm)"
                type="number"
                min={0}
                value={form.width}
                onChange={set('width')}
              />
              <input
                aria-label="Height (cm)"
                type="number"
                min={0}
                value={form.height}
                onChange={set('height')}
              />
            </span>
          </label>
          <label>
            Payment mode
            <select value={form.paymentMode} onChange={set('paymentMode')}>
              <option value="prepaid">Prepaid</option>
              <option value="cod">COD</option>
            </select>
          </label>
          {form.paymentMode === 'cod' && (
            <label>
              COD amount (₹)
              <input type="number" min={0} value={form.codAmount} onChange={set('codAmount')} />
            </label>
          )}
          <label>
            Mode
            <select value={form.mode} onChange={set('mode')}>
              <option value="">Any mode</option>
              {Object.entries(MODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="toolbar row-gap">
          <span className="faint">
            Chargeable weight = higher of dead, volumetric (L×W×H ÷ divisor) and the card minimum.
          </span>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Calculating…' : 'Compare couriers'}
          </button>
        </div>
      </form>
      {errors.length > 0 && (
        <div className="row-gap">
          <ErrorList errors={errors} />
        </div>
      )}
      {result && (
        <div className="row-gap">
          {result.sample && <SampleBanner>Quotes come from sample rate cards.</SampleBanner>}
          {result.quotes.length === 0 ? (
            <div className="empty">
              <strong>No quotes</strong>
              No active courier account has a rate card for this lane yet.
            </div>
          ) : (
            <QuotesTable
              quotes={result.quotes}
              cheapest={cheapest}
              fastest={fastest}
              open={open}
              onToggle={setOpen}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function QuotesTable({
  quotes,
  cheapest,
  fastest,
  open,
  onToggle,
  compact,
  action,
}: {
  quotes: RateQuote[];
  cheapest?: RateQuote;
  fastest?: RateQuote;
  open?: string | null;
  onToggle?: (key: string | null) => void;
  compact?: boolean;
  /** Optional per-row action cell (e.g. "Ship" on the order record). */
  action?: (quote: RateQuote) => ReactNode;
}): JSX.Element {
  const cols = (compact ? 7 : 14) + (action ? 1 : 0);
  return (
    <div className="table-wrap">
      <table className="quotes-table">
        <thead>
          <tr>
            <th>Courier</th>
            <th>Mode</th>
            <th>Zone</th>
            {!compact && <th className="num">Chargeable</th>}
            {!compact && <th className="num">Freight</th>}
            {!compact && <th className="num">Fuel</th>}
            {!compact && <th className="num">COD fee</th>}
            {!compact && <th className="num">GST</th>}
            <th className="num">Total</th>
            {!compact && <th className="num">RTO</th>}
            <th className="num">TAT</th>
            <th>Serviceable</th>
            <th />
            {!compact && <th />}
            {action && <th />}
          </tr>
        </thead>
        <tbody>
          {quotes.map((q) => {
            const key = quoteKey(q);
            const isCheapest = cheapest && quoteKey(cheapest) === key;
            const isFastest = fastest && quoteKey(fastest) === key;
            const rowClass = [!q.serviceable && 'unserviceable', isCheapest && 'best']
              .filter(Boolean)
              .join(' ');
            return (
              <Fragment key={key}>
                <tr className={rowClass || undefined} data-testid="quote-row">
                  <td>
                    <div className="cell-main">{q.label}</div>
                    <div className="cell-sub">{providerName(q.provider)}</div>
                  </td>
                  <td>{MODE_LABELS[q.mode] ?? q.mode}</td>
                  <td className="mono">{q.zone ?? '—'}</td>
                  {!compact && <td className="num">{formatKg(q.chargeableWeightG)}</td>}
                  {!compact && <td className="num">{money(q.freightPaise)}</td>}
                  {!compact && <td className="num">{money(q.fuelPaise)}</td>}
                  {!compact && <td className="num">{money(q.codFeePaise)}</td>}
                  {!compact && <td className="num">{money(q.gstPaise)}</td>}
                  <td className="num cell-main">{money(q.totalPaise)}</td>
                  {!compact && <td className="num">{money(q.rtoPaise)}</td>}
                  <td className="num">{q.tatDays != null ? `${q.tatDays} d` : '—'}</td>
                  <td>
                    {q.serviceable ? (
                      <span className="badge ok">Yes</span>
                    ) : (
                      <span className="badge failed" title={q.reason}>
                        No
                      </span>
                    )}
                    {!q.serviceable && q.reason && <div className="cell-sub">{q.reason}</div>}
                  </td>
                  <td>
                    <div className="flags">
                      {isCheapest && <span className="flag good">Cheapest</span>}
                      {isFastest && <span className="flag info">Fastest</span>}
                      {q.preferred && <span className="flag warn">Preferred</span>}
                    </div>
                  </td>
                  {!compact && (
                    <td>
                      {q.serviceable && onToggle && (
                        <button
                          type="button"
                          className="ghost"
                          aria-expanded={open === key}
                          onClick={() => onToggle(open === key ? null : key)}
                        >
                          {open === key ? 'Hide' : 'Breakdown'}
                        </button>
                      )}
                    </td>
                  )}
                  {action && <td>{action(q)}</td>}
                </tr>
                {open === key && (
                  <tr className="breakdown-row">
                    <td colSpan={cols}>
                      <dl className="breakdown">
                        <div>
                          <dt>Volumetric weight</dt>
                          <dd>{formatKg(q.volumetricWeightG)}</dd>
                        </div>
                        <div>
                          <dt>Chargeable weight</dt>
                          <dd>{formatKg(q.chargeableWeightG)}</dd>
                        </div>
                        <div>
                          <dt>Freight</dt>
                          <dd>{money(q.freightPaise)}</dd>
                        </div>
                        <div>
                          <dt>Fuel surcharge</dt>
                          <dd>{money(q.fuelPaise)}</dd>
                        </div>
                        <div>
                          <dt>COD fee</dt>
                          <dd>{money(q.codFeePaise)}</dd>
                        </div>
                        <div>
                          <dt>GST</dt>
                          <dd>{money(q.gstPaise)}</dd>
                        </div>
                        <div>
                          <dt>Total forward</dt>
                          <dd>{money(q.totalPaise)}</dd>
                        </div>
                        <div>
                          <dt>RTO if returned</dt>
                          <dd>{money(q.rtoPaise)}</dd>
                        </div>
                        <div>
                          <dt>Reverse pickup</dt>
                          <dd>{money(q.reversePaise)}</dd>
                        </div>
                        <div>
                          <dt>Rate card</dt>
                          <dd>{q.rateCardVersion != null ? `v${q.rateCardVersion}` : '—'}</dd>
                        </div>
                      </dl>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Own route `/orders/couriers/rate-calculator`. */
export function RateCalculatorPage(): JSX.Element {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rate calculator</h1>
          <p>Compare expected shipping cost and delivery time across courier accounts.</p>
        </div>
      </div>
      <RateCalculator />
    </>
  );
}
