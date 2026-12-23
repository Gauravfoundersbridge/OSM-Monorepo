import { useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isNotFound } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { formatPaise } from '../orders/totals';
import { getExpectedValues, recomputeExpectedValues } from './api';
import { marginPercent } from './helpers';
import { EXPECTED_COLUMNS, ExpectedValues } from './types';

/**
 * Expected values block of the order record (§5.2, §10 table): fees, shipping, packaging, return
 * cost, tax and COGS per line, the expected margin, and what the shipping estimate was based on.
 */
export function ExpectedValuesCard({
  orderId,
  reloadKey,
}: {
  orderId: string;
  reloadKey: number;
}): JSX.Element {
  const [values, setValues] = useState<ExpectedValues | null>(null);
  const [missing, setMissing] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setErrors([]);
    setMissing(false);
    getExpectedValues(orderId)
      .then((v) => active && setValues(v))
      .catch((error: unknown) => {
        if (!active) return;
        if (isNotFound(error)) setMissing(true);
        else setErrors(errorMessages(error));
      });
    return () => {
      active = false;
    };
  }, [orderId, reloadKey]);

  async function recompute() {
    setBusy(true);
    setErrors([]);
    try {
      setValues(await recomputeExpectedValues(orderId));
      setMissing(false);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const pct = values ? marginPercent(values.totals.marginPaise, values.netPricePaise) : null;

  return (
    <section className="card row-gap">
      <div className="card-head">
        <h2>Expected values</h2>
        <button type="button" disabled={busy} onClick={() => void recompute()}>
          {busy ? 'Recomputing…' : 'Recompute'}
        </button>
      </div>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!values && !missing && errors.length === 0 && <p className="muted">Loading…</p>}
      {missing && !values && (
        <p className="faint">
          Not computed yet. Expected values are worked out when the order is received and again when
          its lines, address or courier change.
        </p>
      )}
      {values && (
        <>
          <div className="detail-grid row-gap">
            <div>
              <h3>Net price</h3>
              <div>{formatPaise(values.netPricePaise)}</div>
            </div>
            <div>
              <h3>Expected margin</h3>
              <div className={values.totals.marginPaise < 0 ? 'danger' : undefined}>
                {formatPaise(values.totals.marginPaise)}
                {pct !== null && <span className="muted"> ({pct}%)</span>}
              </div>
            </div>
            <div>
              <h3>Based on</h3>
              <div>{values.basis.courierName ?? 'Cheapest serviceable courier'}</div>
              <div className="muted">
                {(values.basis.chargeableWeightG / 1000).toLocaleString('en-IN', {
                  maximumFractionDigits: 3,
                })}{' '}
                kg chargeable
                {values.basis.boxPresetName ? ` · box ${values.basis.boxPresetName}` : ''}
              </div>
              <div className="faint">
                Rules {values.ruleVersion} · {formatDateTime(values.computedAt)}
              </div>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>SKU</th>
                  {EXPECTED_COLUMNS.map(([key, label]) => (
                    <th key={key} className="num">
                      {label}
                    </th>
                  ))}
                  <th className="num">Margin</th>
                </tr>
              </thead>
              <tbody>
                {values.lines.map((line) => (
                  <tr key={line.lineId}>
                    <td>{line.lineNo}</td>
                    <td className="mono">{line.sku}</td>
                    {EXPECTED_COLUMNS.map(([key]) => (
                      <td key={key} className="num">
                        {formatPaise(line[key])}
                      </td>
                    ))}
                    <td className={`num${line.marginPaise < 0 ? ' danger' : ''}`}>
                      {formatPaise(line.marginPaise)}
                    </td>
                  </tr>
                ))}
                <tr className="grand">
                  <td colSpan={2}>
                    <strong>Total</strong>
                  </td>
                  {EXPECTED_COLUMNS.map(([key]) => (
                    <td key={key} className="num">
                      <strong>{formatPaise(values.totals[key])}</strong>
                    </td>
                  ))}
                  <td className={`num${values.totals.marginPaise < 0 ? ' danger' : ''}`}>
                    <strong>{formatPaise(values.totals.marginPaise)}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
