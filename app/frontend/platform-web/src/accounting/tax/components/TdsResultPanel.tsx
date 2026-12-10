import { formatDate, formatInr } from '../../../shared/format';
import { Badge } from '../../../shared/ui';
import { formatPercent, QUARTER_LABELS, TDS_REASON_LABELS } from '../taxLabels';
import { TdsComputation } from '../taxTypes';

/** Explains a TDS result in words: how much, on what, why, and by when to pay. */
export function TdsResultPanel({ result }: { result: TdsComputation }): JSX.Element {
  const h = result.history;
  return (
    <div className="card tds-result" aria-label="TDS result">
      <div className="group-head">
        <h2>
          TDS {formatInr(result.tdsPaise)}{' '}
          <Badge tone={result.applicable ? 'warning' : 'success'}>
            {TDS_REASON_LABELS[result.reason]}
          </Badge>
        </h2>
        <span className="muted">
          {result.section} · FY {result.fy} · {QUARTER_LABELS[result.quarter]}
        </span>
      </div>
      <div className="details">
        <dl>
          <dt>This payment</dt>
          <dd>{formatInr(result.amountPaise)}</dd>
          <dt>Already paid this year</dt>
          <dd>
            {formatInr(h.yearBasePaise)}
            {h.yearUntaxedPaise > 0 && (
              <span className="muted"> ({formatInr(h.yearUntaxedPaise)} without TDS so far)</span>
            )}
          </dd>
          {result.limitPaise !== null && (
            <>
              <dt>Limit</dt>
              <dd>{formatInr(result.limitPaise)}</dd>
            </>
          )}
          {result.applicable && (
            <>
              <dt>TDS on</dt>
              <dd>
                {formatInr(result.taxableBasePaise)}
                {result.catchUpPaise > 0 && (
                  <span className="muted">
                    {' '}
                    (includes {formatInr(result.catchUpPaise)} of earlier bills)
                  </span>
                )}
              </dd>
              <dt>Rate</dt>
              <dd>
                {result.certificateRateBp !== null
                  ? `${formatPercent(result.certificateRateBp)} on ${formatInr(result.certificateBasePaise)} (certificate ${result.certificate?.certificateNo})` +
                    (result.taxableBasePaise > result.certificateBasePaise
                      ? `, ${formatPercent(result.rateBp)} on the rest`
                      : '')
                  : formatPercent(result.rateBp)}
              </dd>
              <dt>Pay to government by</dt>
              <dd>{formatDate(result.dueDate)}</dd>
              <dt>Net to pay the deductee</dt>
              <dd>{formatInr(result.amountPaise - result.tdsPaise)}</dd>
            </>
          )}
        </dl>
      </div>
      {result.notes.length > 0 && (
        <ul className="small muted">
          {result.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {result.basis && <p className="muted small">Rule: {result.basis}</p>}
    </div>
  );
}
