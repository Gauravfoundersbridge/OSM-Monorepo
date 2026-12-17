import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatDate, todayIso } from '../../../shared/format';
import { EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { deleteRate, listRates, saveRate } from '../fxApi';
import { CURRENCIES, isRate, shortRate } from '../fxForm';

/**
 * Exchange rates (Spec 3 §10 `exchange_rates`): rupees for one unit of a currency on a day.
 * A foreign invoice or bill takes the latest rate on or before its date unless one is typed
 * on it; month-end revaluation uses the rate of the month's last day.
 */
export function ExchangeRatesPage(): JSX.Element {
  const [filter, setFilter] = useState('');
  const rates = useAsync(() => listRates(filter || undefined), `fx-rates|${filter}`);
  const [currency, setCurrency] = useState('USD');
  const [date, setDate] = useState(todayIso());
  const [rate, setRate] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!isRate(rate)) return setErrors(['The rate must be a number above zero, up to 8 decimals']);
    setErrors([]);
    try {
      await saveRate({ currency, rateDate: date, rate: rate.trim() });
      setRate('');
      rates.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Exchange Rates"
        subtitle="Rupees for one unit of each currency you invoice or pay in. Enter the RBI reference rate (or your bank's rate) for the days you need: Books cannot fetch it yet."
      />
      <form className="card" onSubmit={add}>
        <ErrorList errors={errors} />
        <div className="grid">
          <label>
            Currency
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            ₹ per 1 {currency}
            <input
              className="num"
              inputMode="decimal"
              value={rate}
              placeholder="83.25"
              onChange={(e) => setRate(e.target.value)}
            />
          </label>
        </div>
        <div className="actions">
          <button type="submit" className="primary">
            Save rate
          </button>
        </div>
        <p className="small muted">
          Saving a currency again for the same day replaces that day's rate.
        </p>
      </form>
      <div className="filters">
        <label>
          Show
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All currencies</option>
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorList errors={rates.errors} />
      {rates.loading && !rates.data ? (
        <Loading />
      ) : !rates.data?.length ? (
        <EmptyState title="No rates yet" />
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Currency</th>
                  <th className="num">₹ per unit</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rates.data.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{formatDate(r.rateDate)}</td>
                    <td>{r.currency}</td>
                    <td className="num">{shortRate(r.rate)}</td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="link danger"
                        onClick={async () => {
                          try {
                            await deleteRate(r.id);
                            rates.reload();
                          } catch (error) {
                            setErrors(errorMessages(error));
                          }
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
