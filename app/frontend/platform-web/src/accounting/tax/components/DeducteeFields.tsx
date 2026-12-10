import { DeducteeForm } from '../deductee';
import { DEDUCTEE_KIND_LABELS, formatPercent, kindFromPan } from '../taxLabels';
import { DeducteeKind, TdsSection } from '../taxTypes';

/** Who is paid, under which section, when and how much — shared by the register and the calculator. */
export function DeducteeFields({
  form,
  sections,
  onChange,
}: {
  form: DeducteeForm;
  sections: TdsSection[];
  onChange: (form: DeducteeForm) => void;
}): JSX.Element {
  const set = <K extends keyof DeducteeForm>(key: K, value: DeducteeForm[K]) =>
    onChange({ ...form, [key]: value });
  const selected = sections.find((s) => s.section === form.section);

  return (
    <div className="grid">
      <label>
        Paid to (deductee)*
        <input
          value={form.deducteeName}
          onChange={(e) => set('deducteeName', e.target.value)}
          placeholder="Ravi Logistics"
        />
      </label>
      <label>
        PAN
        <input
          maxLength={10}
          value={form.pan}
          placeholder="Leave empty if not given"
          onChange={(e) => {
            const pan = e.target.value.toUpperCase();
            const kind = kindFromPan(pan);
            onChange({ ...form, pan, deducteeKind: kind ?? form.deducteeKind });
          }}
        />
      </label>
      <label>
        Deductee type
        <select
          value={form.deducteeKind}
          onChange={(e) => set('deducteeKind', e.target.value as DeducteeKind)}
        >
          {Object.entries(DEDUCTEE_KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Section*
        <select value={form.section} onChange={(e) => set('section', e.target.value)}>
          {sections.map((s) => (
            <option key={s.section} value={s.section}>
              {s.section} · {s.name}
            </option>
          ))}
        </select>
        {selected && (
          <span className="muted small">
            {selected.rateIndividualBp === selected.rateOtherBp
              ? formatPercent(selected.rateOtherBp)
              : `${formatPercent(selected.rateIndividualBp)} individual/HUF, ${formatPercent(selected.rateOtherBp)} others`}
          </span>
        )}
      </label>
      <label>
        Date of bill or payment*
        <input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
      </label>
      <label>
        Amount (₹, before GST)*
        <input
          inputMode="decimal"
          value={form.amount}
          onChange={(e) => set('amount', e.target.value)}
          placeholder="50,000"
        />
      </label>
      {form.date < '2025-04-01' && (
        <label className="inline">
          <input
            type="checkbox"
            checked={form.nonFiler}
            onChange={(e) => set('nonFiler', e.target.checked)}
          />
          Deductee did not file returns (s.206AB)
        </label>
      )}
    </div>
  );
}
