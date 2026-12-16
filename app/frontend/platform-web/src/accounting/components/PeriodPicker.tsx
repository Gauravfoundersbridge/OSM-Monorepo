import { fiscalYearOf, monthOf, todayIso } from '../../shared/format';

export interface Range {
  from: string;
  to: string;
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Report date range with Zoho's presets. */
export function PeriodPicker({
  value,
  onChange,
}: {
  value: Range;
  onChange: (range: Range) => void;
}): JSX.Element {
  const today = todayIso();
  const thisMonth = monthOf(today);
  const thisFy = fiscalYearOf(today);
  const presets: Array<[string, Range]> = [
    ['This month', thisMonth],
    ['Last month', monthOf(shift(thisMonth.from, -1))],
    ['This financial year', thisFy],
    ['Last financial year', fiscalYearOf(shift(thisFy.from, -1))],
  ];
  const current =
    presets.find(([, r]) => r.from === value.from && r.to === value.to)?.[0] ?? 'Custom';
  return (
    <div className="filters">
      <select
        aria-label="Report period"
        value={current}
        onChange={(e) => {
          const preset = presets.find(([label]) => label === e.target.value);
          if (preset) onChange(preset[1]);
        }}
      >
        {presets.map(([label]) => (
          <option key={label}>{label}</option>
        ))}
        <option>Custom</option>
      </select>
      <label className="inline">
        From{' '}
        <input
          type="date"
          value={value.from}
          onChange={(e) => onChange({ ...value, from: e.target.value })}
        />
      </label>
      <label className="inline">
        To{' '}
        <input
          type="date"
          value={value.to}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
        />
      </label>
    </div>
  );
}
