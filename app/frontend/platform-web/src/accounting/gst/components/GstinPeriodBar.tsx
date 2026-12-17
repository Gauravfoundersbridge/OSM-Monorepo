import { Link } from 'react-router-dom';
import { GstinPeriod } from '../useGstinPeriod';

/** GSTIN and period pickers above a GST screen. */
export function GstinPeriodBar({
  state,
  noPeriod,
}: {
  state: GstinPeriod;
  noPeriod?: boolean;
}): JSX.Element {
  if (!state.reg)
    return (
      <p className="notice warning">
        No active GST registration yet. <Link to="/accounting/tax/gst">Add your GSTIN</Link> to
        prepare returns.
      </p>
    );
  return (
    <div className="filters">
      <label>
        GSTIN
        <select value={state.reg.id} onChange={(e) => state.setRegId(e.target.value)}>
          {state.registrations.map((r) => (
            <option key={r.id} value={r.id}>
              {r.gstin} · {r.tradeName ?? r.legalName}
            </option>
          ))}
        </select>
      </label>
      {!noPeriod && (
        <label>
          {state.reg.filingFrequency === 'quarterly' ? 'Quarter' : 'Month'}
          <select value={state.period} onChange={(e) => state.setPeriod(e.target.value)}>
            {state.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <span className="small muted filters-note">
        {state.reg.filingFrequency === 'quarterly' ? 'Quarterly (QRMP)' : 'Monthly'} filer
        {state.reg.itcStrict ? ' · ITC only from GSTR-2B' : ''}
      </span>
    </div>
  );
}
