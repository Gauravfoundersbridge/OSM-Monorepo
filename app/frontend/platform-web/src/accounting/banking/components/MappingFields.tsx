import { DATE_FORMATS, MAPPING_FIELDS } from '../bankingForm';
import { CsvMapping } from '../bankingTypes';

/**
 * Column headings of a bank's CSV, for banks without a built-in layout. With `headers`
 * (read from the file) each field is a picker instead of free text.
 */
export function MappingFields({
  mapping,
  onChange,
  headers,
}: {
  mapping: Record<keyof CsvMapping, string>;
  onChange: (mapping: Record<keyof CsvMapping, string>) => void;
  headers?: string[];
}): JSX.Element {
  const set = (key: keyof CsvMapping, value: string) => onChange({ ...mapping, [key]: value });
  return (
    <div className="grid">
      {MAPPING_FIELDS.map((f) => (
        <label key={f.key}>
          {f.label}
          {headers?.length ? (
            <select value={mapping[f.key]} onChange={(e) => set(f.key, e.target.value)}>
              <option value="">—</option>
              {headers.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          ) : (
            <input value={mapping[f.key]} onChange={(e) => set(f.key, e.target.value)} />
          )}
          {f.hint && <span className="small muted">{f.hint}</span>}
        </label>
      ))}
      <label>
        Date format in the file
        <select
          value={mapping.dateFormat || 'dd/mm/yyyy'}
          onChange={(e) => set('dateFormat', e.target.value)}
        >
          {DATE_FORMATS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
