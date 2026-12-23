import { useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages, isNotFound } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { OrderDetail } from '../orders/types';
import { evaluateOrderRisk, getOrderRisk, sendConfirmationReply } from './api';
import { awaitingConfirmation, bandPill, featureText, humanKey } from './helpers';
import {
  CONFIRMATION_LABELS,
  ConfirmationStatus,
  RISK_BAND_LABELS,
  RiskBand,
  RiskDetail,
} from './types';

/**
 * Order record → Risk (§10, ClickPost COD verification): score, band, rules fired with their
 * weights, the stored features, every evaluation, and the confirm / cancel desk actions.
 */
export function OrderRiskTab({
  order,
  reloadKey,
  onChanged,
}: {
  order: OrderDetail;
  reloadKey: number;
  onChanged: () => void;
}): JSX.Element {
  const [detail, setDetail] = useState<RiskDetail | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showFeatures, setShowFeatures] = useState(false);

  useEffect(() => {
    let active = true;
    setErrors([]);
    getOrderRisk(order.id)
      .then((d) => active && setDetail(d))
      .catch((error: unknown) => {
        if (!active) return;
        if (isNotFound(error)) setDetail({ latest: null, history: [] });
        else setErrors(errorMessages(error));
      });
    return () => {
      active = false;
    };
  }, [order.id, reloadKey]);

  async function reevaluate() {
    setBusy('evaluate');
    setErrors([]);
    setNotice(null);
    try {
      const evaluation = await evaluateOrderRisk(order.id);
      setDetail((d) => ({ latest: evaluation, history: [evaluation, ...(d?.history ?? [])] }));
      setNotice(`Re-evaluated: score ${evaluation.score} (${evaluation.band}).`);
      onChanged();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(null);
    }
  }

  async function reply(answer: 'confirm' | 'cancel') {
    setBusy(answer);
    setErrors([]);
    setNotice(null);
    try {
      await sendConfirmationReply(order.id, answer, 'call');
      setNotice(answer === 'confirm' ? 'Order confirmed on call.' : 'Order cancelled on call.');
      onChanged();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(null);
    }
  }

  const latest = detail?.latest;
  const band = (latest?.band ?? order.riskBand ?? null) as RiskBand | null;
  const score = latest?.score ?? order.riskScore ?? null;
  const confirmation = order.confirmationStatus as ConfirmationStatus | null | undefined;

  return (
    <>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      <div className="card-head">
        <h2>RTO risk</h2>
        <div className="toolbar">
          {awaitingConfirmation(confirmation) && (
            <>
              <button
                type="button"
                className="primary"
                disabled={busy !== null}
                onClick={() => void reply('confirm')}
              >
                {busy === 'confirm' ? 'Confirming…' : 'Confirm (customer verified)'}
              </button>
              <button
                type="button"
                className="danger"
                disabled={busy !== null}
                onClick={() => void reply('cancel')}
              >
                {busy === 'cancel' ? 'Cancelling…' : 'Cancel (customer declined)'}
              </button>
            </>
          )}
          <button type="button" disabled={busy !== null} onClick={() => void reevaluate()}>
            {busy === 'evaluate' ? 'Evaluating…' : 'Re-evaluate'}
          </button>
        </div>
      </div>

      {!detail && errors.length === 0 && <p className="muted">Loading…</p>}

      {detail && score === null && (
        <p className="faint">
          This order has not been scored yet. Scoring runs when an order is received and again when
          its address, items or payment mode change.
        </p>
      )}

      {detail && score !== null && (
        <>
          <div className="detail-grid row-gap">
            <div>
              <h3>Score</h3>
              <div style={{ fontSize: 28, fontWeight: 600 }}>{score}</div>
              <div className="muted">out of 100</div>
            </div>
            <div>
              <h3>Band</h3>
              <span className={`spill ${bandPill(band)}`}>
                {band ? RISK_BAND_LABELS[band] : '—'}
              </span>
              {latest?.outcome && <div className="muted">Outcome: {humanKey(latest.outcome)}</div>}
            </div>
            <div>
              <h3>Confirmation</h3>
              <div>{confirmation ? CONFIRMATION_LABELS[confirmation] : 'Not needed'}</div>
              {latest && (
                <div className="muted">
                  Rules {latest.ruleVersion} · {formatDateTime(latest.evaluatedAt)}
                </div>
              )}
            </div>
          </div>

          <h3 className="row-gap">Why</h3>
          {latest && latest.rulesFired.length > 0 ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Detail</th>
                    <th className="num">Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {latest.rulesFired.map((rule) => (
                    <tr key={rule.code}>
                      <td>{rule.label}</td>
                      <td className="muted">{rule.detail ?? '—'}</td>
                      <td className="num">+{rule.weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="faint">
              {order.riskReasons?.length ? order.riskReasons.join(' · ') : 'No risk rule fired.'}
            </p>
          )}

          {latest && Object.keys(latest.features).length > 0 && (
            <div className="row-gap">
              <button type="button" className="link" onClick={() => setShowFeatures((s) => !s)}>
                {showFeatures ? 'Hide' : 'Show'} the features this score used
              </button>
              {showFeatures && (
                <div className="table-wrap">
                  <table>
                    <tbody>
                      {Object.entries(latest.features).map(([key, value]) => (
                        <tr key={key}>
                          <td>{humanKey(key)}</td>
                          <td className="mono">{featureText(value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {detail.history.length > 1 && (
            <>
              <h3 className="row-gap">History</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Evaluated</th>
                      <th className="num">Score</th>
                      <th>Band</th>
                      <th>Rules fired</th>
                      <th>Outcome</th>
                      <th>Rule version</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.history.map((h) => (
                      <tr key={h.id}>
                        <td>{formatDateTime(h.evaluatedAt)}</td>
                        <td className="num">{h.score}</td>
                        <td>
                          <span className={`spill ${bandPill(h.band)}`}>
                            {RISK_BAND_LABELS[h.band] ?? h.band}
                          </span>
                        </td>
                        <td>{h.rulesFired.map((r) => r.label).join(', ') || '—'}</td>
                        <td>{h.outcome ? humanKey(h.outcome) : '—'}</td>
                        <td className="mono">{h.ruleVersion}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
