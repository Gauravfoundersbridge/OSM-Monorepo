import { defaultPackage } from './packages';
import { PackageInput } from './types';

/** Packages in cm / kg on screen; the API takes mm / grams. */
export function PackagesEditor({
  value,
  onChange,
  divisor = 5000,
}: {
  value: PackageInput[];
  onChange: (next: PackageInput[]) => void;
  divisor?: number;
}): JSX.Element {
  const set = (index: number, patch: Partial<PackageInput>) =>
    onChange(value.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const num = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return (
    <div className="packages-editor">
      <table className="orders-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Length (cm)</th>
            <th>Width (cm)</th>
            <th>Height (cm)</th>
            <th>Weight (kg)</th>
            <th className="num">Volumetric</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {value.map((p, i) => {
            const vol = (p.lengthMm * p.widthMm * p.heightMm) / 1000 / divisor;
            return (
              <tr key={i}>
                <td>{i + 1}</td>
                {(['lengthMm', 'widthMm', 'heightMm'] as const).map((k) => (
                  <td key={k}>
                    <input
                      type="number"
                      min={1}
                      step="0.1"
                      aria-label={`Package ${i + 1} ${k.replace('Mm', '')} cm`}
                      value={p[k] / 10}
                      onChange={(e) => set(i, { [k]: Math.round(num(e.target.value) * 10) })}
                    />
                  </td>
                ))}
                <td>
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    aria-label={`Package ${i + 1} weight kg`}
                    value={p.declaredWeightG / 1000}
                    onChange={(e) =>
                      set(i, { declaredWeightG: Math.round(num(e.target.value) * 1000) })
                    }
                  />
                </td>
                <td className="num">
                  {vol.toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg
                </td>
                <td>
                  {value.length > 1 && (
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Remove package ${i + 1}`}
                      onClick={() => onChange(value.filter((_, j) => j !== i))}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button
        type="button"
        className="ghost"
        onClick={() => onChange([...value, defaultPackage()])}
      >
        + Add package
      </button>
    </div>
  );
}
